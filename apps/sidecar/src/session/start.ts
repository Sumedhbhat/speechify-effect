import { DictationEngine } from "@speechify/dictation";
import { Effect, type Layer } from "effect";
import { Models, type Progress, referenceModel } from "@speechify/dictation/models";
import { failure, Feedback } from "@speechify/protocol";
import type { Recognizer } from "@speechify/dictation/recognizer";
import { run } from "./run.ts";

const unknownSizeStep = 8 * 1024 * 1024;

const reportSteps = (
  feedback: Feedback["Service"],
  downloaded: { happened: boolean },
): Progress => {
  let lastStep = -1;
  return (received, total) => {
    const step =
      total > 0 ? Math.floor((received * 100) / total) : Math.floor(received / unknownSizeStep);
    if (step === lastStep) return Effect.void;
    lastStep = step;
    downloaded.happened = true;
    return feedback.report({ _tag: "Downloading", received, total });
  };
};

const prepareAndRun = <E>(
  recognizerFor: (modelPath: string) => Layer.Layer<Recognizer, E>,
  feedback: Feedback["Service"],
) =>
  Effect.gen(function* () {
    const models = yield* Models;
    const downloaded = { happened: false };
    yield* feedback.report({ _tag: "Loading" });
    const modelPath = yield* models.ensure(referenceModel, reportSteps(feedback, downloaded));
    if (downloaded.happened) yield* feedback.report({ _tag: "Loading" });
    yield* run.pipe(
      Effect.provide(DictationEngine.layer),
      Effect.provide(recognizerFor(modelPath)),
    );
  });

export const start = <E>(recognizerFor: (modelPath: string) => Layer.Layer<Recognizer, E>) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    yield* prepareAndRun(recognizerFor, feedback).pipe(
      Effect.catch((error) => feedback.report(failure(error))),
    );
  });
