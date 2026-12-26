import { Keys, PlatformError, type ShortcutEvent } from "@speechify/core";
import { Effect, Layer, Queue, Stream } from "effect";
import { uIOhook, UiohookKey, type UiohookKeyboardEvent } from "uiohook-napi";

export const KeysLive = Layer.effect(
  Keys,
  Effect.gen(function* () {
    if (process.platform === "linux" && !process.env.DISPLAY) {
      return yield* new PlatformError({
        message: "DISPLAY is not set; global keys need X11 or XWayland",
      });
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => uIOhook.start()),
      () => Effect.sync(() => uIOhook.stop()),
    );
    const shortcuts = Stream.callback<ShortcutEvent>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          let held = false;
          const onDown = (event: UiohookKeyboardEvent) => {
            if (event.keycode !== UiohookKey.ShiftRight || held) return;
            held = true;
            Queue.offerUnsafe(queue, { shortcut: "dictate", phase: "down" });
          };
          const onUp = (event: UiohookKeyboardEvent) => {
            if (event.keycode !== UiohookKey.ShiftRight || !held) return;
            held = false;
            Queue.offerUnsafe(queue, { shortcut: "dictate", phase: "up" });
          };
          uIOhook.on("keydown", onDown).on("keyup", onUp);
          return { onDown, onUp };
        }),
        ({ onDown, onUp }) =>
          Effect.sync(() => {
            uIOhook.off("keydown", onDown);
            uIOhook.off("keyup", onUp);
          }),
      ),
    );
    return { shortcuts };
  }),
);
