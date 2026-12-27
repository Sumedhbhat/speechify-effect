import { Deferred, Effect, Fiber } from "effect";
import { allowedSince } from "./access.ts";
import { keep } from "./keeper.ts";
import { voiceMeter } from "./level.ts";
import { Feedback, Microphone, Paste } from "./platform.ts";
import { Recognizer } from "./recognizer.ts";
import { keepInHistory } from "./recovery.ts";
import { type TextChoices, TextPipeline } from "./text/pipeline.ts";
import { dictationAttribute, spans } from "./timing.ts";
import { type Heard, transcribe } from "./transcription.ts";
import { type Kept, Unfinished } from "./unfinished.ts";

export type Ending = "finish" | "cancel" | "keep";

export interface Press {
  readonly dictation: number;
  readonly losses: number;
  readonly released: Deferred.Deferred<Ending>;
  readonly before: Deferred.Deferred<void>;
  readonly turn: Deferred.Deferred<void>;
  readonly choices: TextChoices;
  readonly endedEarly: Effect.Effect<void>;
}

const listen = (heard: Heard, dictation: number) =>
  Effect.gen(function* () {
    const recognizer = yield* Recognizer;
    const feedback = yield* Feedback;
    const reserved = yield* recognizer.reserve;
    return yield* transcribe(reserved, heard, (text) =>
      feedback.report({ _tag: "Heard", text, dictation }),
    );
  }).pipe(Effect.scoped);

const deliver = (heard: string, press: Press, written: Deferred.Deferred<string>, ending: Ending) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    const paste = yield* Paste;
    const pipeline = yield* TextPipeline;
    const { dictation } = press;
    const stillAllowed = yield* allowedSince(press.losses);
    if (press.choices.polish && heard.trim() !== "")
      yield* feedback.report({ _tag: "Polishing", dictation });
    const { text, problems } = yield* pipeline.clean(heard, press.choices);
    yield* Deferred.await(press.before);
    yield* feedback.report({ _tag: "Finished", text, dictation });
    yield* Deferred.succeed(written, text);
    if (ending === "keep" || !(yield* stillAllowed)) return;
    yield* Effect.forEach(problems, (reason) =>
      Effect.andThen(
        Effect.logWarning("pasted without polishing", reason),
        feedback.report({ _tag: "Unpolished", reason, dictation }),
      ),
    );
    if (text !== "") yield* paste.paste(text, stillAllowed).pipe(Effect.withSpan(spans.paste));
  });

const rememberOnceWritten = (written: Deferred.Deferred<string>, kept: Kept | undefined) =>
  Effect.flatMap(Deferred.isDone(written), (done) =>
    done
      ? Effect.flatMap(Deferred.await(written), (text) => keepInHistory(text, kept))
      : Effect.void,
  );

const keptWhileSpeaking = Effect.gen(function* () {
  const unfinished = yield* Unfinished;
  return yield* unfinished.begin.pipe(
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning("the recording is not kept while you speak", error.message),
        undefined,
      ),
    ),
  );
});

export const dictate = (press: Press) =>
  Effect.gen(function* () {
    const microphone = yield* Microphone;
    const feedback = yield* Feedback;
    const recording = yield* microphone.open;
    const kept = yield* keptWhileSpeaking;
    const level = voiceMeter();
    const keeper = yield* keep(recording, kept, (audio) =>
      feedback.report({ _tag: "Level", level: level(audio), dictation: press.dictation }),
    );
    const listening = yield* Effect.forkScoped(listen(keeper.heard, press.dictation));
    const written = yield* Deferred.make<string>();
    const ending = yield* Effect.raceFirst(
      Deferred.await(press.released),
      Effect.as(Effect.andThen(Deferred.await(keeper.capped), press.endedEarly), "finish" as const),
    );
    yield* Effect.gen(function* () {
      if (ending === "cancel") {
        yield* Fiber.interrupt(keeper.fiber);
        yield* Fiber.interrupt(listening);
        yield* kept?.forget ?? Effect.void;
        return yield* feedback.report({ _tag: "Cancelled", dictation: press.dictation });
      }
      yield* recording.stop;
      const heard = yield* Fiber.join(listening).pipe(Effect.withSpan(spans.finish));
      yield* deliver(heard, press, written, ending);
    }).pipe(Effect.withSpan(spans.released), Effect.ensuring(rememberOnceWritten(written, kept)));
  }).pipe(
    Effect.scoped,
    Effect.withSpan(spans.dictation, { attributes: { [dictationAttribute]: press.dictation } }),
    Effect.ensuring(
      Effect.andThen(Deferred.await(press.before), Deferred.succeed(press.turn, undefined)),
    ),
  );
