import { type Command, type Message, MessageLine } from "@speechify/core";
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

const startSidecar = (data: string): ChildProcessWithoutNullStreams => {
  const { DISPLAY: _display, WAYLAND_DISPLAY: _wayland, ...env } = process.env;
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
const outlivesTheHook = 3_000;

test(
  "on a Mac the sidecar checks Accessibility before reading keys and stays alive to answer",
  onMac,
  async () => {
    const data = mkdtempSync(join(tmpdir(), "speechify-mac-"));
    const sidecar = startSidecar(data);
    const messages: Array<Message> = [];
    const reading = readAllLines(sidecar, (message) => messages.push(message));
    try {
      sidecar.stdin.write(
        `${JSON.stringify({ _tag: "AddTerm", id: "add", term: { written: "Priya", heard: [] } })}\n`,
      );
      await new Promise((resolve) => setTimeout(resolve, outlivesTheHook));
      sidecar.stdin.end();
      await withinDeadline(Promise.all([reading, exited(sidecar)]), sidecar);
    } finally {
      if (sidecar.exitCode === null && sidecar.signalCode === null) sidecar.kill("SIGKILL");
    }
    assert.equal(sidecar.signalCode, null);
    assert.equal(sidecar.exitCode, 0);
    assert.ok(messages.some((message) => message._tag === "Answer" && message.id === "add"));
    const events = messages.flatMap((message) =>
      message._tag === "Numbered" ? [message.event] : [],
    );
    const waiting = events.some(
      (event) => event._tag === "NeedsPermission" && event.permission === "Accessibility",
    );
    const started = events.some((event) => event._tag === "Loading");
    assert.ok(waiting || started, JSON.stringify(events));
    assert.ok(!events.some((event) => event._tag === "Failed"), JSON.stringify(events));
  },
);
