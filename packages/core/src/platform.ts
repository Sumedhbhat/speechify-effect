import { Context, type Effect, type Scope, type Stream } from "effect";
import type { Permission, PermissionState, PlatformError } from "./errors.ts";
import type { Event } from "./events.ts";
import type { Key } from "./library.ts";

export interface KeyEvent {
  readonly key: Key;
  readonly phase: "down" | "up";
  readonly at: number;
}

export interface Recording {
  readonly audio: Stream.Stream<Float32Array, PlatformError>;
  readonly stop: Effect.Effect<void>;
}

export class Keys extends Context.Service<
  Keys,
  {
    readonly listen: Effect.Effect<
      Stream.Stream<KeyEvent, PlatformError>,
      PlatformError,
      Scope.Scope
    >;
  }
>()("@speechify/core/Keys") {}

export class Permissions extends Context.Service<
  Permissions,
  {
    readonly check: Effect.Effect<ReadonlyArray<PermissionState>, PlatformError>;
    readonly ask: (permission: Permission) => Effect.Effect<void, PlatformError>;
  }
>()("@speechify/core/Permissions") {}

export class Microphone extends Context.Service<
  Microphone,
  {
    readonly open: Effect.Effect<Recording, PlatformError, Scope.Scope>;
  }
>()("@speechify/core/Microphone") {}

export class Paste extends Context.Service<
  Paste,
  {
    readonly paste: (
      text: string,
      stillAllowed: Effect.Effect<boolean>,
    ) => Effect.Effect<void, PlatformError>;
  }
>()("@speechify/core/Paste") {}

export class Feedback extends Context.Service<
  Feedback,
  {
    readonly report: (event: Event) => Effect.Effect<void>;
  }
>()("@speechify/core/Feedback") {}
