import { Deferred, Effect, Fiber, Option, Stream } from "effect";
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
}

const listen = (recording: Recording, dictation: number) =>
  Effect.gen(function* () {
    const recognizer = yield* Recognizer;
    const feedback = yield* Feedback;
    return yield* recognizer.transcribe(recording.audio).pipe(
      Stream.tap((text) => feedback.report({ _tag: "Heard", text, dictation })),
      Stream.runLast,
      Effect.map(Option.match({ onNone: () => "", onSome: fullText })),
    );
  });

const deliver = (heard: string, press: Press) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    const paste = yield* Paste;
    const pipeline = yield* TextPipeline;
    const { dictation } = press;
    if (press.choices.polish && heard.trim() !== "")
      yield* feedback.report({ _tag: "Polishing", dictation });
    const { text, problems } = yield* pipeline.clean(heard, press.choices);
    yield* Deferred.await(press.before);
    yield* feedback.report({ _tag: "Finished", text, dictation });
    yield* Effect.forEach(problems, (reason) =>
      Effect.andThen(
        Effect.logWarning("pasted without polishing", reason),
        feedback.report({ _tag: "Unpolished", reason, dictation }),
      ),
    );
    if (text !== "") yield* paste.paste(text).pipe(Effect.withSpan(spans.paste));
  });

export const dictate = (press: Press) =>
  Effect.gen(function* () {
    const microphone = yield* Microphone;
    const feedback = yield* Feedback;
    const recording = yield* microphone.open;
    const listening = yield* Effect.forkScoped(listen(recording, press.dictation));
    const ending = yield* Deferred.await(press.released);
    yield* Effect.gen(function* () {
      yield* recording.stop;
      if (ending === "cancel") {
        yield* Fiber.interrupt(listening);
        return yield* feedback.report({ _tag: "Cancelled", dictation: press.dictation });
      }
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
