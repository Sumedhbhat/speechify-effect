import {
  type Event,
  Feedback,
  type Key,
  type KeyEvent,
  Keys,
  Microphone,
  Paste,
} from "@speechify/core";
import { type Cause, Deferred, Effect, Layer, Queue, Ref, Stream } from "effect";
import { type Clip, samples } from "./clips.ts";

const chunkSamples = 2_560;
const apart = 1_000;
const quick = 100;

interface Playing {
  readonly audio: Float32Array;
  readonly played: Deferred.Deferred<void>;
}

const chunks = (audio: Float32Array) =>
  Array.from({ length: Math.ceil(audio.length / chunkSamples) }, (_, i) =>
    audio.subarray(i * chunkSamples, (i + 1) * chunkSamples),
  );

const recordingOf = ({ audio, played }: Playing, stopped: Deferred.Deferred<void>) =>
  Stream.fromIterable(chunks(audio)).pipe(
    Stream.concat(Stream.fromEffect(Deferred.succeed(played, undefined)).pipe(Stream.drain)),
    Stream.concat(Stream.fromEffect(Deferred.await(stopped)).pipe(Stream.drain)),
  );

export const makeReplay = Effect.gen(function* () {
  const keyEvents = yield* Queue.unbounded<KeyEvent, Cause.Done>();
  const nextAudio = yield* Queue.unbounded<Playing>();
  const events = yield* Queue.unbounded<Event>();
  const pastes = yield* Queue.unbounded<string>();
  const clock = yield* Ref.make(0);

  const platform = Layer.mergeAll(
    Layer.succeed(Keys, { events: Stream.fromQueue(keyEvents) }),
    Layer.succeed(Microphone, {
      open: Effect.gen(function* () {
        const playing = yield* Queue.take(nextAudio);
        const stopped = yield* Deferred.make<void>();
        return {
          audio: recordingOf(playing, stopped),
          stop: Deferred.succeed(stopped, undefined).pipe(Effect.asVoid),
        };
      }),
    }),
    Layer.succeed(Paste, {
      paste: (text: string) => Queue.offer(pastes, text).pipe(Effect.asVoid),
    }),
    Layer.succeed(Feedback, {
      report: (event: Event) => Queue.offer(events, event).pipe(Effect.asVoid),
    }),
  );

  const key = (phase: KeyEvent["phase"], which: Key, afterMillis: number) =>
    Ref.updateAndGet(clock, (now) => now + afterMillis).pipe(
      Effect.flatMap((at) => Queue.offer(keyEvents, { key: which, phase, at })),
    );

  const play = (audio: Float32Array) =>
    Effect.gen(function* () {
      const played = yield* Deferred.make<void>();
      yield* Queue.offer(nextAudio, { audio, played });
      return played;
    });

  const tapKey = (which: Key, afterMillis: number) =>
    Effect.andThen(key("down", which, afterMillis), key("up", which, quick));

  const hold = (audio: Float32Array) =>
    Effect.gen(function* () {
      const played = yield* play(audio);
      yield* key("down", "RightShift", apart);
      yield* Deferred.await(played);
      const heard = yield* Queue.clear(events);
      yield* key("up", "RightShift", apart);
      return heard;
    });

  const tap = Effect.gen(function* () {
    yield* play(new Float32Array());
    yield* tapKey("RightShift", apart);
  });

  const doubleTap = (clip: Clip, which: Key) =>
    Effect.gen(function* () {
      yield* Queue.clear(events);
      yield* play(new Float32Array());
      yield* tapKey(which, apart);
      const played = yield* play(samples(clip));
      yield* tapKey(which, quick);
      yield* Deferred.await(played);
    });

  const tapThenHold = (clip: Clip, which: Key) =>
    Effect.gen(function* () {
      yield* play(new Float32Array());
      yield* tapKey(which, apart);
      const played = yield* play(samples(clip));
      yield* key("down", which, quick);
      yield* Deferred.await(played);
      yield* key("up", which, apart);
    });

  const nextEvent = Queue.take(events).pipe(
    Effect.flatMap((event) =>
      event._tag === "Failed" ? Effect.die(new Error(event.message)) : Effect.succeed(event),
    ),
  );

  const waitFor = <Tag extends Event["_tag"]>(tag: Tag) =>
    nextEvent.pipe(
      Effect.repeat({ until: (event) => event._tag === tag }),
      Effect.map((event) => event as Extract<Event, { _tag: Tag }>),
    );

  return {
    platform,
    say: (clip: Clip) => hold(samples(clip)),
    tap,
    doubleTap,
    tapKey: (which: Key) => tapKey(which, quick),
    tapThenHold,
    finishedSoFar: Queue.clear(events).pipe(
      Effect.map((seen) => seen.filter((event) => event._tag === "Finished")),
    ),
    waitFor,
    nextPaste: Queue.take(pastes),
    pastesSoFar: Queue.clear(pastes),
  };
});
