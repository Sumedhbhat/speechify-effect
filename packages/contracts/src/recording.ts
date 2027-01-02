import { Context, type Effect, type Scope, type Stream } from "effect";
import type { PlatformError } from "@speechify/protocol";

export interface Recording {
  readonly audio: Stream.Stream<Float32Array, PlatformError>;
  readonly stop: Effect.Effect<void>;
}

export class Microphone extends Context.Service<
  Microphone,
  {
    readonly open: Effect.Effect<Recording, PlatformError, Scope.Scope>;
  }
>()("@speechify/contracts/Microphone") {}

export class Paste extends Context.Service<
  Paste,
  {
    readonly paste: (
      text: string,
      stillAllowed: Effect.Effect<boolean>,
    ) => Effect.Effect<void, PlatformError>;
  }
>()("@speechify/contracts/Paste") {}
