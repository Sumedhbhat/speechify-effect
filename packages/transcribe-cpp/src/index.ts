import { describe, Recognizer, RecognizerError, type Transcript } from "@speechify/core";
import { Effect, Layer, Semaphore } from "effect";
import { type Session, type Stream, TranscribeModel } from "transcribe-cpp";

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
    return yield* Effect.acquireRelease(
      Effect.try({ try: () => model.createSession(), catch: fail("starting a session") }),
      (session) => Effect.sync(() => session.dispose()),
    );
  });

const textOf = (stream: Stream): Transcript => ({
  committed: stream.text.committed,
  tentative: stream.text.tentative,
});

const streamWith = (session: Session) =>
  Effect.map(
    Effect.acquireRelease(
      attempt("opening a stream", () => session.stream({ commitPolicy: "stable_prefix" })),
      (opened) => Effect.sync(() => opened.reset()),
    ),
    (stream) => ({
      feed: (audio: Float32Array) =>
        Effect.map(
          attempt("feeding audio", () => stream.feed(audio)),
          () => textOf(stream),
        ),
      finish: Effect.map(
        attempt("finishing", () => stream.finalize()),
        () => textOf(stream),
      ),
    }),
  );

const transcribeWith = (session: Session) => (audio: Float32Array) =>
  Effect.map(
    attempt("transcribing", () => session.run(audio)),
    (result) => result.text.trim(),
  );

export const layer = (modelPath: string) =>
  Layer.effect(
    Recognizer,
    Effect.gen(function* () {
      const session = yield* loadSession(modelPath);
      const oneAtATime = yield* Semaphore.make(1);
      const reserved = { stream: streamWith(session), transcribe: transcribeWith(session) };
      return {
        reserve: Effect.as(
          Effect.acquireRelease(oneAtATime.take(1), () => oneAtATime.release(1)),
          reserved,
        ),
      };
    }),
  );
