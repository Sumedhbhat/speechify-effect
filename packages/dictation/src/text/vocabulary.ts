import type { Term } from "@speechify/protocol";
import { lineBreak, splitToken, type Token, wordPattern, wordsOf } from "@speechify/words";

const possessives = ["'s", "’s"];
const opening = /^[\p{Ps}\p{Pi}"'¿¡]*$/u;
const closing = /^[\p{Pe}\p{Pf}"'.,;:!?…]*$/u;

interface Phrase {
  readonly parts: ReadonlyArray<Token>;
  readonly written: string;
  readonly heard: boolean;
}

interface Spoken extends Token {
  readonly spelled: string;
  readonly start: number;
  readonly end: number;
  readonly brokenBefore: boolean;
}

interface Replacement {
  readonly length: number;
  readonly specificity: number;
  readonly text: string;
}

const comparable = (token: Token): Token => ({
  ...token,
  core: token.core.normalize("NFC").toLowerCase(),
});

const keyOfParts = (parts: ReadonlyArray<Token>) =>
  parts.map((part) => `${part.leading}\u0000${part.core}\u0000${part.trailing}`).join("\u0001");

const specificityOf = (parts: ReadonlyArray<Token>) =>
  parts.reduce((total, part) => total + part.leading.length + part.trailing.length, 0);

const spelledUnusually = (written: string) => {
  const [first = "", ...rest] = written.normalize("NFC").trim();
  const mixedCase =
    rest.some((character) => /\p{Lu}/u.test(character)) && /\p{Ll}/u.test(first + rest.join(""));
  return wordsOf(written).length > 1 || mixedCase || /\P{L}/u.test(first + rest.join(""));
};

const formsOf = (term: Term) => [
  ...(spelledUnusually(term.written) ? [{ form: term.written, heard: false }] : []),
  ...term.heard.map((form) => ({ form, heard: true })),
];

const phrasesByFirstWord = (terms: ReadonlyArray<Term>) => {
  const phrases = new Map<string, Phrase>();
  for (const term of terms.toReversed()) {
    const written = wordsOf(term.written).join(" ");
    if (written === "") continue;
    for (const { form, heard } of formsOf(term)) {
      const parts = wordsOf(form).map((word) => comparable(splitToken(word)));
      const key = keyOfParts(parts);
      if (parts.length > 0 && !phrases.has(key)) phrases.set(key, { parts, written, heard });
    }
  }
  const byFirstWord = new Map<string, Array<Phrase>>();
  for (const phrase of phrases.values()) {
    const key = phrase.parts[0]?.core ?? "";
    byFirstWord.set(key, [...(byFirstWord.get(key) ?? []), phrase]);
  }
  return byFirstWord;
};

const spokenWords = (text: string): ReadonlyArray<Spoken> => {
  let previousEnd = 0;
  return [...text.matchAll(wordPattern)].map((match) => {
    const start = match.index;
    const end = start + match[0].length;
    const brokenBefore = lineBreak.test(text.slice(previousEnd, start));
    previousEnd = end;
    const token = splitToken(match[0]);
    return { ...comparable(token), spelled: token.core, start, end, brokenBefore };
  });
};

const possessiveOf = (word: Spoken, part: Token) => {
  const suffix = possessives.find((each) => word.core === part.core + each);
  return suffix === undefined ? undefined : word.spelled.slice(-suffix.length);
};

const surroundedBySentence = (
  outside: string,
  inside: string,
  pattern: RegExp,
  before: boolean,
) => {
  const fits = before ? outside.endsWith(inside) : outside.startsWith(inside);
  const rest = before
    ? outside.slice(0, outside.length - inside.length)
    : outside.slice(inside.length);
  return fits && pattern.test(rest);
};

const fits = (word: Spoken, part: Token, first: boolean, last: boolean, heard: boolean) => {
  const possessive =
    word.core === part.core ? "" : last && heard ? possessiveOf(word, part) : undefined;
  const leadingFits = first
    ? surroundedBySentence(word.leading, part.leading, opening, true)
    : word.leading === part.leading;
  const trailingFits = last
    ? surroundedBySentence(word.trailing, part.trailing, closing, false)
    : word.trailing === part.trailing;
  return leadingFits && trailingFits ? possessive : undefined;
};

const replacing = (phrase: Phrase, said: ReadonlyArray<Spoken>, at: number): string | undefined => {
  const last = phrase.parts.length - 1;
  let possessive = "";
  for (const [index, part] of phrase.parts.entries()) {
    const word = said[at + index];
    if (word === undefined || (index > 0 && word.brokenBefore)) return undefined;
    const fit = fits(word, part, index === 0, index === last, phrase.heard);
    if (fit === undefined) return undefined;
    possessive = fit;
  }
  const [first, final] = [said[at], said[at + last]];
  const [firstPart, lastPart] = [phrase.parts[0], phrase.parts[last]];
  if (!first || !final || !firstPart || !lastPart) return undefined;
  const lead = first.leading.slice(0, first.leading.length - firstPart.leading.length);
  const after = final.trailing.slice(lastPart.trailing.length);
  const doubled = possessive === "" && phrase.written.endsWith(".") && after.startsWith(".");
  return `${lead}${phrase.written}${possessive}${doubled ? after.slice(1) : after}`;
};

const better = (candidate: Replacement, best: Replacement | undefined) =>
  best === undefined ||
  candidate.length > best.length ||
  (candidate.length === best.length && candidate.specificity > best.specificity);

const compiled = new WeakMap<ReadonlyArray<Term>, (text: string) => string>();

export const respell = (terms: ReadonlyArray<Term>) => {
  const known = compiled.get(terms);
  if (known) return known;
  const respeller = compile(terms);
  compiled.set(terms, respeller);
  return respeller;
};

const compile = (terms: ReadonlyArray<Term>) => {
  const byFirstWord = phrasesByFirstWord(terms);

  const replacementAt = (said: ReadonlyArray<Spoken>, at: number): Replacement | undefined => {
    const core = said[at]?.core ?? "";
    const bases = possessives
      .filter((suffix) => core.endsWith(suffix))
      .map((suffix) => core.slice(0, -suffix.length));
    let best: Replacement | undefined;
    for (const phrase of [core, ...bases].flatMap((key) => byFirstWord.get(key) ?? [])) {
      const text = replacing(phrase, said, at);
      const candidate = {
        length: phrase.parts.length,
        specificity: specificityOf(phrase.parts),
        text: text ?? "",
      };
      if (text !== undefined && better(candidate, best)) best = candidate;
    }
    return best;
  };

  return (text: string) => {
    const said = spokenWords(text);
    let written = "";
    let copied = 0;
    let at = 0;
    while (at < said.length) {
      const found = replacementAt(said, at);
      const start = said[at]?.start ?? copied;
      const end = said[at + (found?.length ?? 1) - 1]?.end ?? copied;
      if (found !== undefined) {
        written += text.slice(copied, start) + found.text;
        copied = end;
      }
      at += found?.length ?? 1;
    }
    return written + text.slice(copied);
  };
};
