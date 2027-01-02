import { Data } from "effect";
import type { Key, Settings } from "@speechify/protocol";
import type { KeyEvent } from "@speechify/contracts";

type Shortcut = Pick<Settings, "key" | "handsFree">;

export const doubleTapMillis = 400;
export const shortestPressMillis = 300;

export type TriggerState = Data.TaggedEnum<{
  Idle: { readonly lastTapAt?: number };
  Holding: { readonly key: Key; readonly pressedAt: number };
  Locked: {
    readonly key: Key;
    readonly pressedAt: number;
    readonly stage: "stillHeld" | "listening" | "closing";
  };
}>;
export const TriggerState = Data.taggedEnum<TriggerState>();

export type Action = Data.TaggedEnum<{
  Start: {};
  Finish: {};
  Cancel: {};
  Nothing: {};
}>;
export const Action = Data.taggedEnum<Action>();

export const idle: TriggerState = TriggerState.Idle({});

type Step = readonly [Action, TriggerState];

const nothing = (state: TriggerState): Step => [Action.Nothing(), state];

const finish: Step = [Action.Finish(), idle];

const press = (state: TriggerState, settings: Shortcut, { key, at }: KeyEvent): Step => {
  switch (state._tag) {
    case "Idle": {
      if (key !== settings.key) return nothing(state);
      const secondTap =
        settings.handsFree &&
        state.lastTapAt !== undefined &&
        at - state.lastTapAt <= doubleTapMillis;
      const next = secondTap
        ? TriggerState.Locked({ key, pressedAt: at, stage: "stillHeld" })
        : TriggerState.Holding({ key, pressedAt: at });
      return [Action.Start(), next];
    }
    case "Holding":
      return nothing(state);
    case "Locked":
      return key === state.key && state.stage === "listening"
        ? [Action.Nothing(), TriggerState.Locked({ ...state, stage: "closing" })]
        : nothing(state);
  }
};

const release = (state: TriggerState, { key, at }: KeyEvent): Step => {
  if (state._tag === "Idle" || key !== state.key) return nothing(state);
  const heldLong = at - state.pressedAt >= shortestPressMillis;
  if (state._tag === "Holding")
    return heldLong ? finish : [Action.Cancel(), TriggerState.Idle({ lastTapAt: at })];
  if (state.stage === "listening") return nothing(state);
  if (state.stage === "stillHeld" && !heldLong) {
    return [Action.Nothing(), TriggerState.Locked({ ...state, stage: "listening" })];
  }
  return finish;
};

export const step = (state: TriggerState, settings: Shortcut, event: KeyEvent): Step =>
  event.phase === "down" ? press(state, settings, event) : release(state, event);
