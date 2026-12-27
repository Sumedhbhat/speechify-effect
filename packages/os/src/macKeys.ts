import { describe, type Key, type KeyEvent, PlatformError } from "@speechify/core";
import { Cause, Duration, Effect, Queue, Schedule, Stream } from "effect";
import koffi from "koffi";
import { needsAccessibility, trusted } from "./accessibility.ts";
import { frameworks } from "./mac.ts";

const purpose = "hear the dictation key";

const keycodes = new Map<number, { readonly key: Key; readonly held: bigint }>([
  [60, { key: "RightShift", held: 0x4n }],
  [61, { key: "RightAlt", held: 0x40n }],
  [62, { key: "RightControl", held: 0x2000n }],
]);

const sessionTap = 1;
const placeFirst = 0;
const listenOnly = 1;
const flagsChanged = 12;
const keycodeField = 9;
const utf8 = 0x08000100;
const handledSource = 4;
const drainEveryMillis = 20;

const bind = () => {
  const services = koffi.load(`${frameworks}/ApplicationServices.framework/ApplicationServices`);
  const foundation = koffi.load(`${frameworks}/CoreFoundation.framework/CoreFoundation`);
  const Callback = koffi.proto(
    "void *SpeechifyKeyTap(void *proxy, uint32 type, void *event, void *info)",
  );
  return {
    Callback,
    createTap: services.func(
      "void *CGEventTapCreate(uint32 tap, uint32 place, uint32 options, uint64 events, SpeechifyKeyTap *callback, void *info)",
    ),
    enable: services.func("void CGEventTapEnable(void *port, bool enable)"),
    isEnabled: services.func("bool CGEventTapIsEnabled(void *port)"),
    integerField: services.func("int64 CGEventGetIntegerValueField(void *event, uint32 field)"),
    flags: services.func("uint64 CGEventGetFlags(void *event)"),
    createSource: foundation.func(
      "void *CFMachPortCreateRunLoopSource(void *allocator, void *port, long order)",
    ),
    invalidatePort: foundation.func("void CFMachPortInvalidate(void *port)"),
    currentLoop: foundation.func("void *CFRunLoopGetCurrent()"),
    addSource: foundation.func("void CFRunLoopAddSource(void *loop, void *source, void *mode)"),
    runLoop: foundation.func("int32 CFRunLoopRunInMode(void *mode, double seconds, bool once)"),
    createString: foundation.func(
      "void *CFStringCreateWithCString(void *allocator, str text, uint32 encoding)",
    ),
    release: foundation.func("void CFRelease(void *object)"),
  };
};

let bound: ReturnType<typeof bind> | undefined;

type KeyQueue = Queue.Queue<KeyEvent, PlatformError>;

const openTap = (queue: KeyQueue) => {
  const mac = (bound ??= bind());
  const held = new Set<Key>();
  const change = (key: Key, down: boolean) => {
    if (held.has(key) === down) return;
    if (down) held.add(key);
    else held.delete(key);
    Queue.offerUnsafe(queue, { key, phase: down ? "down" : "up", at: Date.now() });
  };
  const callback = koffi.register((_proxy: unknown, type: number, event: unknown) => {
    if (type !== flagsChanged) return event;
    const watched = keycodes.get(Number(mac.integerField(event, keycodeField)));
    if (watched) change(watched.key, (BigInt(mac.flags(event)) & watched.held) !== 0n);
    return event;
  }, koffi.pointer(mac.Callback));
  const port = mac.createTap(sessionTap, placeFirst, listenOnly, 1 << flagsChanged, callback, null);
  if (!port) {
    koffi.unregister(callback);
    throw new Error("macOS refused the key listener");
  }
  const source = mac.createSource(null, port, 0);
  const mode = mac.createString(null, "org.speechify.keys", utf8);
  mac.addSource(mac.currentLoop(), source, mode);
  const drain = () => {
    try {
      while (mac.runLoop(mode, 0, true) === handledSource);
    } catch (cause) {
      clearInterval(timer);
      Queue.failCauseUnsafe(queue, Cause.fail(unreadable(cause)));
    }
  };
  const timer = setInterval(drain, drainEveryMillis);
  return {
    revive: () => {
      if (mac.isEnabled(port)) return true;
      [...held].forEach((key) => change(key, false));
      mac.enable(port, true);
      return mac.isEnabled(port) as boolean;
    },
    close: () => {
      clearInterval(timer);
      mac.invalidatePort(port);
      [source, port, mode].forEach((object) => mac.release(object));
      koffi.unregister(callback);
    },
  };
};

const unreadable = (cause: unknown) =>
  new PlatformError({ message: `The dictation key could not be read: ${describe(cause)}` });

const stoppedListening = new PlatformError({
  message:
    "Speechify can no longer hear the dictation key: macOS turned its key listener off and did not let it start again. Quit Speechify and open it again.",
});

const requireAccess = Effect.gen(function* () {
  if (!(yield* trusted)) return yield* needsAccessibility(purpose);
});

const stayAlive = (revive: () => boolean) =>
  Effect.gen(function* () {
    yield* requireAccess;
    if (!(yield* Effect.try({ try: revive, catch: unreadable }))) return yield* stoppedListening;
  }).pipe(Effect.repeat({ schedule: Schedule.spaced(Duration.seconds(1)) }));

export const listenOnMac = Effect.gen(function* () {
  yield* requireAccess;
  const queue = yield* Queue.unbounded<KeyEvent, PlatformError>();
  const { revive } = yield* Effect.acquireRelease(
    Effect.try({ try: () => openTap(queue), catch: unreadable }),
    ({ close }) => Effect.sync(close),
  );
  return Stream.merge(Stream.fromQueue(queue), Stream.drain(Stream.fromEffect(stayAlive(revive))));
});
