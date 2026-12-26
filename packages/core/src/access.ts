import { Duration, Effect, Option, Schedule } from "effect";
import { failure } from "./errors.ts";
import { Feedback, Keys } from "./platform.ts";

const recheckAccess = Schedule.spaced(Duration.seconds(1));

const reportMissing = Effect.gen(function* () {
  const keys = yield* Keys;
  const feedback = yield* Feedback;
  const missing = yield* keys.missing;
  if (Option.isSome(missing))
    yield* feedback.report({ _tag: "NeedsPermission", permission: missing.value });
  return missing;
});

export const checkAccess = Effect.asVoid(reportMissing);

const awaitAccess = Effect.gen(function* () {
  const keys = yield* Keys;
  const missing = yield* reportMissing;
  if (Option.isNone(missing)) return;
  yield* keys.missing.pipe(Effect.repeat({ schedule: recheckAccess, until: Option.isNone }));
});

export const listenWhenAllowed = Effect.gen(function* () {
  const keys = yield* Keys;
  const feedback = yield* Feedback;
  return yield* Effect.andThen(awaitAccess, keys.listen).pipe(
    Effect.tapError((error) => feedback.report(failure(error))),
    Effect.retry({ schedule: recheckAccess, while: (error) => error.permission !== undefined }),
  );
});
