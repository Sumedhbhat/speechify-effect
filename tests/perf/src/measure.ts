import { clips, modelPath } from "@speechify/harness";
import { Effect } from "effect";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { sideFrom } from "./checkout.ts";
import { fingerprint } from "./fingerprint.ts";
import { anyMarked, here } from "./gate.ts";
import type { Dropped, Metric, Order, Result, Sample, Side } from "./protocol.ts";
import { startWorker, type Worker } from "./workers.ts";

const { values } = parseArgs({
  options: {
    side: { type: "string", multiple: true, default: [] },
    out: { type: "string" },
    cold: { type: "string", default: "10" },
    reps: { type: "string", default: "4" },
    confirm: { type: "boolean", default: false },
    "unless-same": { type: "boolean", default: false },
  },
});

if (values.side.length === 0 || values.out === undefined) {
  console.error("usage: measure --side head=<checkout or ref> [--side base=<ref>] --out <file>");
  process.exit(2);
}

const say = (line: string) => console.error(`[perf] ${line}`);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const roots = new Map(values.side.map((named) => sideFrom(root, named)));
const out = resolve(values.out);
const coldPairs = Number(values.cold);
const reps = Number(values.reps);
const kept: Array<Sample> = [];

mkdirSync(dirname(out), { recursive: true });

const head = roots.get("head");
const base = roots.get("base");
if (values["unless-same"] && head && base && fingerprint(head) === fingerprint(base)) {
  say("the program is the same as the base build's, so there is nothing to compare");
  writeFileSync(join(dirname(out), `same-${here()}`), "");
  process.exit(0);
}

process.env.SPEECHIFY_TEST_MODEL ??= await Effect.runPromise(modelPath);
writeFileSync(out, "");

const record = (line: Sample | Dropped) => {
  if ("metric" in line) kept.push(line);
  appendFileSync(out, `${JSON.stringify(line)}\n`);
};

const sides = () => [...roots.keys()];

const orderFor = (pair: number, batch: number) => {
  const all = sides();
  const turned = all.map((_, at) => all[(at + Math.floor(pair / 2)) % all.length]!);
  return (pair + batch) % 2 === 0 ? turned : turned.toReversed();
};

const items = clips.flatMap((_, index) => [
  { name: `clip ${index}`, order: { do: "clip", index } as Order },
  { name: `polish ${index}`, order: { do: "polish" } as Order },
]);

const measureBatch = async (batch: number) => {
  const keep = (side: Side, phase: Sample["phase"], pair: number, item: string, got: Result) => {
    for (const [metric, reading] of Object.entries(got))
      record({ side, batch, phase, pair, item, metric: metric as Metric, reading });
  };
  for (let pair = 0; pair < coldPairs; pair += 1) {
    say(`batch ${batch}: starting the program, round ${pair + 1} of ${coldPairs}`);
    for (const side of orderFor(pair, batch)) {
      const worker = startWorker(roots.get(side)!, true);
      keep(side, "cold", pair, "start", await worker.next());
      await worker.quit();
    }
  }
  const workers = new Map<Side, Worker>();
  for (const side of sides()) {
    const worker = startWorker(roots.get(side)!, false);
    await worker.next();
    workers.set(side, worker);
  }
  for (const { order } of items) for (const worker of workers.values()) await worker.ask(order);
  let pair = 0;
  for (let rep = 0; rep < reps; rep += 1) {
    say(`batch ${batch}: dictating, round ${rep + 1} of ${reps}`);
    for (const { name, order } of items) {
      for (const side of orderFor(pair, batch))
        keep(side, "warm", pair, name, await workers.get(side)!.ask(order));
      pair += 1;
    }
  }
  for (const worker of workers.values()) await worker.quit();
};

for (const side of sides()) {
  try {
    const worker = startWorker(roots.get(side)!, true);
    await worker.next();
    await worker.quit();
  } catch (error) {
    say(`${side} could not be measured: ${String(error)}`);
    record({ dropped: side, reason: String(error) });
    roots.delete(side);
  }
}

await measureBatch(0);
if (values.confirm && roots.has("head") && roots.has("base") && anyMarked(kept, 0)) {
  say("a change stood out, so a second batch in the other order checks it");
  await measureBatch(1);
}
say(`wrote ${out}`);
