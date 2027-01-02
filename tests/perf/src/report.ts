import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { clocks } from "./counters.ts";
import { checks, confirmed, type Platform, verdicts } from "./gate.ts";
import { type Metric, metrics, type Sample } from "./protocol.ts";
import { readSamples, typical } from "./samples.ts";
import type { Mark, Verdict } from "./stats.ts";

const { values } = parseArgs({
  options: {
    in: { type: "string" },
    out: { type: "string" },
    commit: { type: "string", default: "" },
    base: { type: "string", default: "" },
    run: { type: "string", default: "" },
    nightly: { type: "string" },
  },
});

const from = resolve(values.in ?? ".build/perf/results");
const to = resolve(values.out ?? ".build/perf/report");
const platforms: ReadonlyArray<Platform> = ["Linux", "macOS", "Windows"];

const labels: Record<Metric, string> = {
  start: "Sidecar start",
  load: "Load the speech model",
  listen: "Keep up while you speak, 8 clips",
  release: "Key release to pasted text, 8 clips",
  polish: "Polish with the language model, 8 texts",
  memory: "Peak memory, loaded and one dictation",
};

const markText: Record<Mark, string> = {
  worse: " ⚠️ slower",
  better: " 🟢 faster",
  same: "",
  unknown: " ?",
};

type Values = Partial<Record<Metric, Partial<Record<string, number>>>>;

interface Measured {
  readonly platform: Platform;
  readonly same: boolean;
  readonly dropped: ReadonlyArray<string>;
  readonly samples: ReadonlyArray<Sample>;
}

const measured: Array<Measured> = platforms.flatMap((platform) => {
  const file = join(from, `samples-${platform}.jsonl`);
  const same = existsSync(join(from, `same-${platform}`));
  if (!existsSync(file)) return same ? [{ platform, same, dropped: [], samples: [] }] : [];
  const { samples, dropped } = readSamples(file);
  return [{ platform, same, dropped: dropped.map((line) => line.dropped), samples }];
});

const valuesOf = (samples: ReadonlyArray<Sample>, side: string): Values =>
  Object.fromEntries(
    metrics.map((metric) => [
      metric,
      Object.fromEntries(
        clocks.flatMap((clock) => {
          const value = typical(samples, metric, clock, side);
          return value === undefined ? [] : [[clock, Math.round(value * 10) / 10]];
        }),
      ),
    ]),
  );

const nightly: Partial<Record<Platform, Values>> =
  values.nightly && existsSync(values.nightly)
    ? (JSON.parse(readFileSync(values.nightly, "utf8")).platforms ?? {})
    : {};

const shown = (metric: Metric, value: number | undefined) => {
  if (value === undefined) return "–";
  if (metric === "memory") return `${Math.round(value)} MB`;
  return value >= 10_000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
};

const percent = (ratio: number) =>
  Number.isFinite(ratio) && ratio > 0
    ? `${ratio >= 1 ? "+" : "−"}${Math.abs((ratio - 1) * 100).toFixed(1)}%`
    : "";

const change = (verdict: Verdict) => percent(verdict.ratio);

const displayClock = (metric: Metric) => (metric === "memory" ? "mb" : "wall");

interface Judged {
  readonly head: Values;
  readonly base: Values;
  readonly first: Record<Metric, Verdict>;
  readonly second?: Record<Metric, Verdict>;
}

const judged = new Map<Platform, Judged>(
  measured
    .filter((entry) => !entry.same)
    .map(({ platform, samples }) => {
      const confirming = samples.some((sample) => sample.batch === 1);
      return [
        platform,
        {
          head: valuesOf(samples, "head"),
          base: valuesOf(samples, "base"),
          first: verdicts(samples, platform, 0),
          ...(confirming ? { second: verdicts(samples, platform, 1) } : {}),
        },
      ];
    }),
);

const cell = (entry: Measured, metric: Metric) => {
  if (entry.same) return "same program";
  const result = judged.get(entry.platform)!;
  const clock = displayClock(metric);
  const now = shown(metric, result.head[metric]?.[clock]);
  const was = result.base[metric]?.[clock];
  if (was === undefined) {
    const night = nightly[entry.platform]?.[metric]?.[clock];
    return night === undefined ? now : `${now} (nightly ${shown(metric, night)})`;
  }
  const first = result.first[metric];
  const mark = confirmed(first, result.second?.[metric]);
  return `${now} (main ${shown(metric, was)}, ${change(first)}${markText[mark]})`;
};

const shortSha = (sha: string) => sha.slice(0, 7);
const against = values.base ? ` vs \`${shortSha(values.base)}\`` : "";
const header = `| | ${measured.map((entry) => entry.platform).join(" | ")} |`;
const rule = `| --- |${measured.map(() => " ---: |").join("")}`;
const rows = metrics.map(
  (metric) => `| ${labels[metric]} | ${measured.map((entry) => cell(entry, metric)).join(" | ")} |`,
);

const droppedNotes = measured.flatMap((entry) =>
  entry.dropped.map(
    (side) => `- ${entry.platform}: the ${side} build could not be measured with this harness.`,
  ),
);

const legend = [
  "Each number is this branch's, with the base build's beside it, both measured in the same job, item by item in alternating order.",
  "A change is marked only when a 99% sign-test interval of the paired ratios lies wholly beyond ±5% (±10% for start and loading on macOS), the change is above a floor, and a second batch measured in the opposite order agrees.",
  ...(measured.some((entry) => entry.platform === "macOS")
    ? [
        "On macOS a 30% slowdown is caught about 75–90% of the time for dictation, but rarely for start and loading; an unmarked macOS row is not proof of no change.",
      ]
    : []),
].join(" ");

const comment = [
  `## Performance for \`${shortSha(values.commit)}\`${against}`,
  "",
  header,
  rule,
  ...rows,
  "",
  ...droppedNotes,
  ...(droppedNotes.length > 0 ? [""] : []),
  legend,
  ...(values.run ? ["", `[Full report](${values.run})`] : []),
  "",
].join("\n");

const describe = (verdict: Verdict | undefined) =>
  verdict === undefined || verdict.pairs === 0
    ? "–"
    : `${percent(verdict.ratio)}, interval ${percent(verdict.low) || "open"} to ${percent(verdict.high) || "open"}: ${verdict.mark} (${verdict.pairs} pairs)`;

const detail = (platform: Platform, result: Judged) =>
  metrics.map((metric) => {
    const check = checks[platform][metric];
    return `| ${platform} | ${labels[metric]} | ${check.clock} ±${check.threshold * 100}% | ${describe(result.first[metric])} | ${describe(result.second?.[metric])} |`;
  });

const summary = [
  comment,
  "### How each number was judged",
  "",
  "| | | judged on | first batch | confirming batch |",
  "| --- | --- | --- | --- | --- |",
  ...[...judged].flatMap(([platform, result]) => detail(platform, result)),
  "",
].join("\n");

const record = {
  schema: 1,
  commit: values.commit,
  recorded_at: new Date().toISOString(),
  run_url: values.run,
  platforms: Object.fromEntries([...judged].map(([platform, result]) => [platform, result.head])),
};

mkdirSync(to, { recursive: true });
writeFileSync(join(to, "comment.md"), comment);
writeFileSync(join(to, "summary.md"), summary);
writeFileSync(join(to, "performance.json"), `${JSON.stringify(record, null, 2)}\n`);
console.log(readdirSync(to).join("\n"));
