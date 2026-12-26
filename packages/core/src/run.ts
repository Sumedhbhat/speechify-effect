import { Deferred, Effect, Option, Ref, Semaphore, Stream } from "effect";
import { dictate, type Ending } from "./dictate.ts";
import { Library } from "./library.ts";
import { Feedback, type KeyEvent, Keys } from "./platform.ts";
import { idle, step } from "./trigger.ts";

export const run = Effect.gen(function* () {
  const keys = yield* Keys;
  const feedback = yield* Feedback;
  const library = yield* Library;
  const pasting = yield* Semaphore.make(1);
  const trigger = yield* Ref.make(idle);
  const active = yield* Ref.make(Option.none<Deferred.Deferred<Ending>>());

  const forget = (released: Deferred.Deferred<Ending>) =>
    Ref.modify(active, (current) =>
      Option.isSome(current) && current.value === released
        ? [true, Option.none()]
        : [false, current],
    ).pipe(Effect.flatMap((wasActive) => (wasActive ? Ref.set(trigger, idle) : Effect.void)));

  const start = Effect.gen(function* () {
    const { cleanup } = yield* library.settings;
    const terms = yield* library.vocabulary;
    const released = yield* Deferred.make<Ending>();
    yield* Ref.set(active, Option.some(released));
    yield* dictate({ released, pasting, choices: { cleanup, terms } }).pipe(
      Effect.catch((error) =>
        Effect.andThen(
          forget(released),
          feedback.report({ _tag: "Failed", message: error.message }),
        ),
      ),
      Effect.forkScoped,
    );
  });

  const end = (ending: Ending) =>
    Effect.gen(function* () {
      const current = yield* Ref.getAndSet(active, Option.none());
      if (Option.isSome(current)) yield* Deferred.succeed(current.value, ending);
    });

  const handle = (event: KeyEvent) =>
    Effect.gen(function* () {
      const settings = yield* library.settings;
      const action = yield* Ref.modify(trigger, (state) => step(state, settings, event));
      if (action._tag === "Start") yield* start;
      if (action._tag === "Finish") yield* end("finish");
      if (action._tag === "Cancel") yield* end("cancel");
    });

  yield* feedback.report({ _tag: "Ready" });
  yield* Stream.runForEach(keys.events, handle);
}).pipe(Effect.scoped);
