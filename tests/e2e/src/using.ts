import type { App } from "@speechify/harness";

export const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .filter((word) => word !== "");

export const using = async <A>(app: App, use: (app: App) => Promise<A>) => {
  try {
    await app.waitFor("Ready");
    return await use(app);
  } finally {
    await app.close();
  }
};
