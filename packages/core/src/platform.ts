import { Context, type Effect, type Scope, type Stream } from "effect";
import type { PlatformError } from "./errors.ts";
import type { Event } from "./events.ts";

export interface ShortcutEvent {
  readonly shortcut: "dictate";
  readonly phase: "down" | "up";
}

export interface Recording {
  readonly audio: Stream.Stream<Float32Array, PlatformError>;
  readonly stop: Effect.Effect<void>;
}

export class Keys extends Context.Service<
  Keys,
  {
    readonly shortcuts: Stream.Stream<ShortcutEvent, PlatformError>;
  }
>()("@speechify/core/Keys") {}

export class Microphone extends Context.Service<
  Microphone,
  {
    readonly open: Effect.Effect<Recording, PlatformError, Scope.Scope>;
  }
>()("@speechify/core/Microphone") {}

export class Paste extends Context.Service<
  Paste,
  {
    readonly paste: (text: string) => Effect.Effect<void, PlatformError>;
  }
>()("@speechify/core/Paste") {}

export class Feedback extends Context.Service<
  Feedback,
  {
    readonly report: (event: Event) => Effect.Effect<void>;
  }
>()("@speechify/core/Feedback") {}
