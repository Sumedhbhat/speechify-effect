import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import type { Order, Result } from "./protocol.ts";

export interface Worker {
  readonly next: () => Promise<Result>;
  readonly ask: (order: Order) => Promise<Result>;
  readonly quit: () => Promise<void>;
}

export const startWorker = (dir: string, cold: boolean): Worker => {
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
        throw new Error(`the program in ${dir} stopped with ${code}`);
      }),
    ]);
  };
  return {
    next,
    ask: (order) => {
      child.send(order);
      return next();
    },
    quit: async () => {
      if (child.exitCode === null && child.connected) child.send({ do: "quit" });
      await exited;
    },
  };
};
