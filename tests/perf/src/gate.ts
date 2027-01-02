import type { Clock } from "./counters.ts";
import { type Metric, metrics, type Phase, phases, type Sample, type Side } from "./protocol.ts";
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

const everywhere: Record<Metric, Omit<Check, "floor">> = {
  start: timed("wall", 0.05),
  load: timed("wall", 0.05),
  listen: timed("wall", 0.05),
  release: timed("wall", 0.05),
  polish: timed("wall", 0.05),
  memory: timed("mb", 0.05),
};

export const checks: Record<Platform, Record<Metric, Omit<Check, "floor">>> = {
  Linux: everywhere,
  Windows: everywhere,
  macOS: { ...everywhere, start: timed("wall", 0.1), load: timed("wall", 0.1) },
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

export const markedPhases = (
  samples: ReadonlyArray<Sample>,
  platform: Platform,
  batch: number,
): Array<Phase> => {
  const found = verdicts(samples, platform, batch);
  return (["cold", "warm"] as const).filter((phase) =>
    phases[phase].some((metric) => marked(found[metric].mark)),
  );
};

export const confirmed = (first: Verdict, second: Verdict | undefined): Mark =>
  marked(first.mark) && second?.mark === first.mark
    ? first.mark
    : first.mark === "unknown"
      ? "unknown"
      : "same";
