import { Clock, Effect } from "effect";
import { entryFor, Library } from "./library.ts";
import { Feedback } from "./platform.ts";
import { Recognizer, type Reserved } from "./recognizer.ts";
import { TextPipeline } from "./text/pipeline.ts";
import { transcribeRecording } from "./transcription.ts";
import type { LeftOver } from "./unfinished.ts";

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
    const library = yield* Library;
    const feedback = yield* Feedback;
    const at = yield* Clock.currentTimeMillis;
    yield* library.record(entryFor(text, at), recorded?.name);
    yield* feedback.report({ _tag: "HistorySaved" });
    yield* recorded?.forget ?? Effect.void;
  }).pipe(Effect.catch((error) => failed(`could not save the dictation: ${error.message}`)));

const writeDown = (reserved: Reserved) => (leftOver: LeftOver) =>
  Effect.gen(function* () {
    const library = yield* Library;
    if (yield* library.hasRecorded(leftOver.name)) return yield* leftOver.forget;
    const pipeline = yield* TextPipeline;
    const heard = yield* transcribeRecording(reserved, yield* leftOver.read);
    const settings = yield* library.settings;
    const terms = yield* library.vocabulary;
    const { text } =
      heard === ""
        ? { text: heard }
        : yield* pipeline.clean(heard, { cleanup: settings.cleanup, terms });
    yield* keepInHistory(text, leftOver);
  }).pipe(
    Effect.catch((error) =>
      failed(`could not write down an unfinished recording: ${error.message}`),
    ),
  );

export const recover = (leftOver: ReadonlyArray<LeftOver>) =>
  Effect.gen(function* () {
    if (leftOver.length === 0) return;
    const recognizer = yield* Recognizer;
    const reserved = yield* recognizer.reserve;
    yield* Effect.forEach(leftOver, writeDown(reserved), { discard: true });
  }).pipe(Effect.scoped);
