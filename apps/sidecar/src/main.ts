import { NodeStdio } from "@effect/platform-node-shared";
import { runMain } from "@effect/platform-node-shared/NodeRuntime";
import {
  describe,
  Feedback,
  inMemoryLibrary,
  Library,
  makeRemembering,
  start,
  TextPipeline,
} from "@speechify/core";
import { ChatLive, Desktop, LibraryIn, ModelsIn } from "@speechify/os";
import * as TranscribeCpp from "@speechify/transcribe-cpp";
import { Config, Effect, Layer, References, Runtime, Stream } from "effect";
import { makeBridge } from "./bridge.ts";
import { commands } from "./commands.ts";

const serve = Effect.gen(function* () {
  const bridge = yield* makeBridge;
  const library = yield* Library;
  const modelsDir = yield* Config.NonEmptyString("SPEECHIFY_MODELS");
  yield* bridge.announceLibrary;
  const platform = Layer.mergeAll(
    Desktop,
    ModelsIn(modelsDir),
    TextPipeline.layer.pipe(Layer.provideMerge(ChatLive)),
    Layer.succeed(Feedback, yield* makeRemembering(library, { report: bridge.report })),
  );
  const dictation = start(TranscribeCpp.layer).pipe(
    Effect.provide(platform),
    Effect.catch((error) => bridge.report({ _tag: "Failed", message: describe(error) })),
    Effect.andThen(Effect.never),
  );
  const serveCommands = Stream.runForEach(commands, bridge.handle);
  yield* Effect.raceFirst(serveCommands, dictation);
});

const program = Effect.gen(function* () {
  const dataDir = yield* Config.NonEmptyString("SPEECHIFY_DATA");
  const library = LibraryIn(dataDir).pipe(
    Layer.catchCause((cause) =>
      Layer.unwrap(
        Effect.as(
          Effect.logWarning(
            "the data folder could not be used, so settings, words and history are not kept",
            cause,
          ),
          inMemoryLibrary,
        ),
      ),
    ),
  );
  yield* serve.pipe(Effect.provide(library));
}).pipe(Effect.scoped);

const exitEvenWithNativeHandlesOpen: Runtime.Teardown = (exit, onExit) =>
  Runtime.defaultTeardown(exit, (code) => {
    onExit(code);
    process.exit(code);
  });

runMain(
  program.pipe(
    Effect.tapCause(Effect.logError),
    Effect.provide(NodeStdio.layer),
    Effect.provideService(References.LogToStderr, true),
  ),
  { disableErrorReporting: true, teardown: exitEvenWithNativeHandlesOpen },
);
