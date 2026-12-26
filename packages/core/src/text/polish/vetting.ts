import { fillers } from "../rules/fillers.ts";

const preambles = [
  "sure",
  "certainly",
  "of course",
  "absolutely",
  "here's",
  "here is",
  "here are",
  "i'd be happy",
  "i can help",
  "i'm sorry",
  "i cannot",
  "i can't",
  "as an ai",
  "okay, here",
];
const negations = new Set(["not", "never", "nor", "without", "cannot"]);
const corrections = new Set([
  "actually",
  "no",
  "sorry",
  "scratch",
  "mean",
  "make",
  "rather",
  "wait",
]);
const spokenLayout = new Set([
  "comma",
  "period",
  "full",
  "stop",
  "colon",
  "semicolon",
  "new",
  "line",
  "paragraph",
  "question",
  "mark",
  "exclamation",
  "dash",
  "hyphen",
]);
const numberWords = new Map([
  ["zero", "0"],
  ["one", "1"],
  ["two", "2"],
  ["three", "3"],
  ["four", "4"],
  ["five", "5"],
  ["six", "6"],
  ["seven", "7"],
  ["eight", "8"],
  ["nine", "9"],
  ["ten", "10"],
  ["eleven", "11"],
  ["twelve", "12"],
  ["fifteen", "15"],
  ["twenty", "20"],
  ["thirty", "30"],
  ["forty", "40"],
  ["fifty", "50"],
  ["hundred", "100"],
  ["thousand", "1000"],
  ["half", "0.5"],
]);
const counting = new Set([
  "first",
  "second",
  "third",
  "fourth",
  "one",
  "two",
  "three",
  "four",
  "bullet",
]);
const labels = ["cleaned text:", "cleaned up text:", "corrected text:", "output:", "result:"];
const kept = 0.5;
const keptAfterACorrection = 0.25;
const enoughWordsToMeasure = 2;
const newWordsAllowed = 2;
const newWordsShare = 5;

const bare = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const wordsOf = (text: string) =>
  text
    .split(/\s+/u)
    .map((word) =>
      word
        .replaceAll("’", "'")
        .replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, "")
        .toLowerCase(),
    )
    .filter((word) => word !== "");

const withoutThinking = (answer: string) => {
  const end = answer.indexOf("</think>");
  const start = answer.indexOf("<think>");
  const tail =
    end !== -1 && (start === -1 || end < start) ? answer.slice(end + "</think>".length) : answer;
  return tail.replace(/<think>[\s\S]*?(<\/think>|$)/g, "");
};

const isQuoted = (text: string) =>
  (text.startsWith('"') && text.endsWith('"')) || (text.startsWith("“") && text.endsWith("”"));

const unwrap = (raw: string, answer: string) => {
  let text = withoutThinking(answer)
    .replaceAll("<transcript>", "")
    .replaceAll("</transcript>", "")
    .trim();
  const said = raw.trim().toLowerCase();
  for (const label of labels) {
    if (text.toLowerCase().startsWith(label) && !said.startsWith(label))
      text = text.slice(label.length).trim();
  }
  if (text.startsWith("```")) {
    const fenced = text.slice(3);
    const newline = fenced.indexOf("\n");
    text = (newline === -1 ? fenced : fenced.slice(newline + 1))
      .trimEnd()
      .replace(/`+$/, "")
      .trim();
  }
  if (
    isQuoted(text) &&
    !isQuoted(raw.trim()) &&
    text.length >= 2 &&
    (text.match(/["“”]/g) ?? []).length === 2
  ) {
    text = text.slice(1, -1).trim();
  }
  return text;
};

const opensWithPreamble = (text: string) => {
  const lower = text.toLowerCase().replaceAll("’", "'");
  return preambles.some(
    (preamble) => lower.startsWith(preamble) && !/[\p{L}\p{N}]/u.test(lower[preamble.length] ?? ""),
  );
};

const listMarker = /^\s*(?:[-*•]\s|\d+[.)]\s)/u;

const hasList = (text: string) => text.split("\n").some((line) => listMarker.test(line));

const content = (text: string) =>
  wordsOf(text).filter(
    (word) => [...word].length > 2 && !fillers.has(word) && !spokenLayout.has(word),
  );

const share = (of: ReadonlyArray<string>, within: ReadonlyArray<string>) =>
  of.length === 0 ? 1 : of.filter((word) => within.includes(word)).length / of.length;

const negationsIn = (text: string) =>
  wordsOf(text).filter((word) => negations.has(word) || word.endsWith("n't")).length;

const numbersIn = (text: string, spelledOut: boolean): ReadonlyArray<string> =>
  text
    .split("\n")
    .map((line) => line.replace(listMarker, ""))
    .join("\n")
    .split(/\s+/u)
    .flatMap((word) => {
      const spoken = spelledOut ? numberWords.get(bare(word).toLowerCase()) : undefined;
      if (spoken !== undefined) return [spoken];
      const number = /-?\d[\d.,]*/u
        .exec(word)?.[0]
        ?.replace(/[.,]+$/u, "")
        .replaceAll(",", "");
      return number === undefined ? [] : [number];
    });

const numbersKept = (raw: string, text: string) => {
  const heard = numbersIn(raw, true);
  let from = 0;
  return numbersIn(text, false).every((number) => {
    const at = heard.indexOf(number, from);
    if (at === -1) return false;
    from = at + 1;
    return true;
  });
};

const bringsInName = (raw: string, text: string, spellings: ReadonlyArray<string>) => {
  const heard = wordsOf(raw);
  const known = spellings.flatMap(wordsOf);
  let sentenceStart = true;
  for (const token of text.split(/\s+/u).filter((each) => each !== "")) {
    if (/\p{Lu}/u.test(token) && !sentenceStart) {
      if (wordsOf(token).some((word) => !heard.includes(word) && !known.includes(word)))
        return true;
    }
    sentenceStart = /[.!?:]$/u.test(token);
  }
  return false;
};

const onlyFillers = (raw: string, spellings: ReadonlyArray<string>) => {
  const known = new Set(spellings.flatMap((spelling) => spelling.split(/\s+/u)));
  return raw.split(/\s+/u).every((token) => {
    const word = bare(token);
    return word === "" || (fillers.has(word.toLowerCase()) && !known.has(word));
  });
};

const reasonFor = (raw: string, text: string, spellings: ReadonlyArray<string>) => {
  const [heard, written] = [content(raw), content(text)];
  const heardWords = wordsOf(raw);
  const corrected = heardWords.some((word) => corrections.has(word));
  const newWords = written.filter((word) => !heard.includes(word)).length;
  const checks: ReadonlyArray<readonly [boolean, string]> = [
    [!/[\p{L}\p{N}]/u.test(text), "was empty"],
    [opensWithPreamble(text) && !opensWithPreamble(raw), "talked back instead of cleaning up"],
    [
      hasList(text) && !hasList(raw) && heardWords.filter((word) => counting.has(word)).length < 2,
      "made a list nobody spoke",
    ],
    [
      wordsOf(text).length > Math.floor((heardWords.length * 3) / 2) + 8 ||
        newWords > Math.max(newWordsAllowed, Math.floor(written.length / newWordsShare)),
      "added words that weren't said",
    ],
    [
      heard.length >= enoughWordsToMeasure &&
        share(heard, written) < (corrected ? keptAfterACorrection : kept),
      "left out too much of what was said",
    ],
    [negationsIn(raw) !== negationsIn(text), 'changed a "not"'],
    [!numbersKept(raw, text), "changed a number"],
    [bringsInName(raw, text, spellings), "brought in a name that wasn't said"],
    [
      raw.trimEnd().endsWith("?") && !text.trimEnd().endsWith("?"),
      "answered the question instead of writing it",
    ],
  ];
  return checks.find(([failed]) => failed)?.[1];
};

export type Vetted = { readonly text: string } | { readonly reason: string };

export const vet = (raw: string, answer: string, spellings: ReadonlyArray<string>): Vetted => {
  const text = unwrap(raw, answer);
  if (text.replace(/\.+$/, "").toLowerCase() === "empty") {
    return onlyFillers(raw, spellings) ? { text: "" } : { reason: "dropped everything" };
  }
  const reason = reasonFor(raw, text, spellings);
  return reason === undefined ? { text } : { reason };
};
