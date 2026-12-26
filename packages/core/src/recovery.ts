import { Clock, Effect } from "effect";
import { entryFor, flacName, Library, millisOf, wordsFor } from "./library.ts";
import { Feedback } from "./platform.ts";
import { Recognizer } from "./recognizer.ts";
import { Recordings } from "./recordings.ts";
import { TextPipeline } from "./text/pipeline.ts";
import { transcribeRecording } from "./transcription.ts";
import type { PlatformError } from "./errors.ts";
import type { LeftOver } from "./unfinished.ts";

interface Recorded {
  readonly name: string;
  readonly read: Effect.Effect<Float32Array, PlatformError>;
  readonly forget: Effect.Effect<void>;
}

export interface Heard {
  readonly raw: string;
  readonly model: string;
  readonly samples: number;
  readonly keepRecording: boolean;
}

const finish = (recorded: Recorded | undefined, keepRecording: boolean) =>
  Effect.gen(function* () {
    if (recorded === undefined) return;
    if (!keepRecording) return yield* recorded.forget;
    const recordings = yield* Recordings;
    yield* recordings.keep({ ...recorded, name: flacName(recorded.name) });
  });

const failed = (message: string) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    yield* feedback.report({ _tag: "Failed", message });
  });

export const keepInHistory = (text: string, recorded: Recorded | undefined, heard: Heard) =>
  Effect.gen(function* () {
    if (text === "") return yield* recorded?.forget ?? Effect.void;
    const library = yield* Library;
    const feedback = yield* Feedback;
    const at = yield* Clock.currentTimeMillis;
    const sound = recorded !== undefined && heard.keepRecording;
    yield* library.record({
      ...entryFor(text, at),
      ...(recorded ? { recording: recorded.name } : {}),
      raw: heard.raw,
      model: heard.model,
      ms: millisOf(heard.samples),
      ...(sound ? { audio: flacName(recorded.name) } : {}),
    });
    yield* feedback.report({ _tag: "HistorySaved" });
    yield* finish(recorded, heard.keepRecording);
  }).pipe(Effect.catch((error) => failed(`could not save the dictation: ${error.message}`)));

const writeDown = (leftOver: LeftOver) =>
  Effect.gen(function* () {
    const library = yield* Library;
    const settings = yield* library.settings;
    if (yield* library.hasRecorded(leftOver.name))
      return yield* finish(leftOver, settings.keepRecordings);
    const recognizer = yield* Recognizer;
    const pipeline = yield* TextPipeline;
    const eachPiece = (audio: Float32Array) =>
      Effect.scoped(Effect.flatMap(recognizer.reserve, (reserved) => reserved.transcribe(audio)));
    const audio = yield* leftOver.read;
    const heard = yield* transcribeRecording(eachPiece, audio);
    const terms = yield* wordsFor(settings);
    const { text } =
      heard === ""
        ? { text: heard }
        : yield* pipeline.clean(heard, { cleanup: settings.cleanup, terms });
    yield* keepInHistory(text, leftOver, {
      raw: heard,
      model: recognizer.model,
      samples: audio.length,
      keepRecording: settings.keepRecordings,
    });
  }).pipe(
    Effect.catch((error) =>
      failed(`could not write down an unfinished recording: ${error.message}`),
    ),
  );

export const recover = (leftOver: ReadonlyArray<LeftOver>) =>
  Effect.forEach(leftOver, writeDown, { discard: true });
