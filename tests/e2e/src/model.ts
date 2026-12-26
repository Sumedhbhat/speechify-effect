import { Models, referenceModel } from "@speechify/core";
import { ModelsIn } from "@speechify/os/models";
import { Effect } from "effect";
import { fileURLToPath } from "node:url";

const cache = fileURLToPath(new URL("../../../.build/models", import.meta.url));

const fromCache = Effect.gen(function* () {
  const models = yield* Models;
  return yield* models.ensure(referenceModel, () => Effect.void);
}).pipe(Effect.provide(ModelsIn(cache)));

export const modelPath = Effect.suspend(() => {
  const chosen = process.env.SPEECHIFY_TEST_MODEL;
  return chosen ? Effect.succeed(chosen) : fromCache;
});
