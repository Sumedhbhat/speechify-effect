import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { confirmed, markedPhases } from "./gate.ts";
import type { Metric, Sample } from "./protocol.ts";
import { judge, type Pair } from "./stats.ts";

const rule = { threshold: 0.05, floor: 10, confidence: 0.99 };

const wobble = (index: number) => 1 + 0.02 * Math.sin(index * 2.3);

const pairs = (count: number, slower: number, base = 1_000): Array<Pair> =>
  Array.from({ length: count }, (_, i) => [base * wobble(i), base * wobble(i + 7) * slower]);

test("the same numbers on both sides are never marked", () => {
  assert.equal(judge(pairs(32, 1), rule).mark, "same");
});

test("a steady 30% slowdown is marked worse, and a 30% speedup better", () => {
  const slower = judge(pairs(32, 1.3), rule);
  assert.equal(slower.mark, "worse");
  assert.ok(Math.abs(slower.ratio - 1.3) < 0.05);
  assert.equal(judge(pairs(32, 1 / 1.3), rule).mark, "better");
});

test("a slowdown seen in only some rounds is not marked", () => {
  const mixed = pairs(32, 1).map(([before, after], i): Pair => [before, i % 3 ? after : after * 2]);
  assert.equal(judge(mixed, rule).mark, "same");
});

test("a change smaller than the threshold is not marked, however steady", () => {
  assert.equal(judge(pairs(32, 1.03), rule).mark, "same");
});

test("a change smaller than the floor is not marked", () => {
  assert.equal(judge(pairs(32, 1.5, 4), rule).mark, "same");
});

test("too few pairs can't be judged", () => {
  assert.equal(judge(pairs(5, 2), rule).mark, "unknown");
});

test("a change is kept only when the confirming batch agrees", () => {
  const worse = judge(pairs(32, 1.3), rule);
  const same = judge(pairs(32, 1), rule);
  assert.equal(confirmed(worse, worse), "worse");
  assert.equal(confirmed(worse, same), "same");
  assert.equal(confirmed(worse, undefined), "same");
  assert.equal(confirmed(same, worse), "same");
});

const samplesFor = (slower: Partial<Record<Metric, number>>): Array<Sample> =>
  [0, 1].flatMap((batch) =>
    (["base", "head"] as const).flatMap((side) =>
      Array.from({ length: 12 }, (_, pair): Array<Sample> => {
        const scale = (metric: Metric) => (side === "head" ? (slower[metric] ?? 1) : 1);
        const timed = (metric: Metric, ms: number, phase: Sample["phase"], item: string) => ({
          side,
          batch,
          phase,
          pair,
          item,
          metric,
          reading: { wall: ms * scale(metric) * wobble(pair), cpu: ms },
        });
        return [
          timed("start", 400, "cold", "start"),
          timed("load", 900, "cold", "start"),
          timed("listen", 800, "warm", `clip ${pair % 4}`),
          timed("release", 300, "warm", `clip ${pair % 4}`),
          timed("polish", 60, "warm", `polish ${pair % 4}`),
          {
            side,
            batch,
            phase: "cold",
            pair,
            item: "start",
            metric: "memory",
            reading: { mb: 700 + pair },
          },
        ];
      }).flat(),
    ),
  );

test("the report puts each number beside the base build's and marks only the slowdown", () => {
  const dir = mkdtempSync(join(tmpdir(), "speechify-perf-"));
  const lines = samplesFor({ release: 1.4 }).map((sample) => JSON.stringify(sample));
  writeFileSync(join(dir, "samples-Linux.jsonl"), `${lines.join("\n")}\n`);
  writeFileSync(join(dir, "same-Windows"), "");
  const report = fileURLToPath(new URL("report.ts", import.meta.url));
  execFileSync(process.execPath, [report, "--in", dir, "--out", dir, "--commit", "abcdef1234"]);
  const comment = readFileSync(join(dir, "comment.md"), "utf8");
  const row = (label: string) => comment.split("\n").find((line) => line.startsWith(`| ${label}`));
  assert.match(comment, /Performance for `abcdef1`/);
  assert.match(row("Key release to pasted text") ?? "", /⚠️ slower/);
  assert.match(row("Key release to pasted text") ?? "", /main 1200 ms/);
  assert.doesNotMatch(row("Keep up while you speak") ?? "", /⚠️|🟢/);
  assert.match(row("Sidecar start") ?? "", /same program/);
  const record = JSON.parse(readFileSync(join(dir, "performance.json"), "utf8"));
  assert.ok(record.platforms.Linux.release.wall > 1600);
});

const halves = (slower: Partial<Record<Metric, number>>) =>
  markedPhases(samplesFor(slower), "Linux", 0);

test("only the half of the measurement with a marked row is confirmed", () => {
  assert.deepEqual(halves({}), []);
  assert.deepEqual(halves({ start: 1.4 }), ["cold"]);
  assert.deepEqual(halves({ release: 1.4 }), ["warm"]);
  assert.deepEqual(halves({ load: 1.4, polish: 1.4 }), ["cold", "warm"]);
});

test("a marked start is confirmed without a second batch of dictation", () => {
  const dir = mkdtempSync(join(tmpdir(), "speechify-perf-"));
  const lines = samplesFor({ start: 1.4 })
    .filter((sample) => sample.batch === 0 || sample.phase === "cold")
    .map((sample) => JSON.stringify(sample));
  writeFileSync(join(dir, "samples-Linux.jsonl"), `${lines.join("\n")}\n`);
  const report = fileURLToPath(new URL("report.ts", import.meta.url));
  execFileSync(process.execPath, [report, "--in", dir, "--out", dir, "--commit", "abcdef1234"]);
  const comment = readFileSync(join(dir, "comment.md"), "utf8");
  assert.match(comment, /\| Sidecar start .*⚠️ slower/);
  assert.equal(comment.match(/⚠️|🟢/g)?.length, 1);
  assert.match(readFileSync(join(dir, "summary.md"), "utf8"), /\| Linux \| Polish .* \| – \|/);
});
