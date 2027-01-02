import { DictationEngine } from "@speechify/dictation";
import { Chat } from "@speechify/dictation/chat";
import { Recognizer } from "@speechify/dictation/recognizer";
import { Effect, Layer } from "effect";
import {
  type App,
  clips,
  errorRate,
  samples,
  seededData,
  sharedRecognizer,
  startApp,
} from "@speechify/harness";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { using, wordsOf } from "./using.ts";

const mostWordsWrong = 0.15;
const rate = 16_000;
const twentyMinutes = 20 * 60 * rate;

const historyOf = async (app: App) => {
  const answer = await app.ask({ _tag: "History", id: crypto.randomUUID() });
  return answer._tag === "History" ? answer.entries.map((entry) => entry.text) : [];
};

const dictateAndCount = async (data: string) =>
  using(await startApp({ data }), async (app) => {
    const [clip] = clips;
    assert.ok(clip);
    await app.hold(clip);
    await app.nextPaste();
    await app.waitFor("HistorySaved");
    return historyOf(app);
  });

test("a dictation cut off by an unplugged microphone is written down once, at the next start", async () => {
  const clip = clips[2];
  assert.ok(clip);
  const data = seededData();
  await using(await startApp({ data }), async (app) => {
    const release = await app.pressAndHold(clip, "RightShift", {
      lost: "the microphone was unplugged",
    });
    await release();
    assert.match(await app.failure(), /the microphone was unplugged/);
    assert.deepEqual(await app.pastesSoFar(), []);
    assert.deepEqual(await historyOf(app), []);
  });
  const recovered = await using(await startApp({ data }), async (app) => {
    await app.waitFor("HistorySaved");
    assert.deepEqual(await app.pastesSoFar(), [], "a recovered dictation is kept, not pasted");
    return historyOf(app);
  });
  assert.equal(recovered.length, 1, `${recovered}`);
  assert.ok(errorRate(clip.transcript, recovered[0]!) <= mostWordsWrong, `${recovered[0]}`);
  assert.equal((await dictateAndCount(data)).length, 2, "it is written down once");
});

test("a recording stops at exactly twenty minutes and pastes what was said before", async () => {
  const [before, , , , after] = clips;
  assert.ok(before && after);
  const endsBeforeTheLimit = samples(before);
  const startsAtTheLimit = samples(after);
  const audio = new Float32Array(twentyMinutes + startsAtTheLimit.length + rate);
  audio.set(endsBeforeTheLimit, twentyMinutes - endsBeforeTheLimit.length - rate / 10);
  audio.set(startsAtTheLimit, twentyMinutes);
  await using(await startApp(), async (app) => {
    const { release } = await app.press(audio, "RightShift", { pace: "flood" });
    const pasted = await app.nextPaste();
    assert.equal(
      await app.closedWithKeyDown(),
      1,
      "the microphone closes at the limit, while the key is down",
    );
    await release();
    const words = wordsOf(pasted);
    assert.ok(
      errorRate(before.transcript, pasted) <= mostWordsWrong && words.includes("brand"),
      `everything up to the limit is kept: ${pasted}`,
    );
    assert.ok(
      !words.includes("can") && !words.includes("change"),
      `nothing after the limit is kept: ${pasted}`,
    );
  });
});

test("a dictation whose history could not be saved is pasted, then saved once at the next start", async () => {
  const clip = clips[3];
  assert.ok(clip);
  const data = seededData();
  const history = join(data, "history.jsonl");
  const unfinished = join(data, "unfinished");
  mkdirSync(history);
  await using(await startApp({ data }), async (app) => {
    await app.hold(clip);
    const pasted = await app.nextPaste();
    assert.ok(errorRate(clip.transcript, pasted) <= mostWordsWrong, `pasted: ${pasted}`);
    assert.match(await app.failure(), /could not save the dictation/);
  });
  rmdirSync(history);
  chmodSync(unfinished, 0o555);
  try {
    await using(await startApp({ data }), (app) => app.waitFor("HistorySaved"));
    const saved = await dictateAndCount(data);
    assert.equal(saved.length, 2, `saved once, even when the recording can't be deleted: ${saved}`);
    assert.ok(errorRate(clip.transcript, saved[1]!) <= mostWordsWrong, `${saved[1]}`);
  } finally {
    chmodSync(unfinished, 0o755);
  }
});

test("the engine turns audio into text with custom spellings without a desktop session", async () => {
  const clip = clips[0];
  assert.ok(clip);
  const engine = DictationEngine.layer.pipe(
    Layer.provide(Layer.mergeAll(Layer.effect(Recognizer, sharedRecognizer), Chat.unavailable)),
  );
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const dictation = yield* DictationEngine;
      return yield* dictation.recording(samples(clip), {
        cleanup: true,
        terms: [{ written: "BrandName", heard: ["brand"] }],
      });
    }).pipe(Effect.provide(engine)),
  );
  assert.deepEqual(result.problems, []);
  assert.match(result.text, /\bBrandName\b/);
  assert.ok(
    errorRate(clip.transcript.replace("brand", "BrandName"), result.text) <= mostWordsWrong,
    result.text,
  );
});

test("a recovered recording is written down with the new words in the list", async () => {
  const clip = clips.find(({ transcript }) => transcript.includes("bodo"));
  assert.ok(clip);
  const engine = DictationEngine.layer.pipe(
    Layer.provide(Layer.mergeAll(Layer.effect(Recognizer, sharedRecognizer), Chat.unavailable)),
  );
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const dictation = yield* DictationEngine;
      return yield* dictation.recording(samples(clip), {
        cleanup: true,
        terms: [{ written: "Bodho", heard: [] }],
      });
    }).pipe(Effect.provide(engine)),
  );
  assert.match(result.text, /\bBodho\b/);
});
