import { run, TextPipeline } from "@speechify/core";
import { LibraryIn } from "@speechify/os/library";
import * as TranscribeCpp from "@speechify/transcribe-cpp";
import { Effect, Exit, Layer, ManagedRuntime, Scope } from "effect";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Clip, clips } from "./clips.ts";
import { modelPath } from "./model.ts";
import { makeReplay } from "./replay.ts";
import { errorRate } from "./words.ts";

const mostWordsWrong = 0.15;
const stepTimeout = "2 minutes";

type Replay = Effect.Success<typeof makeReplay>;

let replay: Replay;
let scope: Scope.Closeable;
const runtime = ManagedRuntime.make(Layer.empty);
const perform = <A, E>(effect: Effect.Effect<A, E>) =>
  runtime.runPromise(Effect.timeout(effect, stepTimeout));

before(async () => {
  const model = await runtime.runPromise(modelPath);
  replay = await runtime.runPromise(makeReplay);
  scope = await runtime.runPromise(Scope.make());
  const library = LibraryIn(mkdtempSync(join(tmpdir(), "speechify-dictation-")));
  const program = run.pipe(
    Effect.provide(
      Layer.mergeAll(replay.platform, TranscribeCpp.layer(model), TextPipeline.rules, library),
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

test("a second press while the first is still finishing is not lost", async () => {
  const [first, second] = clips;
  assert.ok(first && second);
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
});
