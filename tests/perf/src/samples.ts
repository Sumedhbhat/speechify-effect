import { readFileSync } from "node:fs";
import type { Clock } from "./counters.ts";
import type { Dropped, Metric, Sample, Side } from "./protocol.ts";
import { median, type Pair } from "./stats.ts";

export interface Measured {
  readonly samples: ReadonlyArray<Sample>;
  readonly dropped: ReadonlyArray<Dropped>;
}

export const readSamples = (file: string): Measured => {
  const lines = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Sample | Dropped);
  return {
    samples: lines.filter((line): line is Sample => "metric" in line),
    dropped: lines.filter((line): line is Dropped => "dropped" in line),
  };
};

const keyOf = (sample: Sample) => `${sample.batch ?? 0}:${sample.phase}:${sample.pair}`;

export const pairsOf = (
  samples: ReadonlyArray<Sample>,
  metric: Metric,
  clock: Clock,
  before: Side,
  after: Side,
): Array<Pair> => {
  const of = (side: Side) =>
    new Map(
      samples
        .filter((sample) => sample.metric === metric && sample.side === side)
        .flatMap((sample) => {
          const value = sample.reading[clock];
          return value === undefined ? [] : [[keyOf(sample), value] as const];
        }),
    );
  const was = of(before);
  const now = of(after);
  return [...was].flatMap(([key, value]) => {
    const later = now.get(key);
    return later === undefined ? [] : [[value, later] as const];
  });
};

export const typical = (
  samples: ReadonlyArray<Sample>,
  metric: Metric,
  clock: Clock,
  side: Side,
): number | undefined => {
  const rounds = new Map<string, Array<number>>();
  for (const sample of samples) {
    const value = sample.reading[clock];
    if (sample.metric !== metric || sample.side !== side || value === undefined) continue;
    const seen = rounds.get(sample.item) ?? [];
    seen.push(value);
    rounds.set(sample.item, seen);
  }
  if (rounds.size === 0) return undefined;
  const perItem = [...rounds.values()].map(median);
  if (metric === "memory") return Math.max(...perItem);
  if (metric === "polish") return median(perItem);
  return perItem.reduce((sum, each) => sum + each, 0);
};
