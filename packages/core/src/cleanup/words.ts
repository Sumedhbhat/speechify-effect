export interface Word {
  readonly leading: string;
  readonly core: string;
  readonly trailing: string;
}

const isLetterOrNumber = (character: string) => /[\p{L}\p{N}]/u.test(character);

const openingQuotes = new Set(["", '"', "'", "“", "‘", "(", "[", "«"]);

export const splitWord = (token: string): Word => {
  const characters = [...token];
  const first = characters.findIndex(isLetterOrNumber);
  if (first === -1) return { leading: token, core: "", trailing: "" };
  const last = characters.findLastIndex(isLetterOrNumber);
  return {
    leading: characters.slice(0, first).join(""),
    core: characters.slice(first, last + 1).join(""),
    trailing: characters.slice(last + 1).join(""),
  };
};

export const opensWithQuoteOrNothing = ({ leading }: Word) => openingQuotes.has(leading);

export const isPlainWord = ({ core }: Word) => core !== "" && /^[\p{L}'’]+$/u.test(core);

export const endsWeakly = ({ trailing }: Word) => /^[,;:]*$/.test(trailing);

export const endsWithPunctuationOnly = ({ trailing }: Word) => /^[,;:.!?]*$/.test(trailing);

export const endsSentence = (punctuation: string) => /[.!?]/.test(punctuation);

export const isStandalonePunctuation = (token: string) => /^[,.?!;:]+$/.test(token);

export const capitaliseIfPlain = (token: string) => {
  const word = splitWord(token);
  const plain =
    word.leading === "" &&
    isPlainWord(word) &&
    endsWithPunctuationOnly(word) &&
    word.core === word.core.toLowerCase();
  if (!plain) return token;
  const [first = "", ...rest] = token;
  return first.toUpperCase() + rest.join("");
};

const tokensOf = (line: string) => {
  const tokens: Array<string> = [];
  for (const token of line.split(/\p{White_Space}+/u)) {
    if (token === "") continue;
    const previous = tokens.at(-1);
    if (previous !== undefined && isStandalonePunctuation(token))
      tokens[tokens.length - 1] = previous + token;
    else tokens.push(token);
  }
  return tokens;
};

const lineBreaks = new RegExp("\\r\\n|[\\n\\r\\u2028\\u2029]");

export const mapLines = (text: string, line: (tokens: ReadonlyArray<string>) => Array<string>) =>
  text
    .split(lineBreaks)
    .map((each) => line(tokensOf(each)).join(" "))
    .join("\n");
