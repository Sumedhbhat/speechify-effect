import { Deferred, Effect, Fiber } from "effect";
import { allowedSince } from "@speechify/shortcuts";
import { Microphone, Paste } from "@speechify/os/services";
import { Feedback } from "@speechify/protocol";
import { DictationEngine, type TextChoices, type Cleaned } from "@speechify/dictation";
import { type Kept, Unfinished } from "@speechify/user-data";
import { keep } from "./keeper.ts";
import { showLevels } from "./meter.ts";
import { keepInHistory } from "./recovery.ts";
import { dictationAttribute, spans } from "./timing.ts";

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

const deliver = (
  { text, problems }: Cleaned,
  press: Press,
  written: Deferred.Deferred<string>,
  ending: Ending,
) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    const paste = yield* Paste;
    const { dictation } = press;
    const stillAllowed = yield* allowedSince(press.losses);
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
    const keeper = yield* keep(recording, kept, yield* showLevels(press.dictation));
    const engine = yield* DictationEngine;
    const { dictation } = press;
    const listening = yield* engine.live(keeper.heard, press.choices, {
      heard: (text) => feedback.report({ _tag: "Heard", text, dictation }),
      polishing: feedback.report({ _tag: "Polishing", dictation }),
    });
    const written = yield* Deferred.make<string>();
    const ending = yield* Effect.raceFirst(
      Deferred.await(press.released),
      Effect.as(Effect.andThen(keeper.endedItself, press.endedEarly), "finish" as const),
    );
    yield* Effect.gen(function* () {
      if (ending === "cancel") {
        yield* Fiber.interrupt(keeper.fiber);
        yield* listening.cancel;
        yield* kept?.forget ?? Effect.void;
        return yield* feedback.report({ _tag: "Cancelled", dictation: press.dictation });
      }
      yield* recording.stop;
      const result = yield* listening.finish;
      yield* deliver(result, press, written, ending);
    }).pipe(Effect.withSpan(spans.released), Effect.ensuring(rememberOnceWritten(written, kept)));
  }).pipe(
    Effect.scoped,
    Effect.withSpan(spans.dictation, { attributes: { [dictationAttribute]: press.dictation } }),
    Effect.ensuring(
      Effect.andThen(Deferred.await(press.before), Deferred.succeed(press.turn, undefined)),
    ),
  );
