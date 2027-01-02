import {
  capitaliseIfPlain,
  endsSentence,
  endsWeakly,
  endsWithPunctuationOnly,
  type Kept,
  mapLines,
  splitToken,
  type Token,
} from "@speechify/words";

export const fillers: ReadonlySet<string> = new Set([
  "um",
  "umm",
  "uh",
  "uhh",
  "uhm",
  "erm",
  "hmm",
]);

const isFiller = (word: Token, kept: Kept) =>
  word.leading === "" &&
  endsWithPunctuationOnly(word) &&
  !kept.has(word.core) &&
  fillers.has(word.core.toLowerCase());

const withSentenceEnd = (previous: string, ending: string) => {
  const before = splitToken(previous);
  if (!endsSentence(ending) || !endsWeakly(before)) return previous;
  return previous.slice(0, previous.length - before.trailing.length) + ending;
};

const opensSentence = (previous: string | undefined, filler: Token) =>
  (previous === undefined || endsSentence(splitToken(previous).trailing)) &&
  /^\p{Lu}/u.test(filler.core);

const removeFromLine = (kept: Kept) => (tokens: ReadonlyArray<string>) => {
  const remaining: Array<string> = [];
  let capitalOwed = false;
  for (const token of tokens) {
    const word = splitToken(token);
    const previous = remaining.at(-1);
    if (!isFiller(word, kept)) {
      remaining.push(capitalOwed ? capitaliseIfPlain(token, kept) : token);
      capitalOwed = false;
      continue;
    }
    capitalOwed ||= opensSentence(previous, word);
    if (previous !== undefined)
      remaining[remaining.length - 1] = withSentenceEnd(previous, word.trailing);
  }
  return remaining;
};

export const removeFillers = (text: string, kept: Kept) => mapLines(text, removeFromLine(kept));
