import { Models, referenceModel } from "@speechify/core";
import { ModelsIn } from "@speechify/os/models";
import { Effect } from "effect";
import { fileURLToPath } from "node:url";

const cache = fileURLToPath(new URL("../../../.build/models", import.meta.url));

const fromCache = Effect.gen(function* () {
  const models = yield* Models;
  return yield* models.ensure(referenceModel, () => Effect.void);
}).pipe(Effect.provide(ModelsIn(cache)));

let found: Promise<string> | undefined;

const choose = () => {
  const chosen = process.env.SPEECHIFY_TEST_MODEL;
  return chosen ? Promise.resolve(chosen) : Effect.runPromise(fromCache);
};

export const modelPath = Effect.tryPromise(() => (found ??= choose()));
