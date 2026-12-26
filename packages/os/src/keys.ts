import { describe, type Key, type KeyEvent, Keys, PlatformError } from "@speechify/core";
import { Effect, Layer, Option, Queue, Stream } from "effect";
import { uIOhook, UiohookKey, type UiohookKeyboardEvent } from "uiohook-napi";
import { needsAccessibility, trusted, trustedAsking } from "./accessibility.ts";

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

const startHook = Effect.gen(function* () {
  if (!(yield* trusted)) return yield* needsAccessibility("hear the dictation key");
  yield* Effect.try({
    try: () => uIOhook.start(),
    catch: (cause) =>
      /AXAPI|assistive/i.test(describe(cause))
        ? needsAccessibility("hear the dictation key")
        : new PlatformError({ message: `The dictation key could not be read: ${describe(cause)}` }),
  });
});

const listen = Effect.gen(function* () {
  const queue = yield* Queue.unbounded<KeyEvent>();
  const { onDown, onUp } = handlers(queue);
  uIOhook.on("keydown", onDown).on("keyup", onUp);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      uIOhook.off("keydown", onDown);
      uIOhook.off("keyup", onUp);
    }),
  );
  yield* Effect.acquireRelease(startHook, () => Effect.sync(() => uIOhook.stop()));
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
    return {
      missing: Effect.map(trustedAsking, (allowed) =>
        allowed ? Option.none() : Option.some("Accessibility" as const),
      ),
      listen,
    };
  }),
);
