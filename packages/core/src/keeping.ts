import { Clock, Context, Effect, Layer, Queue } from "effect";
import { entryFor, Library, millisOf, recordingName } from "./library.ts";
import { Feedback } from "./platform.ts";

const drainDeadline = "2 seconds";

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
    if (sound !== undefined)
      yield* library
        .keepRecording(name, sound)
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning(`could not keep the recording ${name}: ${error.message}`),
          ),
        );
  }).pipe(
    Effect.catch((error) =>
      feedback.report({
        _tag: "Failed",
        message: `could not save the dictation: ${error.message}`,
      }),
    ),
    Effect.uninterruptible,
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
      const saveEach = (all: ReadonlyArray<Dictated>) =>
        Effect.forEach(all, (dictated) => save(library, feedback, dictated), { discard: true });
      yield* Effect.addFinalizer(() =>
        Queue.clear(waiting).pipe(
          Effect.flatMap(saveEach),
          Effect.timeout(drainDeadline),
          Effect.ignore,
        ),
      );
      yield* Queue.take(waiting).pipe(
        Effect.flatMap((dictated) => save(library, feedback, dictated)),
        Effect.forever,
        Effect.forkScoped,
      );
      return { keep: (dictated: Dictated) => Queue.offer(waiting, dictated).pipe(Effect.asVoid) };
    }),
  );
}
