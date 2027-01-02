export interface Token {
  readonly leading: string;
  readonly core: string;
  readonly trailing: string;
}

const isLetterOrNumber = (character: string) => /[\p{L}\p{N}]/u.test(character);

const belongsToWord = (character: string) => /[\p{L}\p{N}\p{M}]/u.test(character);

const openingQuotes = new Set(["", '"', "'", "“", "‘", "(", "[", "«"]);

export const splitToken = (token: string): Token => {
  const characters = [...token];
  const first = characters.findIndex(isLetterOrNumber);
  if (first === -1) return { leading: token, core: "", trailing: "" };
  const last = characters.findLastIndex(belongsToWord);
  return {
    leading: characters.slice(0, first).join(""),
    core: characters.slice(first, last + 1).join(""),
    trailing: characters.slice(last + 1).join(""),
  };
};

export const opensWithQuoteOrNothing = ({ leading }: Token) => openingQuotes.has(leading);

export const isPlainWord = ({ core }: Token) => core !== "" && /^[\p{L}'’]+$/u.test(core);

export const endsWeakly = ({ trailing }: Token) => /^[,;:]*$/.test(trailing);

export const endsWithPunctuationOnly = ({ trailing }: Token) => /^[,;:.!?]*$/.test(trailing);

export const endsSentence = (punctuation: string) => /[.!?]/.test(punctuation);

export const isStandalonePunctuation = (token: string) => /^[,.?!;:]+$/.test(token);

export const wordPattern = /[^\p{White_Space}]+/gu;

export const wordsOf = (text: string): ReadonlyArray<string> => text.match(wordPattern) ?? [];

export const normalizeTerm = (text: string) => wordsOf(text.normalize("NFC")).join(" ");

export type Kept = ReadonlySet<string>;

export const nothingKept: Kept = new Set();

export const capitaliseIfPlain = (token: string, kept: Kept) => {
  const word = splitToken(token);
  const plain =
    word.leading === "" &&
    isPlainWord(word) &&
    endsWithPunctuationOnly(word) &&
    word.core === word.core.toLowerCase() &&
    !kept.has(word.core);
  if (!plain) return token;
  const [first = "", ...rest] = token;
  return first.toUpperCase() + rest.join("");
};

const tokensOf = (line: string) => {
  const tokens: Array<string> = [];
  for (const token of wordsOf(line)) {
    const previous = tokens.at(-1);
    if (previous !== undefined && isStandalonePunctuation(token))
      tokens[tokens.length - 1] = previous + token;
    else tokens.push(token);
  }
  return tokens;
};

export const lineBreak = new RegExp("[\\n\\r\\v\\f\\u0085\\u2028\\u2029]");

const lineBreaks = new RegExp("\\r\\n|[\\n\\r\\v\\f\\u0085\\u2028\\u2029]");

export const mapLines = (text: string, line: (tokens: ReadonlyArray<string>) => Array<string>) =>
  text
    .split(lineBreaks)
    .map((each) => line(tokensOf(each)).join(" "))
    .join("\n");
