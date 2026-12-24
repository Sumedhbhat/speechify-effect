import {
  type Key,
  type KeyEvent,
  Keys,
  Microphone,
  Models,
  Paste,
  PlatformError,
  Recognizer,
} from "@speechify/core";
import { ChatLive } from "@speechify/os/chat";
import * as TranscribeCpp from "@speechify/transcribe-cpp";
import {
  type Cause,
  Context,
  Deferred,
  Effect,
  Layer,
  Option,
  Queue,
  Ref,
  Scope,
  Stream,
} from "effect";
import { modelPath } from "./model.ts";

const chunkSamples = 2_560;

interface Playing {
  readonly audio: Float32Array;
  readonly played: Deferred.Deferred<void>;
}

type Turn = Playing | { readonly failure: string };

export const chunkCount = (audio: Float32Array) => Math.ceil(audio.length / chunkSamples);

const chunks = (audio: Float32Array) =>
  Array.from({ length: chunkCount(audio) }, (_, i) =>
    audio.subarray(i * chunkSamples, (i + 1) * chunkSamples),
  );

const recordingOf = ({ audio, played }: Playing, stopped: Deferred.Deferred<void>) =>
  Stream.fromIterable(chunks(audio)).pipe(
    Stream.concat(Stream.fromEffect(Deferred.succeed(played, undefined)).pipe(Stream.drain)),
    Stream.concat(Stream.fromEffect(Deferred.await(stopped)).pipe(Stream.drain)),
  );

let recognizer: Promise<Recognizer["Service"]> | undefined;
const recognizerScope = Effect.runSync(Scope.make());

const loadRecognizer = () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const path = yield* modelPath;
      const built = yield* Layer.buildWithScope(TranscribeCpp.layer(path), recognizerScope);
      return Context.get(built, Recognizer);
    }),
  );

export const sharedRecognizer = Effect.promise(() => (recognizer ??= loadRecognizer()));

export interface MachineOptions {
  readonly keysFail?: string;
  readonly holdDownload?: boolean;
}

const keysFrom = (events: Queue.Queue<KeyEvent, Cause.Done>, keysFail: string | undefined) =>
  keysFail === undefined
    ? Layer.succeed(Keys, { events: Stream.fromQueue(events) })
    : Layer.effect(Keys, Effect.fail(new PlatformError({ message: keysFail })));

const modelsWith = (download: Option.Option<Deferred.Deferred<void>>) =>
  Layer.succeed(Models, {
    ensure: (_model, progress) =>
      Effect.gen(function* () {
        if (Option.isSome(download)) {
          yield* progress(50, 100);
          yield* Deferred.await(download.value);
          yield* progress(100, 100);
        }
        return yield* Effect.orDie(modelPath);
      }),
  });

export const makeMachine = (options: MachineOptions) =>
  Effect.gen(function* () {
    const keyEvents = yield* Queue.unbounded<KeyEvent, Cause.Done>();
    const turns = yield* Queue.unbounded<Turn>();
    const pastes = yield* Queue.unbounded<string>();
    const pasteFailure = yield* Ref.make(Option.none<string>());
    const clock = yield* Ref.make(0);
    const download = options.holdDownload
      ? Option.some(yield* Deferred.make<void>())
      : Option.none();

    const microphone = Layer.succeed(Microphone, {
      open: Effect.gen(function* () {
        const turn = yield* Queue.take(turns);
        if ("failure" in turn) return yield* new PlatformError({ message: turn.failure });
        const stopped = yield* Deferred.make<void>();
        return {
          audio: recordingOf(turn, stopped),
          stop: Deferred.succeed(stopped, undefined).pipe(Effect.asVoid),
        };
      }),
    });

    const paste = Layer.succeed(Paste, {
      paste: (text: string) =>
        Ref.get(pasteFailure).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Queue.offer(pastes, text).pipe(Effect.asVoid),
              onSome: (message) => Effect.fail(new PlatformError({ message })),
            }),
          ),
        ),
    });

    const layer = Layer.mergeAll(
      keysFrom(keyEvents, options.keysFail),
      microphone,
      paste,
      modelsWith(download),
      ChatLive,
    );

    const key = (phase: KeyEvent["phase"], which: Key, afterMillis: number) =>
      Ref.updateAndGet(clock, (now) => now + afterMillis).pipe(
        Effect.flatMap((at) => Queue.offer(keyEvents, { key: which, phase, at })),
        Effect.asVoid,
      );

    const play = (audio: Float32Array) =>
      Effect.gen(function* () {
        const played = yield* Deferred.make<void>();
        yield* Queue.offer(turns, { audio, played });
        return played;
      });

    return {
      layer,
      key,
      play,
      failMicrophone: (message: string) => Queue.offer(turns, { failure: message }),
      failPastes: (message: string | undefined) =>
        Ref.set(pasteFailure, Option.fromNullishOr(message)),
      nextPaste: Queue.take(pastes),
      pastesSoFar: Queue.clear(pastes),
      finishDownload: Option.match(download, {
        onNone: () => Effect.void,
        onSome: (gate) => Deferred.succeed(gate, undefined).pipe(Effect.asVoid),
      }),
    };
  });

export type Machine = Effect.Success<ReturnType<typeof makeMachine>>;
