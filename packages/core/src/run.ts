import { Deferred, Effect, Option, Ref, SubscriptionRef } from "effect";
import { keepListening, lossesSoFar } from "./access.ts";
import { Chat, type ModelServer } from "./chat.ts";
import { failure } from "./errors.ts";
import { dictate, type Ending } from "./dictate.ts";
import { Library, type Settings } from "./library.ts";
import { Feedback, type KeyEvent } from "./platform.ts";
import { recover } from "./recovery.ts";
import { idle, step } from "./trigger.ts";
import { Unfinished } from "./unfinished.ts";

const serverFor = (settings: Settings): ModelServer | undefined =>
  settings.polish ? { url: settings.polishUrl, model: settings.polishModel } : undefined;

export const run = Effect.gen(function* () {
  const feedback = yield* Feedback;
  const library = yield* Library;
  const chat = yield* Chat;
  const unfinished = yield* Unfinished;
  const outlivesListener = yield* Effect.scope;
  const leftOver = yield* unfinished.leftOver;
  const ready = yield* Deferred.make<void>();
  yield* Effect.forkScoped(Effect.andThen(Deferred.await(ready), recover(leftOver)));
  const done = yield* Deferred.make<void>();
  yield* Deferred.succeed(done, undefined);
  const lastTurn = yield* Ref.make(done);
  const pressed = yield* Ref.make(0);
  const pending = yield* SubscriptionRef.make(0);
  const trigger = yield* Ref.make(idle);
  const active = yield* Ref.make(Option.none<Deferred.Deferred<Ending>>());

  const forget = (released: Deferred.Deferred<Ending>) =>
    Ref.modify(active, (current) =>
      Option.isSome(current) && current.value === released
        ? [true, Option.none()]
        : [false, current],
    ).pipe(Effect.flatMap((wasActive) => (wasActive ? Ref.set(trigger, idle) : Effect.void)));

  const nowPending = (change: number) =>
    SubscriptionRef.updateEffect(pending, (count) =>
      Effect.as(feedback.report({ _tag: "Pending", dictations: count + change }), count + change),
    );

  const start = Effect.gen(function* () {
    const losses = yield* lossesSoFar;
    const settings = yield* library.settings;
    const terms = yield* library.vocabulary;
    const polish = serverFor(settings);
    if (polish) yield* Effect.forkIn(Effect.ignore(chat.warm(polish)), outlivesListener);
    const released = yield* Deferred.make<Ending>();
    const turn = yield* Deferred.make<void>();
    const before = yield* Ref.getAndSet(lastTurn, turn);
    const dictation = yield* Ref.updateAndGet(pressed, (count) => count + 1);
    yield* Ref.set(active, Option.some(released));
    const choices = { cleanup: settings.cleanup, terms, ...(polish ? { polish } : {}) };
    const endedEarly = forget(released);
    yield* nowPending(1);
    yield* dictate({ dictation, losses, released, before, turn, choices, endedEarly }).pipe(
      Effect.catch((error) => Effect.andThen(forget(released), feedback.report(failure(error)))),
      Effect.ensuring(nowPending(-1)),
      Effect.forkIn(outlivesListener),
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

  yield* keepListening(handle, {
    onReady: Effect.asVoid(Deferred.succeed(ready, undefined)),
    onLost: (lost) =>
      Effect.andThen(end(lost === "keys" ? "finish" : "keep"), Ref.set(trigger, idle)),
  });
}).pipe(Effect.scoped);
