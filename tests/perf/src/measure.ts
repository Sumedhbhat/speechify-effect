import { clips, modelPath } from "@speechify/harness";
import { Effect } from "effect";
import { type ChildProcess, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { sideFrom } from "./checkout.ts";
import type { Dropped, Metric, Order, Result, Sample, Side } from "./protocol.ts";

const { values } = parseArgs({
  options: {
    side: { type: "string", multiple: true, default: [] },
    out: { type: "string" },
    cold: { type: "string", default: "10" },
    reps: { type: "string", default: "4" },
  },
});

if (values.side.length === 0 || values.out === undefined) {
  console.error("usage: measure --side head=<checkout or ref> [--side base=<ref>] --out <file>");
  process.exit(2);
}

const say = (line: string) => console.error(`[perf] ${line}`);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const roots = new Map(values.side.map((named) => sideFrom(root, named)));
let sides = [...roots.keys()];
process.env.SPEECHIFY_TEST_MODEL ??= await Effect.runPromise(modelPath);
const out = resolve(values.out);
const coldPairs = Number(values.cold);
const reps = Number(values.reps);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, "");

const record = (sample: Sample | Dropped) => appendFileSync(out, `${JSON.stringify(sample)}\n`);

const orderFor = (pair: number) => {
  const turned = sides.map((_, at) => sides[(at + Math.floor(pair / 2)) % sides.length]!);
  return pair % 2 === 0 ? turned : turned.toReversed();
};

interface Worker {
  readonly next: () => Promise<Result>;
  readonly ask: (order: Order) => Promise<Result>;
  readonly exited: Promise<number | null>;
}

const startWorker = (side: Side, cold: boolean): Worker => {
  const dir = roots.get(side)!;
  const child: ChildProcess = spawn(
    process.execPath,
    [join(dir, "tests/perf/src/worker.ts"), ...(cold ? ["--cold"] : [])],
    { cwd: dir, stdio: ["ignore", "ignore", "inherit", "ipc"] },
  );
  const results: Array<Result> = [];
  const waiting: Array<(result: Result) => void> = [];
  const exited = new Promise<number | null>((done) => child.once("exit", done));
  child.on("message", (result: Result) => {
    const taker = waiting.shift();
    if (taker) taker(result);
    else results.push(result);
  });
  const next = () => {
    const ready = results.shift();
    if (ready) return Promise.resolve(ready);
    return Promise.race([
      new Promise<Result>((take) => waiting.push(take)),
      exited.then((code): Result => {
        throw new Error(`the ${side} worker stopped with ${code}`);
      }),
    ]);
  };
  return {
    next,
    exited,
    ask: (order) => {
      child.send(order);
      return next();
    },
  };
};

const keep = (side: Side, phase: Sample["phase"], pair: number, item: string, result: Result) => {
  if (pair < 0) return;
  for (const [metric, reading] of Object.entries(result))
    record({ side, phase, pair, item, metric: metric as Metric, reading });
};

const coldRound = async (side: Side, pair: number) => {
  const worker = startWorker(side, true);
  keep(side, "cold", pair, "start", await worker.next());
  await worker.exited;
};

for (const side of sides) {
  try {
    await coldRound(side, -1);
  } catch (error) {
    say(`${side} could not be measured: ${String(error)}`);
    record({ dropped: side, reason: String(error) });
    roots.delete(side);
  }
}
sides = sides.filter((side) => roots.has(side));

for (let pair = 0; pair < coldPairs; pair += 1) {
  say(`starting the program, round ${pair + 1} of ${coldPairs}`);
  for (const side of orderFor(pair)) await coldRound(side, pair);
}

const workers = new Map<Side, Worker>();
for (const side of sides) {
  const worker = startWorker(side, false);
  await worker.next();
  workers.set(side, worker);
}

const items = clips.flatMap((_, index) => [
  { name: `clip ${index}`, order: { do: "clip", index } as Order },
  { name: `polish ${index}`, order: { do: "polish" } as Order },
]);

let pair = 0;
for (let rep = -1; rep < reps; rep += 1) {
  say(`dictating, round ${rep + 1} of ${reps}`);
  for (const { name, order } of items) {
    for (const side of orderFor(pair))
      keep(side, "warm", rep < 0 ? -1 : pair, name, await workers.get(side)!.ask(order));
    if (rep >= 0) pair += 1;
  }
}

for (const worker of workers.values()) {
  worker.ask({ do: "quit" }).catch(() => undefined);
  await worker.exited;
}
say(`wrote ${out}`);
