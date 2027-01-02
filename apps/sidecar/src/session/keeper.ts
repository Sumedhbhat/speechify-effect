import { type Cause, Deferred, Effect, Exit, Fiber, Queue, Stream } from "effect";
import type { PlatformError } from "@speechify/protocol";
import type { Recording } from "@speechify/os/services";
import type { showLevels } from "./meter.ts";
import { sampleRate } from "@speechify/dictation/recognizer";
import type { Kept } from "@speechify/user-data";

export const longest = 20 * 60 * sampleRate;

type Meter = Effect.Success<ReturnType<typeof showLevels>>;

export const keep = (recording: Recording, kept: Kept | undefined, meter: Meter) =>
  Effect.gen(function* () {
    const heard = yield* Queue.unbounded<Float32Array, PlatformError | Cause.Done>();
    const capped = yield* Deferred.make<void>();
    let count = 0;
    let keeping = kept;

    const write = (audio: Float32Array) =>
      keeping === undefined
        ? Effect.void
        : keeping.append(audio).pipe(
            Effect.catch((error) => {
              keeping = undefined;
              return Effect.logWarning(
                "the recording is no longer kept while you speak",
                error.message,
              );
            }),
          );

    const cap = Effect.gen(function* () {
      yield* Effect.logWarning("the recording reached 20 minutes and was stopped");
      yield* recording.stop;
      yield* Deferred.succeed(capped, undefined);
    });

    const hear = (chunk: Float32Array) =>
      Effect.gen(function* () {
        const audio = chunk.subarray(0, longest - count);
        count += audio.length;
        yield* write(audio);
        yield* Queue.offer(heard, audio);
        yield* meter.hear(audio);
        if (count < longest) return true;
        yield* cap;
        return false;
      });

    const fiber = yield* recording.audio.pipe(
      Stream.runForEachWhile(hear),
      Effect.onExit((exit) =>
        Effect.andThen(
          Exit.isSuccess(exit) ? Queue.end(heard) : Queue.failCause(heard, exit.cause),
          meter.end,
        ),
      ),
      Effect.forkScoped,
    );
    const failed = Effect.flatMap(Fiber.await(fiber), (exit) =>
      Exit.isFailure(exit) ? Effect.void : Effect.never,
    );
    return { heard, fiber, endedItself: Effect.raceFirst(Deferred.await(capped), failed) };
  });
