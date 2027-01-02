import type { Settings } from "@speechify/protocol";
import { Effect, Ref } from "effect";
import { keepListening } from "./access.ts";
import { idle, step } from "./trigger.ts";

export { Access, allowedSince, lossesSoFar, watchPermissions } from "./access.ts";
export { type KeyEvent, Keys, Permissions } from "./services.ts";
export { shortestPressMillis } from "./trigger.ts";

interface Controls<R> {
  readonly start: Effect.Effect<void, never, R>;
  readonly finish: Effect.Effect<void>;
  readonly cancel: Effect.Effect<void>;
  readonly onReady: Effect.Effect<void>;
  readonly onLost: (lost: "keys" | "access") => Effect.Effect<void>;
}

export const shortcuts = Effect.gen(function* () {
  const state = yield* Ref.make(idle);
  const reset = Ref.set(state, idle);
  const listen = <R>(
    settings: Effect.Effect<Pick<Settings, "key" | "handsFree">>,
    controls: Controls<R>,
  ) =>
    keepListening(
      (event) =>
        Effect.gen(function* () {
          const choices = yield* settings;
          const action = yield* Ref.modify(state, (current) => step(current, choices, event));
          switch (action._tag) {
            case "Start":
              return yield* controls.start;
            case "Finish":
              return yield* controls.finish;
            case "Cancel":
              return yield* controls.cancel;
            case "Nothing":
              return;
          }
        }),
      {
        onReady: controls.onReady,
        onLost: (lost) => Effect.andThen(controls.onLost(lost), reset),
      },
    );
  return { listen, reset };
});
