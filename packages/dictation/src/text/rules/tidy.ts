import { capitaliseIfPlain, isStandalonePunctuation, type Kept, mapLines } from "@speechify/words";

const isDangling = (token: string) => isStandalonePunctuation(token) && !/[.?!]/.test(token);

const tidyLine = (kept: Kept) => (tokens: ReadonlyArray<string>) => {
  const start = tokens.findIndex((token) => !isDangling(token));
  const [first, ...rest] = start === -1 ? [] : tokens.slice(start);
  return first === undefined ? [] : [capitaliseIfPlain(first, kept), ...rest];
};

export const tidy = (text: string, kept: Kept) => mapLines(text, tidyLine(kept)).trim();
