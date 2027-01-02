import { Microphone } from "@speechify/os/services";
import { Recognizer, sampleRate } from "@speechify/dictation/recognizer";
import { MicrophoneLive } from "@speechify/os/microphone";
import * as TranscribeCpp from "@speechify/transcribe-cpp";
import { Speaker } from "decibri";
import { Effect, Fiber, Layer, Stream } from "effect";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Clip, clips, errorRate, modelPath, samples } from "@speechify/harness";

const mostWordsWrong = 0.15;
const endsOnSpeech = "clips/svarah-3252.wav";
const cable = process.env.SPEECHIFY_TEST_CABLE === "1";
const noMicrophone = process.env.SPEECHIFY_TEST_NO_MICROPHONE === "1";

const speakAloud = (clip: Clip) =>
  Effect.promise(async () => {
    const speaker = new Speaker({ sampleRate, channels: 1, dtype: "float32" });
    await speaker.writeAsync(Buffer.from(samples(clip).buffer));
    await speaker.drainAsync();
    speaker.stop();
  });

const lastWordOf = (text: string) =>
  text
    .toLowerCase()
    .match(/[\p{L}\p{N}']+/gu)
    ?.at(-1);

const dictateAloud = (clip: Clip) =>
  Effect.gen(function* () {
    const microphone = yield* Microphone;
    const recognizer = yield* Recognizer;
    const recording = yield* microphone.open;
    const reserved = yield* recognizer.reserve;
    const streaming = yield* reserved.stream;
    const listening = yield* Effect.forkScoped(
      recording.audio.pipe(Stream.runForEach(streaming.feed), Effect.andThen(streaming.finish)),
    );
    yield* speakAloud(clip);
    yield* recording.stop;
    const heard = yield* Fiber.join(listening);
    return heard.committed + heard.tentative;
  }).pipe(Effect.scoped);

test(
  "speech played into the microphone is heard to the last word",
  { skip: !cable && "needs SPEECHIFY_TEST_CABLE and a speaker looped back to the microphone" },
  async () => {
    const clip = clips.find((candidate) => candidate.audio === endsOnSpeech);
    assert.ok(clip);
    const model = await Effect.runPromise(modelPath);
    const heard = await Effect.runPromise(
      dictateAloud(clip).pipe(
        Effect.provide(Layer.mergeAll(MicrophoneLive, TranscribeCpp.layer(model))),
        Effect.timeout("2 minutes"),
      ),
    );
    console.log(`${clip.transcript} | ${heard}`);
    assert.ok(errorRate(clip.transcript, heard) <= mostWordsWrong, `heard: ${heard}`);
    assert.equal(lastWordOf(heard), lastWordOf(clip.transcript));
  },
);

test(
  "without a microphone the press fails at once and says so",
  { skip: !noMicrophone && "needs SPEECHIFY_TEST_NO_MICROPHONE and no microphone" },
  async () => {
    const problem = await Effect.runPromise(
      Microphone.pipe(
        Effect.flatMap((microphone) => microphone.open),
        Effect.scoped,
        Effect.flip,
        Effect.provide(MicrophoneLive),
      ),
    );
    assert.match(problem.message, /^No microphone (was found|could be reached)/);
  },
);
