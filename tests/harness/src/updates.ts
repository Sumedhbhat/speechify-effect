import { Updater } from "@speechify/core";
import { Effect, Layer } from "effect";

export const fakeUpdater = (responses: ReadonlyArray<unknown>, latest: unknown = []) => {
  const pages: Array<number | null> = [];
  const installs: string[] = [];
  const layer = Layer.succeed(Updater, {
    page: async (page) => {
      pages.push(page);
      const response = page === null ? latest : responses[page - 1];
      if (response instanceof Error) throw response;
      return JSON.stringify(response ?? []);
    },
    install: async (version) => {
      installs.push(version);
    },
  });
  return { pages, installs, service: Effect.runSync(Effect.provide(Updater, layer)) };
};
