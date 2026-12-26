import { type Command, type Event, type Message, MessageLine } from "@speechify/core";
import { modelPath } from "@speechify/harness";
import { Effect, Schema } from "effect";
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const program = fileURLToPath(new URL("../../../apps/sidecar/src/main.ts", import.meta.url));
const decodeLine = Schema.decodeUnknownSync(MessageLine);
const deadlineMillis = 15_000;

const startSidecar = (
  data: string,
  models = join(data, "models"),
): ChildProcessWithoutNullStreams => {
  const { DISPLAY: _display, WAYLAND_DISPLAY: _wayland, ...env } = process.env;
  return spawn(process.execPath, [program], {
    env: { ...env, SPEECHIFY_DATA: data, SPEECHIFY_MODELS: models },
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

const session = async (data: string, commands: ReadonlyArray<Command>) => {
  const sidecar = startSidecar(data);
  const messages: Array<Message> = [];
  const lastId = commands.at(-1)?.id;
  try {
    sidecar.stdin.write(commands.map((command) => `${JSON.stringify(command)}\n`).join(""));
    const reading = readAllLines(sidecar, (message) => {
      messages.push(message);
      if ("id" in message && message.id === lastId) sidecar.stdin.end();
    });
    await withinDeadline(Promise.all([reading, exited(sidecar)]), sidecar);
  } finally {
    sidecar.stdin.end();
    if (sidecar.exitCode === null && sidecar.signalCode === null) sidecar.kill("SIGKILL");
  }
  return messages;
};

const announcedWords = (messages: ReadonlyArray<Message>) =>
  messages.flatMap((message) =>
    message._tag === "Numbered" && message.event._tag === "VocabularyChanged"
      ? [message.event.terms]
      : [],
  );

const onLinux = { skip: process.platform !== "linux" && "needs a Linux machine without a display" };

test(
  "the sidecar speaks only protocol, keeps your words and exits when the window goes away",
  onLinux,
  async () => {
    const data = mkdtempSync(join(tmpdir(), "speechify-sidecar-"));
    const messages = await session(data, [
      { _tag: "Replay", id: "replay" },
      { _tag: "AddTerm", id: "add", term: { written: "Priya", heard: ["pria"] } },
      { _tag: "AddTerm", id: "again", term: { written: "PRIYA", heard: [" pre ya "] } },
      { _tag: "AddTerm", id: "other", term: { written: "Kubernetes", heard: [] } },
      { _tag: "RemoveTerm", id: "remove", written: "Priya" },
    ]);
    const snapshot = messages.find((message) => message._tag === "Snapshot");
    assert.equal(snapshot?._tag === "Snapshot" && snapshot.id, "replay");
    assert.ok(
      messages.some((message) => message._tag === "Numbered" && message.event._tag === "Failed"),
      "without a display the sidecar reports that it cannot read keys",
    );
    assert.deepEqual(announcedWords(messages), [
      [],
      [{ written: "Priya", heard: ["pria"] }],
      [{ written: "PRIYA", heard: ["pria", "pre ya"] }],
      [
        { written: "PRIYA", heard: ["pria", "pre ya"] },
        { written: "Kubernetes", heard: [] },
      ],
      [{ written: "Kubernetes", heard: [] }],
    ]);
    const answers = messages.filter((message) => message._tag === "Answer");
    assert.deepEqual(
      answers.map((answer) => answer.id),
      ["add", "again", "other", "remove"],
    );
    assert.ok(answers.every((answer) => answer._tag === "Answer" && answer.error === undefined));
    const restarted = await session(data, [{ _tag: "Replay", id: "later" }]);
    assert.deepEqual(announcedWords(restarted), [[{ written: "Kubernetes", heard: [] }]]);
  },
);

const onMac = { skip: process.platform !== "darwin" && "needs macOS" };
const settleMillis = 120_000;
const outlivesTheHook = 3_000;

type Seen = (events: ReadonlyArray<Event>) => boolean;

const settled: Seen = (events) => {
  const loaded = events.findIndex((event) => event._tag === "Loading");
  return events.some(
    (event, at) =>
      event._tag === "Ready" ||
      event._tag === "Failed" ||
      (event._tag === "NeedsPermission" && loaded >= 0 && at > loaded),
  );
};

const until = (seen: () => boolean) =>
  new Promise<void>((resolve, reject) => {
    const began = Date.now();
    const poll = setInterval(() => {
      if (!seen() && Date.now() - began < settleMillis) return;
      clearInterval(poll);
      if (seen()) resolve();
      else reject(new Error("the sidecar neither got ready nor asked for Accessibility"));
    }, 100);
  });

test(
  "on a Mac the sidecar is ready only with Accessibility, never crashes without it, and keeps answering",
  onMac,
  async () => {
    const data = mkdtempSync(join(tmpdir(), "speechify-mac-"));
    const models = dirname(await Effect.runPromise(modelPath));
    const sidecar = startSidecar(data, models);
    const messages: Array<Message> = [];
    const events = () =>
      messages.flatMap((message) => (message._tag === "Numbered" ? [message.event] : []));
    const reading = readAllLines(sidecar, (message) => messages.push(message));
    try {
      await until(
        () => settled(events()) || sidecar.exitCode !== null || sidecar.signalCode !== null,
      );
      await new Promise((resolve) => setTimeout(resolve, outlivesTheHook));
      sidecar.stdin.write(
        `${JSON.stringify({ _tag: "AddTerm", id: "add", term: { written: "Priya", heard: [] } })}\n`,
      );
      await until(() =>
        messages.some((message) => message._tag === "Answer" && message.id === "add"),
      );
      sidecar.stdin.end();
      await withinDeadline(Promise.all([reading, exited(sidecar)]), sidecar);
    } finally {
      if (sidecar.exitCode === null && sidecar.signalCode === null) sidecar.kill("SIGKILL");
    }
    const seen = events();
    assert.equal(sidecar.signalCode, null, JSON.stringify(seen));
    assert.equal(sidecar.exitCode, 0, JSON.stringify(seen));
    assert.ok(!seen.some((event) => event._tag === "Failed"), JSON.stringify(seen));
    const waiting = seen.some(
      (event) => event._tag === "NeedsPermission" && event.permission === "Accessibility",
    );
    const ready = seen.some((event) => event._tag === "Ready");
    assert.ok(waiting !== ready, JSON.stringify(seen));
  },
);
