import { Context, Duration, Effect, Ref, Schedule, Stream, SubscriptionRef } from "effect";
import { type PermissionState, PlatformError } from "./errors.ts";
import { Feedback, type KeyEvent, Keys, Permissions } from "./platform.ts";

type States = ReadonlyArray<PermissionState>;

export class Access extends Context.Service<
  Access,
  SubscriptionRef.SubscriptionRef<States | undefined>
>()("@speechify/core/Access") {}

const recheckAccess = Schedule.spaced(Duration.seconds(1));

const same = (a: States, b: States) =>
  a.length === b.length &&
  a.every(
    (state, at) => state.allowed === b[at]?.allowed && state.asksInPlace === b[at]?.asksInPlace,
  );

const triesBeforeTelling = 3;

export const watchPermissions = Effect.gen(function* () {
  const permissions = yield* Permissions;
  const feedback = yield* Feedback;
  const access = yield* SubscriptionRef.make<States | undefined>(undefined);
  const failures = yield* Ref.make(0);
  const learn = (now: States) =>
    Effect.gen(function* () {
      yield* Ref.set(failures, 0);
      const before = yield* SubscriptionRef.get(access);
      if (before !== undefined && same(before, now)) return;
      yield* SubscriptionRef.set(access, now);
      if (!same(before ?? [], now))
        yield* feedback.report({ _tag: "PermissionsChanged", permissions: now });
    });
  const noteFailure = (error: PlatformError) =>
    Effect.gen(function* () {
      if ((yield* Ref.updateAndGet(failures, (count) => count + 1)) !== triesBeforeTelling) return;
      yield* Effect.logWarning("could not check the permissions", error);
      if ((yield* SubscriptionRef.get(access)) === undefined)
        yield* feedback.report({ _tag: "KeysLost", message: error.message });
    });
  const look = permissions.check.pipe(Effect.flatMap(learn), Effect.catch(noteFailure));
  yield* Effect.forkScoped(Effect.repeat(look, { schedule: recheckAccess }));
  return access;
});

export const missing = (states: States | undefined) => states?.find(({ allowed }) => !allowed);

const untilAllowed = Effect.gen(function* () {
  const access = yield* Access;
  yield* SubscriptionRef.changes(access).pipe(
    Stream.filter((states) => states !== undefined && !missing(states)),
    Stream.runHead,
  );
});

const untilRevoked = Effect.gen(function* () {
  const access = yield* Access;
  yield* SubscriptionRef.changes(access).pipe(
    Stream.runForEach((states) => {
      const revoked = missing(states);
      if (!revoked) return Effect.void;
      const { permission } = revoked;
      const message = `${permission} permission was taken away.`;
      return Effect.fail(new PlatformError({ message, permission }));
    }),
  );
});

const steadyAfter = Duration.seconds(5);
const forgivenAfter = Duration.minutes(1);

const alongside = <R>(work: Effect.Effect<void, PlatformError, R>) =>
  Stream.drain(Stream.fromEffect(work));

export const keepListening = <R>(
  handle: (event: KeyEvent) => Effect.Effect<void, never, R>,
  onLost: (error: PlatformError) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const access = yield* Access;
    const keys = yield* Keys;
    const feedback = yield* Feedback;
    const failures = yield* Ref.make(0);
    const ready = feedback.report({ _tag: "Ready" });
    const noteLoss = (error: PlatformError) =>
      Effect.gen(function* () {
        yield* onLost(error);
        if (error.permission !== undefined) return;
        yield* Effect.logWarning("the dictation key could not be heard", error);
        if ((yield* Ref.updateAndGet(failures, (count) => count + 1)) >= triesBeforeTelling)
          yield* feedback.report({ _tag: "KeysLost", message: error.message });
      });
    const handleWhileAllowed = (event: KeyEvent) =>
      Effect.flatMap(SubscriptionRef.get(access), (states) =>
        missing(states) ? Effect.void : handle(event),
      );
    const steady = Effect.gen(function* () {
      yield* Effect.sleep(steadyAfter);
      if ((yield* Ref.get(failures)) >= triesBeforeTelling) yield* ready;
      yield* Effect.sleep(Duration.subtract(forgivenAfter, steadyAfter));
      yield* Ref.set(failures, 0);
    });
    const listenOnce = Effect.gen(function* () {
      yield* untilAllowed;
      const events = yield* keys.listen;
      if ((yield* Ref.get(failures)) < triesBeforeTelling) yield* ready;
      yield* Stream.mergeAll([events, alongside(untilRevoked), alongside(steady)], {
        concurrency: "unbounded",
      }).pipe(Stream.runForEach(handleWhileAllowed));
    });
    yield* listenOnce.pipe(
      Effect.scoped,
      Effect.tapError(noteLoss),
      Effect.retry({ schedule: recheckAccess }),
    );
  });
