import { Updater } from "@speechify/updates";
import { Effect, Layer } from "effect";

export const fakeUpdater = (
  responses: ReadonlyArray<unknown>,
  latest: unknown = [],
  installError?: string,
) => {
  const pages: Array<number | null> = [];
  const downloads: string[] = [];
  const installs: string[] = [];
  const layer = Layer.succeed(Updater, {
    page: async (page) => {
      pages.push(page);
      const response = page === null ? latest : responses[page - 1];
      if (response instanceof Error) throw response;
      return JSON.stringify(response ?? []);
    },
    download: async (version) => {
      downloads.push(version);
    },
    install: async (version) => {
      if (installError) throw new Error(installError);
      installs.push(version);
    },
  });
  return { pages, downloads, installs, service: Effect.runSync(Effect.provide(Updater, layer)) };
};
