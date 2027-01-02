import type { Term } from "@speechify/protocol";
import { type Kept, wordsOf } from "./tokens.ts";

export const normalizeTerm = (text: string) => wordsOf(text.normalize("NFC")).join(" ");

const spellings = new WeakMap<ReadonlyArray<Term>, Kept>();

export const spellingsOf = (terms: ReadonlyArray<Term>): Kept => {
  const known = spellings.get(terms);
  if (known) return known;
  const kept = new Set(
    terms.flatMap((term) => {
      const written = normalizeTerm(term.written);
      return [written, ...wordsOf(written)];
    }),
  );
  spellings.set(terms, kept);
  return kept;
};

// The spellings the speech model listens for while it writes the audio down.
export const wordsIn = (terms: ReadonlyArray<Term>): ReadonlyArray<string> =>
  terms.map((term) => normalizeTerm(term.written)).filter((written) => written !== "");
