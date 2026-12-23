import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { clocks } from "./counters.ts";
import { type Metric, metrics, type Sample } from "./protocol.ts";
import { pairsOf, readSamples } from "./samples.ts";
import { judge, median, type Pair, type Rule } from "./stats.ts";
import { floors } from "./gate.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    resamples: { type: "string", default: "400" },
    thresholds: { type: "string", default: "0.03,0.05,0.1" },
    confidences: { type: "string", default: "0.99,0.999" },
  },
});

const resamples = Number(values.resamples);
const thresholds = values.thresholds.split(",").map(Number);
const confidences = values.confidences.split(",").map(Number);

interface Job {
  readonly os: string;
  readonly samples: ReadonlyArray<Sample>;
}

const jobs: Array<Job> = positionals.flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => /samples-.*\.jsonl$/.test(file))
    .map((file) => ({
      os: basename(file).split("-")[1] ?? "unknown",
      samples: readSamples(join(dir, file)).samples.filter(
        (sample) => sample.metric !== "memory" || sample.phase === "warm",
      ),
    })),
);

let seed = 7;
const random = () => {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
  return seed / 2 ** 32;
};

const resample = (pairs: ReadonlyArray<Pair>) =>
  Array.from(pairs, () => pairs[Math.floor(random() * pairs.length)]!);

const percent = (count: number, total: number) =>
  total === 0 ? "–" : `${((100 * count) / total).toFixed(count === 0 || count === total ? 0 : 1)}%`;

const signed = (ratio: number) =>
  Number.isFinite(ratio) ? `${ratio >= 1 ? "+" : ""}${((ratio - 1) * 100).toFixed(1)}%` : "–";

interface Tally {
  falseSingle: number;
  falseConfirmed: number;
  detectSingle: number;
  detectConfirmed: number;
  wrongWay: number;
  trials: number;
}

const tallyFor = (
  same: ReadonlyArray<ReadonlyArray<Pair>>,
  slower: ReadonlyArray<ReadonlyArray<Pair>>,
  rule: Rule,
): Tally => {
  const tally: Tally = {
    falseSingle: 0,
    falseConfirmed: 0,
    detectSingle: 0,
    detectConfirmed: 0,
    wrongWay: 0,
    trials: 0,
  };
  for (let draw = 0; draw < resamples; draw += 1) {
    for (const pairs of same) {
      const first = judge(resample(pairs), rule).mark;
      const second = judge(resample(pairs), rule).mark;
      const marked = first === "worse" || first === "better";
      tally.falseSingle += marked ? 1 : 0;
      tally.falseConfirmed += marked && second === first ? 1 : 0;
    }
    for (const pairs of slower) {
      const first = judge(resample(pairs), rule).mark;
      const second = judge(resample(pairs), rule).mark;
      tally.detectSingle += first === "worse" ? 1 : 0;
      tally.detectConfirmed += first === "worse" && second === "worse" ? 1 : 0;
      tally.wrongWay += first === "better" ? 1 : 0;
    }
    tally.trials += 1;
  }
  return tally;
};

const rows: Array<string> = [];
const oses = [...new Set(jobs.map((job) => job.os))].toSorted();

for (const os of oses) {
  const mine = jobs.filter((job) => job.os === os);
  rows.push(`\n## ${os} (${mine.length} jobs)\n`);
  rows.push(
    "| metric | clock | rule | A/A median | A/A real marks | canary effect | false (1 batch) | false (confirmed) | caught (1 batch) | caught (confirmed) | wrong way |",
  );
  rows.push("| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const metric of metrics) {
    for (const clock of clocks) {
      const same = mine.map((job) => pairsOf(job.samples, metric, clock, "base", "same"));
      const slower = mine.flatMap((job) => [
        pairsOf(job.samples, metric, clock, "base", "canary"),
        pairsOf(job.samples, metric, clock, "same", "canary"),
      ]);
      if (same.every((pairs) => pairs.length === 0)) continue;
      const aaRatios = same.map((pairs) => judge(pairs, rulesFor(metric, 0.05, 0.99)).ratio);
      const effect = median(
        slower.map((pairs) => judge(pairs, rulesFor(metric, 0.05, 0.99)).ratio),
      );
      for (const threshold of thresholds) {
        for (const confidence of confidences) {
          const rule = rulesFor(metric, threshold, confidence);
          const realMarks = same.filter((pairs) => judge(pairs, rule).mark !== "same").length;
          const tally = tallyFor(same, slower, rule);
          const aaTrials = tally.trials * same.length;
          const canaryTrials = tally.trials * slower.length;
          rows.push(
            `| ${metric} | ${clock} | ±${threshold * 100}% @${confidence} | ${signed(median(aaRatios))} | ${realMarks}/${same.length} | ${signed(effect)} | ${percent(tally.falseSingle, aaTrials)} | ${percent(tally.falseConfirmed, aaTrials)} | ${percent(tally.detectSingle, canaryTrials)} | ${percent(tally.detectConfirmed, canaryTrials)} | ${percent(tally.wrongWay, canaryTrials)} |`,
          );
        }
      }
    }
  }
}

function rulesFor(metric: Metric, threshold: number, confidence: number): Rule {
  return { threshold, confidence, floor: floors[metric] };
}

console.log(rows.join("\n"));
