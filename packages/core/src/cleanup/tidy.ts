import { capitaliseIfPlain, isStandalonePunctuation, mapLines } from "./words.ts";

const isDangling = (token: string) => isStandalonePunctuation(token) && !/[.?!]/.test(token);

const tidyLine = (tokens: ReadonlyArray<string>) => {
  const start = tokens.findIndex((token) => !isDangling(token));
  const [first, ...rest] = start === -1 ? [] : tokens.slice(start);
  return first === undefined ? [] : [capitaliseIfPlain(first), ...rest];
};

export const tidy = (text: string) => mapLines(text, tidyLine).trim();
