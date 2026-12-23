import type { Clock } from "./counters.ts";
import { type Metric, metrics, type Sample, type Side } from "./protocol.ts";
import { pairsOf } from "./samples.ts";
import { judge, type Mark, type Rule, type Verdict } from "./stats.ts";

export type Platform = "Linux" | "macOS" | "Windows";

export const floors: Record<Metric, number> = {
  start: 20,
  load: 20,
  listen: 10,
  release: 10,
  polish: 1,
  memory: 10,
};

export interface Check extends Rule {
  readonly clock: Clock;
}

const timed = (clock: Clock, threshold: number) => ({ clock, threshold, confidence: 0.99 });

export const checks: Record<Platform, Record<Metric, Omit<Check, "floor">>> = {
  Linux: {
    start: timed("wall", 0.05),
    load: timed("wall", 0.05),
    listen: timed("wall", 0.05),
    release: timed("wall", 0.05),
    polish: timed("wall", 0.05),
    memory: timed("mb", 0.05),
  },
  Windows: {
    start: timed("wall", 0.05),
    load: timed("wall", 0.05),
    listen: timed("wall", 0.05),
    release: timed("wall", 0.05),
    polish: timed("wall", 0.05),
    memory: timed("mb", 0.05),
  },
  macOS: {
    start: timed("wall", 0.1),
    load: timed("wall", 0.1),
    listen: timed("wall", 0.1),
    release: timed("wall", 0.1),
    polish: timed("wall", 0.1),
    memory: timed("mb", 0.05),
  },
};

export const here = (): Platform =>
  process.platform === "darwin" ? "macOS" : process.platform === "win32" ? "Windows" : "Linux";

const inBatch = (samples: ReadonlyArray<Sample>, batch: number) =>
  samples.filter((sample) => (sample.batch ?? 0) === batch);

export const verdicts = (
  samples: ReadonlyArray<Sample>,
  platform: Platform,
  batch: number,
  before: Side = "base",
  after: Side = "head",
): Record<Metric, Verdict> => {
  const chosen = inBatch(samples, batch);
  return Object.fromEntries(
    metrics.map((metric) => {
      const check = { ...checks[platform][metric], floor: floors[metric] };
      return [metric, judge(pairsOf(chosen, metric, check.clock, before, after), check)];
    }),
  ) as Record<Metric, Verdict>;
};

const marked = (mark: Mark) => mark === "worse" || mark === "better";

export const anyMarked = (samples: ReadonlyArray<Sample>, batch: number) =>
  Object.values(verdicts(samples, here(), batch)).some((verdict) => marked(verdict.mark));

export const confirmed = (first: Verdict, second: Verdict | undefined): Mark =>
  marked(first.mark) && second?.mark === first.mark
    ? first.mark
    : first.mark === "unknown"
      ? "unknown"
      : "same";
