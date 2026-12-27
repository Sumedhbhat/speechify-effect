import {
  type Key,
  type KeyEvent,
  Keys,
  Microphone,
  Models,
  Paste,
  type Permission,
  Permissions,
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
  Schedule,
  Scope,
  Stream,
} from "effect";
import { modelPath } from "./model.ts";

const chunkSamples = 2_560;
const chunkMillis = chunkSamples / 16;

export type Pace = "live" | "flood" | "lockstep";

export interface Sound {
  readonly pace?: Pace;
  readonly lost?: string;
}

interface Playing extends Sound {
  readonly audio: Float32Array;
  readonly played: Deferred.Deferred<void>;
}

type Turn = Playing | { readonly failure: string; readonly permission?: Permission };

export const chunkCount = (audio: Float32Array) => Math.ceil(audio.length / chunkSamples);

const chunks = (audio: Float32Array) =>
  Array.from({ length: chunkCount(audio) }, (_, i) =>
    audio.subarray(i * chunkSamples, (i + 1) * chunkSamples),
  );

const lockstep = (audio: Float32Array, heard: Queue.Queue<void>) =>
  Stream.unwrap(
    Effect.as(
      Queue.clear(heard),
      Stream.fromIterable(chunks(audio).entries()).pipe(
        Stream.mapEffect(([index, chunk]) =>
          index === 0 ? Effect.succeed(chunk) : Effect.as(Queue.take(heard), chunk),
        ),
      ),
    ),
  );

const paced = (audio: Float32Array, pace: Pace, heard: Queue.Queue<void>) =>
  pace === "lockstep"
    ? lockstep(audio, heard)
    : pace === "flood"
      ? Stream.fromIterable(chunks(audio))
      : Stream.unwrap(
          Effect.sync(() => {
            const began = performance.now();
            return Stream.fromIterable(chunks(audio).entries()).pipe(
              Stream.mapEffect(([index, chunk]) =>
                Effect.as(
                  Effect.sleep(Math.max(0, began + (index + 1) * chunkMillis - performance.now())),
                  chunk,
                ),
              ),
            );
          }),
        );

const recordingOf = (
  { audio, played, pace = "live", lost }: Playing,
  stopped: Deferred.Deferred<void>,
  heard: Queue.Queue<void>,
) =>
  paced(audio, pace, heard).pipe(
    Stream.concat(Stream.fromEffect(Deferred.succeed(played, undefined)).pipe(Stream.drain)),
    Stream.concat(
      lost === undefined
        ? Stream.fromEffect(Deferred.await(stopped)).pipe(Stream.drain)
        : Stream.fail(new PlatformError({ message: lost })),
    ),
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
  readonly checksFail?: string;
  readonly holdDownload?: boolean;
  readonly without?: ReadonlyArray<Permission>;
}

const permissionsFrom = (
  allowed: Record<Permission, Ref.Ref<boolean>>,
  asked: Ref.Ref<ReadonlyArray<Permission>>,
  uncheckable: Ref.Ref<Option.Option<string>>,
) => {
  const state = (permission: Permission) =>
    Effect.gen(function* () {
      const undecided = !(yield* Ref.get(asked)).includes(permission);
      return {
        permission,
        allowed: yield* Ref.get(allowed[permission]),
        asksInPlace: permission === "Microphone" && undecided,
        page: `System Settings > Privacy & Security > ${permission}`,
      };
    });
  return Layer.succeed(Permissions, {
    check: Effect.flatMap(
      Ref.get(uncheckable),
      Option.match({
        onNone: () => Effect.all([state("Accessibility"), state("Microphone")]),
        onSome: (message) => Effect.fail(new PlatformError({ message })),
      }),
    ),
    ask: (permission) => Ref.update(asked, (before) => [...before, permission]),
  });
};

export interface Break {
  readonly message: string;
  readonly opens?: boolean;
}

const keysFrom = (
  events: Queue.Queue<KeyEvent, Cause.Done>,
  keysFail: string | undefined,
  broken: Ref.Ref<Option.Option<Break>>,
) => {
  const requireWorking = Effect.flatMap(
    Ref.get(broken),
    Option.match({
      onNone: () => Effect.void,
      onSome: ({ message }) => Effect.fail(new PlatformError({ message })),
    }),
  );
  const requireOpening = Effect.flatMap(Ref.get(broken), (now) =>
    Option.isSome(now) && now.value.opens ? Effect.void : requireWorking,
  );
  const untilBroken = requireWorking.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis") }),
  );
  return keysFail === undefined
    ? Layer.succeed(Keys, {
        listen: Effect.as(
          requireOpening,
          Stream.merge(Stream.fromQueue(events), Stream.drain(Stream.fromEffect(untilBroken))),
        ),
      })
    : Layer.effect(Keys, Effect.fail(new PlatformError({ message: keysFail })));
};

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
    const pasteBegan = yield* Deferred.make<void>();
    const open = yield* Deferred.make<void>();
    yield* Deferred.succeed(open, undefined);
    const pasteGate = yield* Ref.make(open);
    const clock = yield* Ref.make(0);
    const keysDown = yield* Ref.make(new Set<Key>());
    const heard = yield* Queue.unbounded<void>();
    const closedWithKeyDown = yield* Ref.make(0);
    const allowed = {
      Accessibility: yield* Ref.make(!options.without?.includes("Accessibility")),
      Microphone: yield* Ref.make(!options.without?.includes("Microphone")),
    };
    const keysBroken = yield* Ref.make(Option.none<Break>());
    const uncheckable = yield* Ref.make(Option.fromNullishOr(options.checksFail));
    const asked = yield* Ref.make<ReadonlyArray<Permission>>([]);
    const download = options.holdDownload
      ? Option.some(yield* Deferred.make<void>())
      : Option.none();

    const microphone = Layer.succeed(Microphone, {
      open: Effect.gen(function* () {
        const turn = yield* Queue.take(turns);
        if ("failure" in turn) {
          const { failure: message, permission } = turn;
          return yield* new PlatformError({ message, ...(permission ? { permission } : {}) });
        }
        const stopped = yield* Deferred.make<void>();
        const countIfKeyDown = Effect.flatMap(Ref.get(keysDown), (down) =>
          down.size > 0 ? Ref.update(closedWithKeyDown, (count) => count + 1) : Effect.void,
        );
        return {
          audio: recordingOf(turn, stopped, heard),
          stop: Effect.flatMap(Deferred.succeed(stopped, undefined), (first) =>
            first ? countIfKeyDown : Effect.void,
          ),
        };
      }),
    });

    const paste = Layer.succeed(Paste, {
      paste: (text, stillAllowed) =>
        Deferred.succeed(pasteBegan, undefined).pipe(
          Effect.andThen(Effect.flatMap(Ref.get(pasteGate), Deferred.await)),
          Effect.andThen(Ref.get(pasteFailure)),
          Effect.flatMap(
            Option.match({
              onNone: () =>
                Effect.flatMap(stillAllowed, (yes) =>
                  yes ? Effect.asVoid(Queue.offer(pastes, text)) : Effect.void,
                ),
              onSome: (message) => Effect.fail(new PlatformError({ message })),
            }),
          ),
        ),
    });

    const layer = Layer.mergeAll(
      keysFrom(keyEvents, options.keysFail, keysBroken),
      microphone,
      paste,
      modelsWith(download),
      ChatLive,
    );

    const key = (phase: KeyEvent["phase"], which: Key, afterMillis: number) =>
      Ref.updateAndGet(clock, (now) => now + afterMillis).pipe(
        Effect.tap(() =>
          Ref.update(keysDown, (down) => {
            const next = new Set(down);
            if (phase === "down") next.add(which);
            else next.delete(which);
            return next;
          }),
        ),
        Effect.flatMap((at) => Queue.offer(keyEvents, { key: which, phase, at })),
        Effect.asVoid,
      );

    const play = (audio: Float32Array, sound: Sound = {}) =>
      Effect.gen(function* () {
        const played = yield* Deferred.make<void>();
        yield* Queue.offer(turns, { ...sound, audio, played });
        return played;
      });

    return {
      layer,
      key,
      play,
      failMicrophone: (message: string, permission?: Permission) =>
        Queue.offer(turns, { failure: message, ...(permission ? { permission } : {}) }),
      failPastes: (message: string | undefined) =>
        Ref.set(pasteFailure, Option.fromNullishOr(message)),
      holdPastes: Effect.gen(function* () {
        const gate = yield* Deferred.make<void>();
        yield* Ref.set(pasteGate, gate);
        return {
          began: Effect.runPromise(Deferred.await(pasteBegan)),
          release: () => Effect.runPromise(Effect.asVoid(Deferred.succeed(gate, undefined))),
        };
      }),
      nextPaste: Queue.take(pastes),
      pastesSoFar: Queue.clear(pastes),
      closedWithKeyDown: Ref.get(closedWithKeyDown),
      permissions: permissionsFrom(allowed, asked, uncheckable),
      setAllowed: (permission: Permission, yes: boolean) => Ref.set(allowed[permission], yes),
      asked: Ref.get(asked),
      breakChecks: (message: string) => Ref.set(uncheckable, Option.some(message)),
      repairChecks: Ref.set(uncheckable, Option.none()),
      breakKeys: (how: Break | undefined) => Ref.set(keysBroken, Option.fromNullishOr(how)),
      heardOnce: () => Queue.offerUnsafe(heard, undefined),
      finishDownload: Option.match(download, {
        onNone: () => Effect.void,
        onSome: (gate) => Deferred.succeed(gate, undefined).pipe(Effect.asVoid),
      }),
    };
  });

export type Machine = Effect.Success<ReturnType<typeof makeMachine>>;
