import {
  endsWithPunctuationOnly,
  isPlainWord,
  mapLines,
  opensWithQuoteOrNothing,
  splitWord,
} from "./words.ts";

const meantTwice = new Set([
  "had",
  "that",
  "very",
  "really",
  "no",
  "bye",
  "ha",
  "so",
  "many",
  "is",
]);

const stutters = (previous: string, token: string) => {
  const first = splitWord(previous);
  const second = splitWord(token);
  const repeated = first.core.toLowerCase();
  return (
    first.trailing === "" &&
    opensWithQuoteOrNothing(first) &&
    second.leading === "" &&
    endsWithPunctuationOnly(second) &&
    isPlainWord(first) &&
    repeated === second.core.toLowerCase() &&
    !meantTwice.has(repeated)
  );
};

const merged = (previous: string, token: string) => {
  const first = splitWord(previous);
  return first.leading + first.core + splitWord(token).trailing;
};

const collapseLine = (tokens: ReadonlyArray<string>) => {
  const kept: Array<string> = [];
  for (const token of tokens) {
    const previous = kept.at(-1);
    if (previous !== undefined && stutters(previous, token))
      kept[kept.length - 1] = merged(previous, token);
    else kept.push(token);
  }
  return kept;
};

export const collapseRepeats = (text: string) => mapLines(text, collapseLine);
