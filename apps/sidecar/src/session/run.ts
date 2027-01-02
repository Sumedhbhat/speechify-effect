import { Deferred, Effect, Option, Ref, SubscriptionRef } from "effect";
import { failure, Feedback, type Settings } from "@speechify/protocol";
import { shortcuts, lossesSoFar } from "@speechify/shortcuts";
import { UserData, Unfinished } from "@speechify/user-data";
import { dictate, type Ending } from "./dictate.ts";
import { recover } from "./recovery.ts";

const serverFor = (settings: Settings) =>
  settings.polish ? { url: settings.polishUrl, model: settings.polishModel } : undefined;

export const run = Effect.gen(function* () {
  const feedback = yield* Feedback;
  const data = yield* UserData;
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
  const trigger = yield* shortcuts;
  const active = yield* Ref.make(Option.none<Deferred.Deferred<Ending>>());

  const forget = (released: Deferred.Deferred<Ending>) =>
    Ref.modify(active, (current) =>
      Option.isSome(current) && current.value === released
        ? [true, Option.none()]
        : [false, current],
    ).pipe(Effect.flatMap((wasActive) => (wasActive ? trigger.reset : Effect.void)));

  const nowPending = (change: number) =>
    SubscriptionRef.updateEffect(pending, (count) =>
      Effect.as(feedback.report({ _tag: "Pending", dictations: count + change }), count + change),
    );

  const start = Effect.gen(function* () {
    const losses = yield* lossesSoFar;
    const settings = yield* data.settings;
    const terms = yield* data.vocabulary;
    const polish = serverFor(settings);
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

  yield* trigger.listen(data.settings, {
    start,
    finish: end("finish"),
    cancel: end("cancel"),
    onReady: Effect.asVoid(Deferred.succeed(ready, undefined)),
    onLost: (lost) => end(lost === "keys" ? "finish" : "keep"),
  });
}).pipe(Effect.scoped);
