import { Clock, Effect, Queue } from "effect";
import type { Event } from "./events.ts";
import { entryFor, type Library } from "./library.ts";
import type { Feedback } from "./platform.ts";

const save = (library: Library["Service"], inner: Feedback["Service"], text: string) =>
  Effect.gen(function* () {
    const entry = entryFor(text, yield* Clock.currentTimeMillis);
    yield* library.record(entry);
    yield* inner.report({ _tag: "HistorySaved" });
  }).pipe(
    Effect.catch((error) =>
      inner.report({ _tag: "Failed", message: `could not save the dictation: ${error.message}` }),
    ),
  );

export const makeRemembering = (library: Library["Service"], inner: Feedback["Service"]) =>
  Effect.gen(function* () {
    const finished = yield* Queue.unbounded<string>();
    yield* Queue.take(finished).pipe(
      Effect.flatMap((text) => save(library, inner, text)),
      Effect.forever,
      Effect.forkScoped,
    );
    const feedback: Feedback["Service"] = {
      report: (event: Event) =>
        Effect.gen(function* () {
          yield* inner.report(event);
          if (event._tag === "Finished" && event.text !== "")
            yield* Queue.offer(finished, event.text);
        }),
    };
    return feedback;
  });
