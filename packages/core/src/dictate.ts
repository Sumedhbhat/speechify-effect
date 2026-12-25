import { Deferred, Effect, Fiber, Option, Stream } from "effect";
import { Keeper } from "./keeping.ts";
import { Feedback, Microphone, Paste, type Recording } from "./platform.ts";
import { Recognizer } from "./recognizer.ts";
import { type TextChoices, TextPipeline } from "./text/pipeline.ts";
import { dictationAttribute, spans } from "./timing.ts";
import { fullText } from "./transcript.ts";

export type Ending = "finish" | "cancel";

export interface Press {
  readonly dictation: number;
  readonly released: Deferred.Deferred<Ending>;
  readonly before: Deferred.Deferred<void>;
  readonly turn: Deferred.Deferred<void>;
  readonly choices: TextChoices;
  readonly keepRecording: boolean;
}

interface Heard {
  readonly text: string;
  readonly model: string;
  readonly samples: number;
  readonly audio: Float32Array | undefined;
}

const joined = (chunks: ReadonlyArray<Float32Array>, length: number) => {
  const audio = new Float32Array(length);
  let at = 0;
  for (const chunk of chunks) {
    audio.set(chunk, at);
    at += chunk.length;
  }
  return audio;
};

const listen = (recording: Recording, { dictation, keepRecording }: Press) =>
  Effect.gen(function* () {
    const recognizer = yield* Recognizer;
    const feedback = yield* Feedback;
    const chunks: Array<Float32Array> = [];
    let samples = 0;
    const audio = recording.audio.pipe(
      Stream.tap((chunk) =>
        Effect.sync(() => {
          samples += chunk.length;
          if (keepRecording) chunks.push(chunk);
        }),
      ),
    );
    const said = yield* recognizer.transcribe(audio).pipe(
      Stream.tap((text) => feedback.report({ _tag: "Heard", text, dictation })),
      Stream.runLast,
      Effect.map(Option.match({ onNone: () => "", onSome: fullText })),
    );
    const kept = keepRecording ? joined(chunks, samples) : undefined;
    return { text: said, model: recognizer.model, samples, audio: kept } satisfies Heard;
  });

const deliver = (heard: Heard, press: Press) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    const paste = yield* Paste;
    const pipeline = yield* TextPipeline;
    const keeper = yield* Keeper;
    const { dictation } = press;
    if (press.choices.polish && heard.text.trim() !== "")
      yield* feedback.report({ _tag: "Polishing", dictation });
    const { text, problems } = yield* pipeline.clean(heard.text, press.choices);
    yield* Deferred.await(press.before);
    yield* feedback.report({ _tag: "Finished", text, dictation });
    yield* Effect.forEach(problems, (reason) =>
      Effect.andThen(
        Effect.logWarning("pasted without polishing", reason),
        feedback.report({ _tag: "Unpolished", reason, dictation }),
      ),
    );
    if (text === "") return;
    yield* paste
      .paste(text)
      .pipe(
        Effect.withSpan(spans.paste),
        Effect.ensuring(keeper.keep({ ...heard, raw: heard.text, text })),
      );
  });

export const dictate = (press: Press) =>
  Effect.gen(function* () {
    const microphone = yield* Microphone;
    const feedback = yield* Feedback;
    const recording = yield* microphone.open;
    const listening = yield* Effect.forkScoped(listen(recording, press));
    const ending = yield* Deferred.await(press.released);
    yield* Effect.gen(function* () {
      if (ending === "cancel") {
        yield* Fiber.interrupt(listening);
        return yield* feedback.report({ _tag: "Cancelled", dictation: press.dictation });
      }
      yield* recording.stop;
      const heard = yield* Fiber.join(listening).pipe(Effect.withSpan(spans.finish));
      yield* deliver(heard, press);
    }).pipe(Effect.withSpan(spans.released));
  }).pipe(
    Effect.scoped,
    Effect.withSpan(spans.dictation, { attributes: { [dictationAttribute]: press.dictation } }),
    Effect.ensuring(
      Effect.andThen(Deferred.await(press.before), Deferred.succeed(press.turn, undefined)),
    ),
  );
