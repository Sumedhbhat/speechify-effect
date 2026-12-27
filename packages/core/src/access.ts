import { Context, Duration, Effect, Ref, Schedule, Stream, SubscriptionRef } from "effect";
import { type PermissionState, PlatformError } from "./errors.ts";
import type { Event } from "./events.ts";
import { Feedback, type KeyEvent, Keys, Permissions } from "./platform.ts";

type States = ReadonlyArray<PermissionState>;

export interface Known {
  readonly states: States | undefined;
  readonly losses: number;
  readonly unheard?: string;
}

export class Access extends Context.Service<Access, SubscriptionRef.SubscriptionRef<Known>>()(
  "@speechify/core/Access",
) {}

const recheckAccess = Schedule.spaced(Duration.seconds(1));

const same = (a: States, b: States) =>
  a.length === b.length &&
  a.every(
    (state, at) => state.allowed === b[at]?.allowed && state.asksInPlace === b[at]?.asksInPlace,
  );

const triesBeforeTelling = 3;

const missing = (states: States) => states.find(({ allowed }) => !allowed);

const allAllowed = ({ states }: Known) => states !== undefined && !missing(states);

const nowKnown = (before: Known, states: States | undefined): Known => {
  const known = { ...before, states };
  return allAllowed(before) && !allAllowed(known) ? { ...known, losses: before.losses + 1 } : known;
};

const listenerHealth = ({ unheard }: Known): Event =>
  unheard === undefined ? { _tag: "KeysHeard" } : { _tag: "KeysLost", message: unheard };

export const watchPermissions = Effect.gen(function* () {
  const permissions = yield* Permissions;
  const feedback = yield* Feedback;
  const access = yield* SubscriptionRef.make<Known>({ states: undefined, losses: 0 });
  const failures = yield* Ref.make(0);
  const learn = (now: States) =>
    Effect.gen(function* () {
      const failed = yield* Ref.getAndSet(failures, 0);
      const before = yield* SubscriptionRef.get(access);
      if (before.states !== undefined && same(before.states, now)) return;
      yield* SubscriptionRef.set(access, nowKnown(before, now));
      const answers = now.map(({ permission, allowed }) => [permission, allowed]);
      if (now.length > 0) yield* Effect.logInfo("permissions", Object.fromEntries(answers));
      if (failed >= triesBeforeTelling) yield* feedback.report(listenerHealth(before));
      if (!same(before.states ?? [], now))
        yield* feedback.report({ _tag: "PermissionsChanged", permissions: now });
    });
  const noteFailure = (error: PlatformError) =>
    Effect.gen(function* () {
      if ((yield* Ref.updateAndGet(failures, (count) => count + 1)) !== triesBeforeTelling) return;
      yield* Effect.logWarning("could not check the permissions", error);
      yield* SubscriptionRef.update(access, (before) => nowKnown(before, undefined));
      yield* feedback.report({ _tag: "KeysLost", message: error.message });
    });
  const look = permissions.check.pipe(Effect.flatMap(learn), Effect.catch(noteFailure));
  yield* Effect.forkScoped(Effect.repeat(look, { schedule: recheckAccess }));
  return access;
});

export const lossesSoFar = Effect.gen(function* () {
  return (yield* SubscriptionRef.get(yield* Access)).losses;
});

export const allowedSince = (losses: number) =>
  Effect.map(Access, (access) =>
    Effect.map(
      SubscriptionRef.get(access),
      (known) => allAllowed(known) && known.losses === losses,
    ),
  );

const untilAllowed = Effect.gen(function* () {
  const access = yield* Access;
  yield* SubscriptionRef.changes(access).pipe(Stream.filter(allAllowed), Stream.runHead);
});

const untilRevoked = Effect.gen(function* () {
  const access = yield* Access;
  yield* SubscriptionRef.changes(access).pipe(
    Stream.runForEach(({ states }) => {
      if (states === undefined)
        return Effect.fail(new PlatformError({ message: "The permissions are unknown." }));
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

interface Listening {
  readonly onReady: Effect.Effect<void>;
  readonly onLost: (lost: "keys" | "access") => Effect.Effect<void>;
}

export const keepListening = <R>(
  handle: (event: KeyEvent) => Effect.Effect<void, never, R>,
  { onReady, onLost }: Listening,
) =>
  Effect.gen(function* () {
    const access = yield* Access;
    const keys = yield* Keys;
    const feedback = yield* Feedback;
    const failures = yield* Ref.make(0);
    const tellHealth = (unheard: string | undefined) =>
      Effect.gen(function* () {
        const known = yield* SubscriptionRef.updateAndGet(access, ({ states, losses }) => ({
          states,
          losses,
          ...(unheard === undefined ? {} : { unheard }),
        }));
        yield* feedback.report(listenerHealth(known));
      });
    const noteLoss = (error: PlatformError) =>
      Effect.gen(function* () {
        const allowed = allAllowed(yield* SubscriptionRef.get(access));
        if (error.permission !== undefined || !allowed) return yield* onLost("access");
        yield* onLost("keys");
        yield* Effect.logWarning("the dictation key could not be heard", error);
        if ((yield* Ref.updateAndGet(failures, (count) => count + 1)) >= triesBeforeTelling)
          yield* tellHealth(error.message);
      });
    const handleWhileAllowed = (event: KeyEvent) =>
      Effect.flatMap(SubscriptionRef.get(access), (known) =>
        allAllowed(known) ? handle(event) : Effect.void,
      );
    const steady = Effect.gen(function* () {
      yield* Effect.sleep(steadyAfter);
      if ((yield* Ref.get(failures)) >= triesBeforeTelling) yield* tellHealth(undefined);
      yield* Effect.sleep(Duration.subtract(forgivenAfter, steadyAfter));
      yield* Ref.set(failures, 0);
    });
    const listenOnce = Effect.gen(function* () {
      yield* untilAllowed;
      const events = yield* keys.listen;
      yield* feedback.report({ _tag: "Ready" });
      yield* onReady;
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
