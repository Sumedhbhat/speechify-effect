import { describe, type Transcript } from "@speechify/protocol";
import { Recognizer, RecognizerError } from "@speechify/dictation/recognizer";
import { Effect, Layer, Semaphore } from "effect";
import { type ModelOptions, type Session, type Stream, TranscribeModel } from "transcribe-cpp";

const fail = (operation: string) => (cause: unknown) =>
  new RecognizerError({ message: `${operation}: ${describe(cause)}` });

const attempt = <A>(operation: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: fail(operation) });

const loadOn = (modelPath: string, options?: ModelOptions) =>
  Effect.acquireRelease(
    attempt(`loading ${modelPath}`, () => TranscribeModel.load(modelPath, options)),
    (loaded) => Effect.sync(() => loaded.dispose()),
  );

const deviceOf = (model: TranscribeModel) => {
  try {
    return model.device.description;
  } catch {
    return "unknown";
  }
};

const loadModel = (modelPath: string) =>
  loadOn(modelPath).pipe(
    Effect.catch((error) =>
      Effect.andThen(
        Effect.logWarning(
          "the speech model could not be loaded on the best device; trying the processor",
          error.message,
        ),
        loadOn(modelPath, { backend: "cpu" }).pipe(Effect.catch(() => Effect.fail(error))),
      ),
    ),
    Effect.tap((model) =>
      Effect.logInfo("the speech model is loaded", {
        backend: model.backend,
        device: deviceOf(model),
      }),
    ),
  );

const loadSession = (modelPath: string) =>
  Effect.gen(function* () {
    const model = yield* loadModel(modelPath);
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

const transcribeWith = (session: Session) => (audio: Float32Array, words: ReadonlyArray<string>) =>
  Effect.map(
    attempt("transcribing", () => session.run(audio, { vocabulary: words })),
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
        reserve: Effect.as(oneAtATime.takeScoped(1), reserved),
      };
    }),
  );
