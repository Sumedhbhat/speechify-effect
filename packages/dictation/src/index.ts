import { Context, Effect, Fiber, Layer } from "effect";
import { Chat } from "./chat.ts";
import { Recognizer } from "./recognizer.ts";
import { TextPipeline, type TextChoices } from "./text/pipeline.ts";
import { wordsIn } from "./text/terms.ts";
import { spans } from "./tracing.ts";
import { type Heard, type Report, transcribe, transcribeRecording } from "./transcription.ts";

export type { TextChoices, Cleaned } from "./text/pipeline.ts";

interface Progress {
  readonly heard: Report;
  readonly polishing: Effect.Effect<void>;
}

const makeEngine = Effect.gen(function* () {
  const recognizer = yield* Recognizer;
  const pipeline = yield* TextPipeline;
  const chat = yield* Chat;
  const lifetime = yield* Effect.scope;

  const live = (audio: Heard, choices: TextChoices, progress: Progress) =>
    Effect.gen(function* () {
      if (choices.polish) yield* Effect.forkIn(Effect.ignore(chat.warm(choices.polish)), lifetime);

      // Release the recognizer before polishing so another dictation can start immediately.
      const listening = yield* recognizer.reserve.pipe(
        Effect.flatMap((reserved) =>
          transcribe(reserved, audio, progress.heard, wordsIn(choices.terms)),
        ),
        Effect.scoped,
        Effect.forkScoped,
      );
      const finish = Effect.gen(function* () {
        const heard = yield* Fiber.join(listening).pipe(Effect.withSpan(spans.finish));
        if (choices.polish && heard.trim() !== "") yield* progress.polishing;
        return yield* pipeline.clean(heard, choices);
      });
      return { finish, cancel: Fiber.interrupt(listening) };
    });

  // Reserve each piece independently so a long recording needn't block live speech.
  const eachPiece = (words: ReadonlyArray<string>) => (audio: Float32Array) =>
    Effect.scoped(
      Effect.flatMap(recognizer.reserve, (reserved) => reserved.transcribe(audio, words)),
    );

  const recording = (audio: Float32Array, choices: TextChoices) =>
    Effect.gen(function* () {
      const heard = yield* transcribeRecording(eachPiece(wordsIn(choices.terms)), audio);
      if (heard === "") return { text: "", problems: [] };
      return yield* pipeline.clean(heard, choices);
    });

  return { live, recording };
});

export class DictationEngine extends Context.Service<
  DictationEngine,
  Effect.Success<typeof makeEngine>
>()("@speechify/dictation/DictationEngine") {
  static layer = Layer.effect(DictationEngine, makeEngine).pipe(Layer.provide(TextPipeline.layer));
}
