import { Effect } from "effect";
import { DictationEngine } from "@speechify/dictation";
import { Feedback } from "@speechify/protocol";
import { UserData, type LeftOver } from "@speechify/user-data";

interface Recorded {
  readonly name: string;
  readonly forget: Effect.Effect<void>;
}

const failed = (message: string) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    yield* feedback.report({ _tag: "Failed", message });
  });

export const keepInHistory = (text: string, recorded: Recorded | undefined) =>
  Effect.gen(function* () {
    if (text === "") return yield* recorded?.forget ?? Effect.void;
    const data = yield* UserData;
    const feedback = yield* Feedback;
    yield* data.record(text, recorded?.name);
    yield* feedback.report({ _tag: "HistorySaved" });
    yield* recorded?.forget ?? Effect.void;
  }).pipe(Effect.catch((error) => failed(`could not save the dictation: ${error.message}`)));

const writeDown = (leftOver: LeftOver) =>
  Effect.gen(function* () {
    const data = yield* UserData;
    if (yield* data.hasRecorded(leftOver.name)) return yield* leftOver.forget;
    const engine = yield* DictationEngine;
    const audio = yield* leftOver.read;
    const { cleanup } = yield* data.settings;
    const terms = yield* data.vocabulary;
    const { text } = yield* engine.recording(audio, { cleanup, terms });
    yield* keepInHistory(text, leftOver);
  }).pipe(
    Effect.catch((error) =>
      failed(`could not write down an unfinished recording: ${error.message}`),
    ),
  );

export const recover = (leftOver: ReadonlyArray<LeftOver>) =>
  Effect.forEach(leftOver, writeDown, { discard: true });
