import {
  endsWithPunctuationOnly,
  isPlainWord,
  type Kept,
  mapLines,
  opensWithQuoteOrNothing,
  splitToken,
} from "@speechify/words";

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

const stutters = (kept: Kept) => (previous: string, token: string) => {
  const first = splitToken(previous);
  const second = splitToken(token);
  const repeated = first.core.toLowerCase();
  return (
    first.trailing === "" &&
    opensWithQuoteOrNothing(first) &&
    second.leading === "" &&
    endsWithPunctuationOnly(second) &&
    isPlainWord(first) &&
    repeated === second.core.toLowerCase() &&
    !meantTwice.has(repeated) &&
    !kept.has(`${first.core} ${second.core}`)
  );
};

const merged = (previous: string, token: string) => {
  const first = splitToken(previous);
  return first.leading + first.core + splitToken(token).trailing;
};

const collapseLine = (kept: Kept) => (tokens: ReadonlyArray<string>) => {
  const repeats = stutters(kept);
  const collapsed: Array<string> = [];
  for (const token of tokens) {
    const previous = collapsed.at(-1);
    if (previous !== undefined && repeats(previous, token))
      collapsed[collapsed.length - 1] = merged(previous, token);
    else collapsed.push(token);
  }
  return collapsed;
};

export const collapseRepeats = (text: string, kept: Kept) => mapLines(text, collapseLine(kept));
