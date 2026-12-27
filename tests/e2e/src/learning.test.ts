import { type Message, sampleRate, Saved, type SettingsChanges } from "@speechify/core";
import {
  type App,
  type Clip,
  clips,
  errorRate,
  modelPath,
  samples,
  startApp,
} from "@speechify/harness";
import { FLACDecoder } from "@wasm-audio-decoders/flac";
import { Effect, Schema } from "effect";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { test } from "node:test";

const decodeKept = Schema.decodeUnknownSync(Schema.fromJsonString(Saved));
const largestSample = 32_767;

const keptIn = (app: App) =>
  readFileSync(join(app.data, "history.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => decodeKept(line));

const decodedInts = (audio: Float32Array) =>
  Array.from(audio, (sample) => Math.round(sample * largestSample));

const keptInts = (audio: Float32Array) =>
  Array.from(audio, (sample) => Math.trunc(Math.max(-1, Math.min(1, sample)) * largestSample) + 0);

const lastHeard = (messages: ReadonlyArray<Message>, dictation: number) =>
  messages
    .flatMap((message) =>
      message._tag === "Numbered" &&
      message.event._tag === "Heard" &&
      message.event.dictation === dictation
        ? [message.event.text]
        : [],
    )
    .map(({ committed, tentative }) => (committed + tentative).trim())
    .at(-1);

const choose = async (app: App, changes: SettingsChanges) => {
  const answer = await app.ask({ _tag: "ChangeSettings", id: crypto.randomUUID(), changes });
  assert.equal(answer._tag === "Answer" && answer.error, undefined);
};

const dictate = async (app: App, clip: Clip) => {
  await app.hold(clip);
  const finished = await app.waitFor("Finished");
  const pasted = await app.nextPaste();
  await app.waitFor("HistorySaved");
  return { dictation: finished.dictation, pasted };
};

const wordsOf = (text: string) =>
  Array.from(text.toLowerCase().matchAll(/\p{L}+/gu), ([word]) => word);

test("each dictation keeps what the model heard, its name, the length and the exact sound, even when the app closes at once", async () => {
  const app = await startApp();
  const sounds = new Map<string, Float32Array>();
  try {
    await app.waitFor("Ready");
    const path = await Effect.runPromise(modelPath);
    const model = basename(path, extname(path));
    for (const clip of clips.slice(0, 3)) {
      const { dictation, pasted } = await dictate(app, clip);
      const kept = keptIn(app).at(-1);
      assert.ok(kept?.audio && kept.recording);
      assert.equal(kept.audio, `${kept.recording}.flac`);
      assert.equal(kept.text, pasted);
      assert.equal(kept.raw, lastHeard(app.messages, dictation));
      assert.ok(errorRate(clip.transcript, kept.raw ?? "") <= 0.15, kept.raw);
      assert.equal(kept.model, model);
      const sound = samples(clip);
      assert.equal(kept.ms, Math.floor((sound.length * 1000) / sampleRate));
      sounds.set(kept.audio, sound);
    }
  } finally {
    await app.close();
  }
  const decoder = new FLACDecoder();
  try {
    await decoder.ready;
    for (const [name, sound] of sounds) {
      const decoded = await decoder.decodeFile(readFileSync(join(app.data, "recordings", name)));
      await decoder.reset();
      assert.equal(decoded.sampleRate, sampleRate);
      assert.deepEqual(decodedInts(decoded.channelData[0] ?? new Float32Array()), keptInts(sound));
    }
  } finally {
    decoder.free();
  }
});

test("with Keep recordings off only the text is kept, and a quick tap keeps nothing", async () => {
  const app = await startApp();
  try {
    await app.waitFor("Ready");
    await choose(app, { keepRecordings: false });
    const [clip] = clips;
    assert.ok(clip);
    await dictate(app, clip);
    await app.tap();
    await app.waitFor("Cancelled");
    const kept = keptIn(app);
    assert.equal(kept.length, 1);
    assert.equal(kept[0]?.audio, undefined);
    assert.ok(kept[0]?.raw);
    assert.equal(existsSync(join(app.data, "recordings")), false);
  } finally {
    await app.close();
  }
});

const learnedFor = new Map([
  ["water", "soda"],
  ["other", "different"],
  ["brand", "company"],
]);

const learned = (entries: ReadonlyArray<Record<string, unknown>>) =>
  `${JSON.stringify({ version: 1, entries }, null, 2)}\n`;

test("learned words from every device apply once switched on: the newest wins, a removal sticks and your words win", async () => {
  const app = await startApp();
  try {
    await app.waitFor("Ready");
    const [clip] = clips;
    assert.ok(clip);
    const before = wordsOf((await dictate(app, clip)).pasted);
    for (const word of ["water", "bottles", "other", "brand"]) assert.ok(before.includes(word));
    const folder = join(app.data, "learned");
    mkdirSync(folder);
    writeFileSync(
      join(folder, "desktop.json"),
      learned([
        { heard: "water", written: "juice", at: 100 },
        { heard: "bottles", written: "flasks", at: 100 },
        { heard: "other", written: "another", at: 300 },
        { heard: "brand", written: "label", at: 100 },
      ]),
    );
    writeFileSync(
      join(folder, "laptop.json"),
      learned([
        { heard: "Water", written: "soda", at: 200 },
        { heard: "bottles", written: "flasks", at: 400, removed: true },
        { heard: "other", written: "different", at: 300 },
        { heard: "", written: "WaterWorks", at: 100 },
      ]),
    );
    writeFileSync(join(folder, "broken.json"), "{");
    writeFileSync(join(folder, "notes.txt"), "not a table");
    await choose(app, { learnedWords: true });
    await app.ask({
      _tag: "AddTerm",
      id: crypto.randomUUID(),
      term: { written: "Company", heard: ["brand"] },
    });
    const after = wordsOf((await dictate(app, clip)).pasted);
    assert.deepEqual(
      after,
      before.map((word) => learnedFor.get(word) ?? word),
    );
    await choose(app, { learnedWords: false });
    assert.deepEqual(
      wordsOf((await dictate(app, clip)).pasted),
      before.map((word) => (word === "brand" ? "company" : word)),
    );
  } finally {
    await app.close();
  }
});
