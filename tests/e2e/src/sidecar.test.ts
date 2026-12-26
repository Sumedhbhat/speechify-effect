import { type Message, MessageLine } from "@speechify/core";
import { Schema } from "effect";
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const program = fileURLToPath(new URL("../../../apps/sidecar/src/main.ts", import.meta.url));
const decodeLine = Schema.decodeUnknownSync(MessageLine);
const deadlineMillis = 15_000;

const startSidecar = (): ChildProcessWithoutNullStreams => {
  const { DISPLAY: _display, WAYLAND_DISPLAY: _wayland, ...env } = process.env;
  const data = mkdtempSync(join(tmpdir(), "speechify-sidecar-"));
  return spawn(process.execPath, [program], {
    env: { ...env, SPEECHIFY_DATA: data, SPEECHIFY_MODELS: join(data, "models") },
  });
};

const readAllLines = async (
  sidecar: ChildProcessWithoutNullStreams,
  onMessage: (message: Message) => void,
) => {
  for await (const line of createInterface({ input: sidecar.stdout })) onMessage(decodeLine(line));
};

const exited = (sidecar: ChildProcessWithoutNullStreams) =>
  new Promise<void>((resolve) => {
    if (sidecar.exitCode !== null || sidecar.signalCode !== null) return resolve();
    sidecar.once("exit", () => resolve());
  });

const withinDeadline = <A>(work: Promise<A>, sidecar: ChildProcessWithoutNullStreams) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      sidecar.kill("SIGKILL");
      reject(new Error("the sidecar did not finish in time"));
    }, deadlineMillis);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
};

test(
  "the sidecar speaks only protocol on stdout and exits when the window goes away",
  {
    skip: process.platform !== "linux" && "needs a Linux machine without a display",
  },
  async () => {
    const sidecar = startSidecar();
    const messages: Array<Message> = [];
    try {
      sidecar.stdin.write(`${JSON.stringify({ _tag: "Replay", id: "test" })}\n`);
      const reading = readAllLines(sidecar, (message) => {
        messages.push(message);
        if (message._tag === "Snapshot") sidecar.stdin.end();
      });
      await withinDeadline(Promise.all([reading, exited(sidecar)]), sidecar);
    } finally {
      sidecar.stdin.end();
      if (sidecar.exitCode === null && sidecar.signalCode === null) sidecar.kill("SIGKILL");
    }
    const snapshot = messages.find((message) => message._tag === "Snapshot");
    assert.equal(snapshot?._tag === "Snapshot" && snapshot.id, "test");
    assert.ok(
      messages.some((message) => message._tag === "Numbered" && message.event._tag === "Failed"),
      "without a display the sidecar reports that it cannot read keys",
    );
  },
);
