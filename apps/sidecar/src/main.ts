import { NodeStdio } from "@effect/platform-node-shared";
import { runMain } from "@effect/platform-node-shared/NodeRuntime";
import { inMemoryUserData, keptNowhere, UserDataIn, UnfinishedIn } from "@speechify/user-data";
import { ChatLive, Desktop, ModelsIn, PermissionsLive } from "@speechify/os";
import * as TranscribeCpp from "@speechify/transcribe-cpp";
import { Config, Effect, Layer, References, Runtime } from "effect";
import { serve } from "./serve.ts";

const program = Effect.gen(function* () {
  const dataDir = yield* Config.NonEmptyString("SPEECHIFY_DATA");
  const modelsDir = yield* Config.NonEmptyString("SPEECHIFY_MODELS");
  const data = Layer.mergeAll(UserDataIn(dataDir), UnfinishedIn(dataDir)).pipe(
    Layer.catchCause((cause) =>
      Layer.unwrap(
        Effect.as(
          Effect.logWarning(
            "the data folder could not be used, so settings, words and history are not kept",
            cause,
          ),
          Layer.mergeAll(inMemoryUserData, keptNowhere),
        ),
      ),
    ),
  );
  const machine = Layer.mergeAll(Desktop, ModelsIn(modelsDir), ChatLive);
  yield* serve(machine, TranscribeCpp.layer).pipe(Effect.provide([data, PermissionsLive]));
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
