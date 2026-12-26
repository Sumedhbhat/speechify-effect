import { Clock, Deferred, Effect, Option, Ref, Semaphore, Stream } from "effect";
import { dictate } from "./dictate.ts";
import { Library } from "./library.ts";
import { Feedback, Keys, type ShortcutEvent } from "./platform.ts";

export const run = Effect.gen(function* () {
  const keys = yield* Keys;
  const feedback = yield* Feedback;
  const library = yield* Library;
  const pasting = yield* Semaphore.make(1);
  const held = yield* Ref.make(Option.none<Deferred.Deferred<number>>());

  const press = Effect.gen(function* () {
    if (Option.isSome(yield* Ref.get(held))) return;
    const released = yield* Deferred.make<number>();
    yield* Ref.set(held, Option.some(released));
    const { cleanup } = yield* library.settings;
    const dictation = dictate({
      pressedAt: yield* Clock.currentTimeMillis,
      released,
      pasting,
      cleanup,
    });
    yield* dictation.pipe(
      Effect.catch((error) => feedback.report({ _tag: "Failed", message: error.message })),
      Effect.forkScoped,
    );
  });

  const release = Effect.gen(function* () {
    const current = yield* Ref.getAndSet(held, Option.none());
    if (Option.isSome(current))
      yield* Deferred.succeed(current.value, yield* Clock.currentTimeMillis);
  });

  const handle = (event: ShortcutEvent) => (event.phase === "down" ? press : release);

  yield* feedback.report({ _tag: "Ready" });
  yield* Stream.runForEach(keys.shortcuts, handle);
}).pipe(Effect.scoped);
