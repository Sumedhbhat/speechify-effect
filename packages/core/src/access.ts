import { Duration, Effect, Ref, Schedule, Stream } from "effect";
import { type PermissionState, PlatformError } from "./errors.ts";
import { Feedback, type KeyEvent, Keys, Permissions } from "./platform.ts";

const recheckAccess = Schedule.spaced(Duration.seconds(1));

const same = (a: ReadonlyArray<PermissionState>, b: ReadonlyArray<PermissionState>) =>
  a.length === b.length &&
  a.every(
    (state, at) => state.allowed === b[at]?.allowed && state.asksInPlace === b[at]?.asksInPlace,
  );

export const watchPermissions = Effect.gen(function* () {
  const permissions = yield* Permissions;
  const feedback = yield* Feedback;
  const reported = yield* Ref.make<ReadonlyArray<PermissionState>>([]);
  const reportChange = Effect.gen(function* () {
    const now = yield* permissions.check;
    if (same(yield* Ref.getAndSet(reported, now), now)) return;
    yield* feedback.report({ _tag: "PermissionsChanged", permissions: now });
  });
  const keepReporting = reportChange.pipe(
    Effect.catch((error) => Effect.logWarning("could not check the permissions", error)),
    Effect.repeat({ schedule: recheckAccess }),
  );
  yield* Effect.forkScoped(keepReporting);
});

const allAllowed = (states: ReadonlyArray<PermissionState>) =>
  states.every(({ allowed }) => allowed);

const untilRevoked = Effect.gen(function* () {
  const permissions = yield* Permissions;
  const states = yield* permissions.check.pipe(
    Effect.repeat({ schedule: recheckAccess, until: (now) => !allAllowed(now) }),
  );
  const revoked = states.find(({ allowed }) => !allowed);
  if (revoked)
    return yield* new PlatformError({
      message: `${revoked.permission} permission was taken away.`,
      permission: revoked.permission,
    });
});

const listenWhenAllowed = Effect.gen(function* () {
  const permissions = yield* Permissions;
  const keys = yield* Keys;
  yield* permissions.check.pipe(Effect.repeat({ schedule: recheckAccess, until: allAllowed }));
  const events = yield* keys.listen;
  return Stream.merge(events, Stream.drain(Stream.fromEffect(untilRevoked)));
});

const triesBeforeTelling = 3;

export const keepListening = <R>(
  handle: (event: KeyEvent) => Effect.Effect<void, never, R>,
  onLost: Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    const failures = yield* Ref.make(0);
    const noteLoss = (error: PlatformError) =>
      Effect.gen(function* () {
        yield* onLost;
        if (error.permission !== undefined) return;
        yield* Effect.logWarning("the dictation key could not be heard", error);
        if ((yield* Ref.updateAndGet(failures, (count) => count + 1)) === triesBeforeTelling)
          yield* feedback.report({ _tag: "KeysLost", message: error.message });
      });
    yield* Effect.gen(function* () {
      const events = yield* listenWhenAllowed;
      yield* Ref.set(failures, 0);
      yield* feedback.report({ _tag: "Ready" });
      yield* Stream.runForEach(events, handle);
    }).pipe(Effect.scoped, Effect.tapError(noteLoss), Effect.retry({ schedule: recheckAccess }));
  });
