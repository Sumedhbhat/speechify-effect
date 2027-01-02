import { describe, type Key, PlatformError } from "@speechify/protocol";
import { type KeyEvent, Keys } from "@speechify/shortcuts";
import { Effect, Layer, Queue, Stream } from "effect";
import { uIOhook, UiohookKey, type UiohookKeyboardEvent } from "uiohook-napi";
import { listenOnMac } from "./macKeys.ts";

const keycodes: Record<Key, number> = {
  RightShift: UiohookKey.ShiftRight,
  RightAlt: UiohookKey.AltRight,
  RightControl: UiohookKey.CtrlRight,
};

const keyFor = (keycode: number) =>
  (Object.keys(keycodes) as Array<Key>).find((key) => keycodes[key] === keycode);

const handlers = (queue: Queue.Queue<KeyEvent>) => {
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
  return { onDown, onUp };
};

const startHook = Effect.try({
  try: () => uIOhook.start(),
  catch: (cause) =>
    new PlatformError({ message: `The dictation key could not be read: ${describe(cause)}` }),
});

const listenWithHook = Effect.gen(function* () {
  yield* Effect.acquireRelease(startHook, () => Effect.sync(() => uIOhook.stop()));
  const queue = yield* Queue.unbounded<KeyEvent>();
  const { onDown, onUp } = handlers(queue);
  yield* Effect.acquireRelease(
    Effect.sync(() => uIOhook.on("keydown", onDown).on("keyup", onUp)),
    () =>
      Effect.sync(() => {
        uIOhook.off("keydown", onDown);
        uIOhook.off("keyup", onUp);
      }),
  );
  return Stream.fromQueue(queue);
});

export const KeysLive = Layer.effect(
  Keys,
  Effect.gen(function* () {
    if (process.platform === "linux" && !process.env.DISPLAY) {
      return yield* new PlatformError({
        message: "DISPLAY is not set; global keys need X11 or XWayland",
      });
    }
    return { listen: process.platform === "darwin" ? listenOnMac : listenWithHook };
  }),
);
