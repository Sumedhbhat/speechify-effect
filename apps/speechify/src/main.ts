import { runMain } from "@effect/platform-node-shared/NodeRuntime";
import { run } from "@speechify/core";
import { Desktop } from "@speechify/os";
import * as TranscribeCpp from "@speechify/transcribe-cpp";
import { Config, Effect, Layer } from "effect";

const modelPath = Effect.suspend(() => {
  const fromArgument = process.argv[2];
  return fromArgument ? Effect.succeed(fromArgument) : Config.NonEmptyString("SPEECHIFY_MODEL");
});

const program = Effect.gen(function* () {
  const model = yield* modelPath;
  yield* run.pipe(Effect.provide(Layer.mergeAll(TranscribeCpp.layer(model), Desktop)));
});

runMain(program);
