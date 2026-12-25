import { Clock, Context, Effect, Layer, Queue } from "effect";
import { entryFor, Library, millisOf, recordingName } from "./library.ts";
import { Feedback } from "./platform.ts";

export interface Dictated {
  readonly text: string;
  readonly raw: string;
  readonly model: string;
  readonly samples: number;
  readonly audio: Float32Array | undefined;
}

const save = (library: Library["Service"], feedback: Feedback["Service"], dictated: Dictated) =>
  Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    const { text, raw, model, samples, audio } = dictated;
    const sound = audio !== undefined && audio.length > 0 ? audio : undefined;
    const name = recordingName(at);
    yield* library.record({
      ...entryFor(text, at),
      raw,
      model,
      ms: millisOf(samples),
      ...(sound === undefined ? {} : { audio: name }),
    });
    yield* feedback.report({ _tag: "HistorySaved" });
    if (sound !== undefined) yield* library.keepRecording(name, sound);
  }).pipe(
    Effect.catch((error) =>
      feedback.report({
        _tag: "Failed",
        message: `could not save the dictation: ${error.message}`,
      }),
    ),
  );

export class Keeper extends Context.Service<
  Keeper,
  {
    readonly keep: (dictated: Dictated) => Effect.Effect<void>;
  }
>()("@speechify/core/Keeper") {
  static layer = Layer.effect(
    Keeper,
    Effect.gen(function* () {
      const library = yield* Library;
      const feedback = yield* Feedback;
      const waiting = yield* Queue.unbounded<Dictated>();
      yield* Queue.take(waiting).pipe(
        Effect.flatMap((dictated) => save(library, feedback, dictated)),
        Effect.forever,
        Effect.forkScoped,
      );
      return { keep: (dictated: Dictated) => Queue.offer(waiting, dictated).pipe(Effect.asVoid) };
    }),
  );
}
