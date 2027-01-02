import { Context, type Effect, type Scope, type Stream } from "effect";
import type { Key, Permission, PermissionState, PlatformError } from "@speechify/protocol";

export interface KeyEvent {
  readonly key: Key;
  readonly phase: "down" | "up";
  readonly at: number;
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
>()("@speechify/shortcuts/Keys") {}

export class Permissions extends Context.Service<
  Permissions,
  {
    readonly check: Effect.Effect<ReadonlyArray<PermissionState>, PlatformError>;
    readonly ask: (permission: Permission) => Effect.Effect<void, PlatformError>;
  }
>()("@speechify/shortcuts/Permissions") {}
