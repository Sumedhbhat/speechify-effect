import { describe, Recognizer, RecognizerError, type Transcript } from "@speechify/core";
import { Effect, Layer, Semaphore, Stream } from "effect";
import { type Session, TranscribeModel } from "transcribe-cpp";

const fail = (operation: string) => (cause: unknown) =>
  new RecognizerError({ message: `${operation}: ${describe(cause)}` });

const attempt = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: fail(operation) });

const loadSession = (modelPath: string) =>
  Effect.gen(function* () {
    const model = yield* Effect.acquireRelease(
      attempt(`loading ${modelPath}`, () => TranscribeModel.load(modelPath)),
      (loaded) => Effect.sync(() => loaded.dispose()),
    );
    if (!model.capabilities.supportsStreaming) {
      return yield* new RecognizerError({
        message: `${modelPath} cannot stream; use a streaming model such as Parakeet Unified`,
      });
    }
    return yield* Effect.acquireRelease(
      Effect.try({ try: () => model.createSession(), catch: fail("starting a session") }),
      (session) => Effect.sync(() => session.dispose()),
    );
  });

const transcribeWith =
  (session: Session, oneAtATime: Semaphore.Semaphore) =>
  <E>(audio: Stream.Stream<Float32Array, E>) =>
    Stream.unwrap(
      Effect.gen(function* () {
        yield* Effect.acquireRelease(oneAtATime.take(1), () => oneAtATime.release(1));
        const stream = yield* Effect.acquireRelease(
          attempt("opening a stream", () => session.stream({ commitPolicy: "stable_prefix" })),
          (opened) => Effect.sync(() => opened.reset()),
        );
        const textNow = (): Transcript => ({
          committed: stream.text.committed,
          tentative: stream.text.tentative,
        });
        const updates = audio.pipe(
          Stream.mapEffect((chunk) => attempt("feeding audio", () => stream.feed(chunk))),
        );
        const final = Stream.fromEffect(attempt("finishing", () => stream.finalize()));
        return Stream.concat(updates, final).pipe(Stream.map(textNow));
      }),
    );

export const layer = (modelPath: string) =>
  Layer.effect(
    Recognizer,
    Effect.gen(function* () {
      const session = yield* loadSession(modelPath);
      const oneAtATime = yield* Semaphore.make(1);
      return { transcribe: transcribeWith(session, oneAtATime) };
    }),
  );
