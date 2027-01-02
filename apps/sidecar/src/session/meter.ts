import { type Cause, Effect, Queue, Stream } from "effect";
import { voiceMeter } from "./level.ts";
import { Feedback } from "@speechify/protocol";
import { sampleRate } from "@speechify/dictation/recognizer";
import { shortestPressMillis } from "@speechify/shortcuts";

const tooShortToShow = (shortestPressMillis / 1_000) * sampleRate;

export const showLevels = (dictation: number) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    const levels = yield* Queue.sliding<number, Cause.Done>(1);
    const level = voiceMeter();
    let heard = 0;
    yield* Stream.fromQueue(levels).pipe(
      Stream.runForEach((latest) => feedback.report({ _tag: "Level", level: latest, dictation })),
      Effect.ensuring(feedback.report({ _tag: "RecordingEnded", dictation })),
      Effect.forkScoped,
    );
    return {
      hear: (audio: Float32Array) => {
        const latest = level(audio);
        heard += audio.length;
        return heard < tooShortToShow ? Effect.void : Effect.asVoid(Queue.offer(levels, latest));
      },
      end: Effect.asVoid(Queue.end(levels)),
    };
  });
