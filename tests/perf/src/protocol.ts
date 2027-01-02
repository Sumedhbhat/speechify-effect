import type { Reading } from "./counters.ts";

export type Order =
  | { readonly do: "clip"; readonly index: number }
  | { readonly do: "polish" }
  | { readonly do: "quit" };

export const metrics = ["start", "load", "listen", "release", "polish", "memory"] as const;
export type Metric = (typeof metrics)[number];

export type Phase = "cold" | "warm";

export const phases: Record<Phase, ReadonlyArray<Metric>> = {
  cold: ["start", "load", "memory"],
  warm: ["listen", "release", "polish"],
};

export type Result = { readonly [metric in Metric]?: Reading };

export type Side = string;

export interface Sample {
  readonly side: Side;
  readonly batch?: number;
  readonly phase: Phase;
  readonly pair: number;
  readonly item: string;
  readonly metric: Metric;
  readonly reading: Reading;
}

export interface Dropped {
  readonly dropped: Side;
  readonly reason: string;
}
