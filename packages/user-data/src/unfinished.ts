import { Context, Effect, Layer, Ref, type Scope } from "effect";
import type { PlatformError } from "@speechify/protocol";

export interface Kept {
  readonly name: string;
  readonly append: (audio: Float32Array) => Effect.Effect<void, PlatformError>;
  readonly forget: Effect.Effect<void>;
}

export interface LeftOver {
  readonly name: string;
  readonly read: Effect.Effect<Float32Array, PlatformError>;
  readonly forget: Effect.Effect<void>;
}

export class Unfinished extends Context.Service<
  Unfinished,
  {
    readonly begin: Effect.Effect<Kept, PlatformError, Scope.Scope>;
    readonly leftOver: Effect.Effect<ReadonlyArray<LeftOver>>;
  }
>()("@speechify/user-data/Unfinished") {}

export const keptNowhere = Layer.effect(
  Unfinished,
  Effect.gen(function* () {
    const begun = yield* Ref.make(0);
    return {
      begin: Effect.map(
        Ref.updateAndGet(begun, (count) => count + 1),
        (count) => ({
          name: `unkept-${count}`,
          append: () => Effect.void,
          forget: Effect.void,
        }),
      ),
      leftOver: Effect.succeed([]),
    };
  }),
);
