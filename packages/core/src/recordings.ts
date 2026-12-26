import { Context, Effect, Layer, Queue } from "effect";
import type { PlatformError } from "./errors.ts";
import { Library } from "./library.ts";

const drainDeadline = "2 seconds";

export interface Unconverted {
  readonly name: string;
  readonly read: Effect.Effect<Float32Array, PlatformError>;
  readonly forget: Effect.Effect<void>;
}

const convert = (library: Library["Service"], { name, read, forget }: Unconverted) =>
  read.pipe(
    Effect.flatMap((audio) =>
      audio.length === 0 ? Effect.void : library.keepRecording(name, audio),
    ),
    Effect.catch((error) =>
      Effect.logWarning(`could not keep the recording ${name}: ${error.message}`),
    ),
    Effect.andThen(forget),
    Effect.uninterruptible,
  );

export class Recordings extends Context.Service<
  Recordings,
  {
    readonly keep: (unconverted: Unconverted) => Effect.Effect<void>;
  }
>()("@speechify/core/Recordings") {
  static layer = Layer.effect(
    Recordings,
    Effect.gen(function* () {
      const library = yield* Library;
      const waiting = yield* Queue.unbounded<Unconverted>();
      yield* Effect.addFinalizer(() =>
        Queue.clear(waiting).pipe(
          Effect.flatMap((all) =>
            Effect.forEach(all, (each) => convert(library, each), { discard: true }),
          ),
          Effect.timeout(drainDeadline),
          Effect.ignore,
        ),
      );
      yield* Queue.take(waiting).pipe(
        Effect.flatMap((each) => convert(library, each)),
        Effect.forever,
        Effect.forkScoped,
      );
      return {
        keep: (unconverted: Unconverted) => Queue.offer(waiting, unconverted).pipe(Effect.asVoid),
      };
    }),
  );
}
