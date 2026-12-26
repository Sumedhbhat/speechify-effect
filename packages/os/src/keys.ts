import { type Key, type KeyEvent, Keys, PlatformError } from "@speechify/core";
import { type Cause, Effect, Layer, Queue, Stream } from "effect";
import { uIOhook, UiohookKey, type UiohookKeyboardEvent } from "uiohook-napi";

const keycodes: Record<Key, number> = {
  RightShift: UiohookKey.ShiftRight,
  RightAlt: UiohookKey.AltRight,
  RightControl: UiohookKey.CtrlRight,
};

const keyFor = (keycode: number) =>
  (Object.keys(keycodes) as Array<Key>).find((key) => keycodes[key] === keycode);

const listen = (queue: Queue.Queue<KeyEvent, Cause.Done>) => {
  const held = new Set<Key>();
  const onDown = (event: UiohookKeyboardEvent) => {
    const key = keyFor(event.keycode);
    if (key === undefined || held.has(key)) return;
    held.add(key);
    Queue.offerUnsafe(queue, { key, phase: "down", at: Date.now() });
  };
  const onUp = (event: UiohookKeyboardEvent) => {
    const key = keyFor(event.keycode);
    if (key === undefined || !held.delete(key)) return;
    Queue.offerUnsafe(queue, { key, phase: "up", at: Date.now() });
  };
  uIOhook.on("keydown", onDown).on("keyup", onUp);
  return { onDown, onUp };
};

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
    const events = Stream.callback<KeyEvent>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => listen(queue)),
        ({ onDown, onUp }) =>
          Effect.sync(() => {
            uIOhook.off("keydown", onDown);
            uIOhook.off("keyup", onUp);
          }),
      ),
    );
    return { events };
  }),
);
