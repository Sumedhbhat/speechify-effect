import { Duration, Effect, Ref, Schedule } from "effect";
import { failure, type PermissionState } from "./errors.ts";
import { Feedback, Keys, Permissions } from "./platform.ts";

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
  yield* reportChange.pipe(Effect.catch((error) => feedback.report(failure(error))));
  yield* Effect.forkScoped(
    reportChange.pipe(Effect.ignore, Effect.repeat({ schedule: recheckAccess })),
  );
});

const awaitAccess = Effect.gen(function* () {
  const permissions = yield* Permissions;
  yield* permissions.check.pipe(
    Effect.repeat({
      schedule: recheckAccess,
      until: (states) => states.every(({ allowed }) => allowed),
    }),
  );
});

export const listenWhenAllowed = Effect.gen(function* () {
  const keys = yield* Keys;
  return yield* Effect.andThen(awaitAccess, keys.listen).pipe(
    Effect.retry({ schedule: recheckAccess, while: (error) => error.permission !== undefined }),
  );
});
