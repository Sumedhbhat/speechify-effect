import {
  defaultSettings,
  Library,
  run,
  type Settings,
  type Term,
  TextPipeline,
  type Timing,
  timingTracer,
} from "@speechify/core";
import { ChatLive } from "@speechify/os/chat";
import { LibraryIn } from "@speechify/os/library";
import * as TranscribeCpp from "@speechify/transcribe-cpp";
import { Context, Effect, Exit, Layer, ManagedRuntime, Scope } from "effect";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Clip, clips } from "./clips.ts";
import { fakeChat } from "./fakeChat.ts";
import { modelPath } from "./model.ts";
import { makeReplay } from "./replay.ts";
import { errorRate } from "./words.ts";

const mostWordsWrong = 0.15;
const stepTimeout = "2 minutes";

type Replay = Effect.Success<typeof makeReplay>;

let replay: Replay;
let scope: Scope.Closeable;
let library: Library["Service"];
const timings: Array<Timing> = [];
const runtime = ManagedRuntime.make(Layer.empty);
const perform = <A, E>(effect: Effect.Effect<A, E>) =>
  runtime.runPromise(Effect.timeout(effect, stepTimeout));

before(async () => {
  const model = await runtime.runPromise(modelPath);
  replay = await runtime.runPromise(makeReplay);
  scope = await runtime.runPromise(Scope.make());
  const dir = mkdtempSync(join(tmpdir(), "speechify-dictation-"));
  const built = await runtime.runPromise(Layer.buildWithScope(LibraryIn(dir), scope));
  library = Context.get(built, Library);
  const program = run.pipe(
    Effect.withTracer(timingTracer((timing) => timings.push(timing))),
    Effect.provide(
      Layer.mergeAll(
        replay.platform,
        TranscribeCpp.layer(model),
        TextPipeline.layer.pipe(Layer.provideMerge(ChatLive)),
        Layer.succeed(Library, library),
      ),
    ),
  );
  await runtime.runPromise(Effect.forkIn(program, scope));
  await perform(replay.waitFor("Ready"));
});

after(async () => {
  await runtime.runPromise(Scope.close(scope, Exit.void));
  await runtime.dispose();
});

const dictate = (clip: Clip) =>
  Effect.gen(function* () {
    const heard = yield* replay.say(clip);
    const finished = yield* replay.waitFor("Finished");
    const pasted = yield* replay.nextPaste;
    return { heard, finished, pasted };
  });

test("speech streams while the key is held and is pasted on release", async () => {
  const errors: Array<number> = [];
  for (const clip of clips) {
    const { heard, pasted } = await perform(dictate(clip));
    assert.ok(
      heard.some((event) => event._tag === "Heard"),
      `${clip.audio}: no live text before release`,
    );
    const wrong = errorRate(clip.transcript, pasted);
    console.log(`${wrong.toFixed(2)} ${clip.transcript} | ${pasted}`);
    errors.push(wrong);
  }
  const average = errors.reduce((sum, wrong) => sum + wrong, 0) / errors.length;
  assert.ok(
    average <= mostWordsWrong,
    `average word error rate ${average.toFixed(2)} is above ${mostWordsWrong}`,
  );
});

test("a short tap pastes nothing", async () => {
  await perform(replay.tap);
  await perform(replay.waitFor("Cancelled"));
  assert.deepEqual(await perform(replay.pastesSoFar), []);
});

test("a second press while the first is still finishing is not lost, and each paste is timed once", async () => {
  const [first, second] = clips;
  assert.ok(first && second);
  const timedBefore = timings.length;
  await perform(replay.say(first));
  await perform(replay.say(second));
  const pasted = [await perform(replay.nextPaste), await perform(replay.nextPaste)];
  assert.ok(
    errorRate(first.transcript, pasted[0] ?? "") <= mostWordsWrong,
    `first paste: ${pasted[0]}`,
  );
  assert.ok(
    errorRate(second.transcript, pasted[1] ?? "") <= mostWordsWrong,
    `second paste: ${pasted[1]}`,
  );
  await perform(replay.tap);
  await perform(replay.waitFor("Cancelled"));
  await perform(Effect.sleep("200 millis"));
  assert.equal(timings.length - timedBefore, 2, "two pastes, two timings, and none for the tap");
});

const withSettings = (
  changes: Partial<Settings>,
  scenario: Effect.Effect<void, unknown>,
  terms: ReadonlyArray<Term> = [],
) =>
  Effect.gen(function* () {
    yield* library.setSettings({ ...defaultSettings, ...changes });
    yield* library.setVocabulary(terms);
    yield* scenario;
  }).pipe(
    Effect.ensuring(
      Effect.orDie(Effect.andThen(library.setSettings(defaultSettings), library.setVocabulary([]))),
    ),
  );

const pastesClip = (clip: Clip) =>
  Effect.gen(function* () {
    yield* replay.waitFor("Finished");
    const pasted = yield* replay.nextPaste;
    assert.ok(errorRate(clip.transcript, pasted) <= mostWordsWrong, `pasted: ${pasted}`);
    return pasted;
  });

test("a double tap with the chosen key keeps listening until the next tap of that key", async () => {
  const [clip] = clips;
  assert.ok(clip);
  await perform(
    withSettings(
      { key: "RightAlt", handsFree: true },
      Effect.gen(function* () {
        yield* replay.doubleTap(clip, "RightAlt");
        yield* replay.tapKey("RightShift");
        yield* Effect.sleep("100 millis");
        assert.deepEqual(
          yield* replay.finishedSoFar,
          [],
          "another key does not end hands-free dictation",
        );
        yield* replay.tapKey("RightAlt");
        yield* pastesClip(clip);
      }),
    ),
  );
});

test("a tap followed by an ordinary hold ends when the key is released, with your words and the model", async () => {
  const [, clip] = clips;
  assert.ok(clip);
  const understand = { written: "UNDERSTAND", heard: ["understand"] };
  const shouting = await fakeChat(async (said) => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return said.toUpperCase();
  });
  const timedBefore = timings.length;
  const scenario = Effect.gen(function* () {
    yield* replay.tapThenHold(clip, "RightShift");
    const pasted = yield* pastesClip(clip);
    assert.ok(pasted.includes("UNDERSTAND"), `your words apply: ${pasted}`);
    assert.equal(pasted, pasted.toUpperCase(), "the model's answer is pasted");
  });
  try {
    await perform(
      withSettings({ handsFree: true, polish: true, polishUrl: shouting.url }, scenario, [
        understand,
      ]),
    );
    assert.ok(
      shouting.requests.some((request) => request.path === "/api/generate"),
      "the model is woken on the press",
    );
    assert.equal(shouting.chats().length, 1, "one dictation asks the model once");
    const timed = timings.slice(timedBefore);
    assert.equal(timed.length, 1, `one pasted dictation is timed once: ${JSON.stringify(timed)}`);
    const [timing] = timed;
    assert.ok(
      timing && timing.polishMs >= 30,
      `the model's time is counted as polish: ${JSON.stringify(timing)}`,
    );
    assert.ok(
      timing.totalMs >= timing.recognitionMs + timing.cleanupMs + timing.polishMs + timing.pasteMs,
      `the time after release covers every part: ${JSON.stringify(timing)}`,
    );
  } finally {
    await shouting.close();
  }
});

test("pastes come out in press order even when the first polish is slow", async () => {
  const [first, second] = clips;
  assert.ok(first && second);
  const secondAsked = Promise.withResolvers<void>();
  let asked = 0;
  const slowFirst = await fakeChat(async (said) => {
    asked += 1;
    if (asked === 1) await secondAsked.promise;
    else secondAsked.resolve();
    return said;
  });
  const scenario = Effect.gen(function* () {
    yield* replay.say(first);
    yield* replay.say(second);
    const pasted = [yield* replay.nextPaste, yield* replay.nextPaste];
    assert.ok(
      errorRate(first.transcript, pasted[0] ?? "") <= mostWordsWrong,
      `first paste: ${pasted[0]}`,
    );
    assert.ok(
      errorRate(second.transcript, pasted[1] ?? "") <= mostWordsWrong,
      `second paste: ${pasted[1]}`,
    );
  });
  try {
    await perform(withSettings({ polish: true, polishUrl: slowFirst.url }, scenario));
  } finally {
    await slowFirst.close();
  }
});
