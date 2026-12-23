export interface Rule {
  readonly threshold: number;
  readonly floor: number;
  readonly confidence: number;
}

export type Mark = "worse" | "better" | "same" | "unknown";

export interface Verdict {
  readonly mark: Mark;
  readonly ratio: number;
  readonly low: number;
  readonly high: number;
  readonly pairs: number;
}

export type Pair = readonly [before: number, after: number];

const fewestPairs = 6;

export const median = (values: ReadonlyArray<number>) => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return sorted.length % 2 === 1
    ? sorted[Math.floor(middle)]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const below = (pairs: number, count: number) => {
  let chance = 0.5 ** pairs;
  let total = 0;
  for (let k = 0; k < count; k += 1) {
    total += chance;
    chance *= (pairs - k) / (k + 1);
  }
  return total;
};

export const signInterval = (values: ReadonlyArray<number>, confidence: number) => {
  const sorted = values.toSorted((a, b) => a - b);
  let outside = 0;
  while (below(sorted.length, outside + 1) <= (1 - confidence) / 2) outside += 1;
  if (outside === 0) return [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY] as const;
  return [sorted[outside - 1]!, sorted[sorted.length - outside]!] as const;
};

export const judge = (pairs: ReadonlyArray<Pair>, rule: Rule): Verdict => {
  const usable = pairs.filter(([before, after]) => before > 0 && after > 0);
  if (usable.length < fewestPairs) {
    return { mark: "unknown", ratio: Number.NaN, low: Number.NaN, high: Number.NaN, pairs: 0 };
  }
  const logs = usable.map(([before, after]) => Math.log(after / before));
  const [lowLog, highLog] = signInterval(logs, rule.confidence);
  const ratio = Math.exp(median(logs));
  const difference = median(usable.map(([before, after]) => after - before));
  const beyond = Math.log(1 + rule.threshold);
  const large = Math.abs(difference) > rule.floor;
  const mark: Mark =
    large && lowLog > beyond ? "worse" : large && highLog < -beyond ? "better" : "same";
  return { mark, ratio, low: Math.exp(lowLog), high: Math.exp(highLog), pairs: usable.length };
};
