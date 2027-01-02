import { Access, type Keys, watchPermissions } from "@speechify/shortcuts";
import type { Chat } from "@speechify/dictation/chat";
import type { Models } from "@speechify/dictation/models";
import type { Recognizer } from "@speechify/dictation/recognizer";
import { failure, Feedback, type Timing } from "@speechify/protocol";
import type { Microphone, Paste } from "@speechify/os/services";
import { start } from "./session/start.ts";
import { timingTracer } from "./session/timing.ts";
import { Effect, Layer, Queue, Stream } from "effect";
import { makeBridge } from "./bridge.ts";
import { commands } from "./commands.ts";

export type Machine = Keys | Microphone | Paste | Models | Chat;

const reportTimings = (report: (timing: Timing, dictation: number) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const timings = yield* Queue.unbounded<{
      readonly timing: Timing;
      readonly dictation: number;
    }>();
    yield* Stream.fromQueue(timings).pipe(
      Stream.runForEach(({ timing, dictation }) => report(timing, dictation)),
      Effect.forkScoped,
    );
    return timingTracer((timing, dictation) => Queue.offerUnsafe(timings, { timing, dictation }));
  });

export const serve = <E1, E2>(
  machine: Layer.Layer<Machine, E1>,
  recognizerFor: (modelPath: string) => Layer.Layer<Recognizer, E2>,
) =>
  Effect.gen(function* () {
    const bridge = yield* makeBridge;
    yield* bridge.announceData;
    const feedback = Layer.succeed(Feedback, { report: bridge.report });
    const access = Layer.succeed(Access, yield* watchPermissions.pipe(Effect.provide(feedback)));
    const platform = Layer.mergeAll(feedback, access).pipe(Layer.provideMerge(machine));
    const tracer = yield* reportTimings((timing, dictation) =>
      Effect.andThen(
        Effect.logInfo("dictation timed", timing),
        bridge.report({ _tag: "Timed", timing, dictation }),
      ),
    );
    const dictation = start(recognizerFor).pipe(
      Effect.withTracer(tracer),
      Effect.provide(platform),
      Effect.catch((error) => bridge.report(failure(error))),
      Effect.andThen(Effect.never),
    );
    const serveCommands = Stream.runForEach(commands, bridge.handle);
    yield* Effect.raceFirst(serveCommands, dictation);
  });
