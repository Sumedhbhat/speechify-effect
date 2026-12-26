import { Deferred, Effect, Fiber, Option, type Semaphore, Stream } from "effect";
import { TextPipeline } from "./cleanup/pipeline.ts";
import { Feedback, Microphone, Paste, type Recording } from "./platform.ts";
import { Recognizer } from "./recognizer.ts";
import { fullText } from "./transcript.ts";

const shortestPressMillis = 300;

export interface Press {
  readonly pressedAt: number;
  readonly released: Deferred.Deferred<number>;
  readonly pasting: Semaphore.Semaphore;
  readonly cleanup: boolean;
}

const listen = (recording: Recording) =>
  Effect.gen(function* () {
    const recognizer = yield* Recognizer;
    const feedback = yield* Feedback;
    return yield* recognizer.transcribe(recording.audio).pipe(
      Stream.tap((text) => feedback.report({ _tag: "Heard", text })),
      Stream.runLast,
      Effect.map(Option.match({ onNone: () => "", onSome: fullText })),
    );
  });

const deliver = (heard: string, press: Press) =>
  Effect.gen(function* () {
    const feedback = yield* Feedback;
    const paste = yield* Paste;
    const pipeline = yield* TextPipeline;
    const text = press.cleanup ? yield* pipeline.clean(heard) : heard;
    yield* feedback.report({ _tag: "Finished", text });
    if (text !== "") yield* press.pasting.withPermits(1)(paste.paste(text));
  });

export const dictate = (press: Press) =>
  Effect.gen(function* () {
    const microphone = yield* Microphone;
    const feedback = yield* Feedback;
    const recording = yield* microphone.open;
    const listening = yield* Effect.forkScoped(listen(recording));
    const releasedAt = yield* Deferred.await(press.released);
    yield* recording.stop;
    if (releasedAt - press.pressedAt < shortestPressMillis) {
      yield* Fiber.interrupt(listening);
      return yield* feedback.report({ _tag: "Cancelled" });
    }
    yield* deliver(yield* Fiber.join(listening), press);
  }).pipe(Effect.scoped);
