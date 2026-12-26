import { Effect, Schema } from "effect";
import { type Kept, wordsOf } from "./tokens.ts";

export const Term = Schema.Struct({
  written: Schema.String,
  heard: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type Term = typeof Term.Type;

export const Vocabulary = Schema.Array(Term);

const normal = (text: string) => wordsOf(text.normalize("NFC")).join(" ");

const keyOf = (text: string) => normal(text).toLowerCase();

const distinctForms = (written: string, heard: ReadonlyArray<string>) => {
  const forms = new Map<string, string>();
  for (const form of heard) {
    if (form !== "" && form !== written && !forms.has(keyOf(form))) forms.set(keyOf(form), form);
  }
  return [...forms.values()];
};

export const resolveTerms = (terms: ReadonlyArray<Term>): ReadonlyArray<Term> => {
  const byKey = new Map<string, Term>();
  const owners = new Map<string, string>();
  const release = (key: string) => {
    for (const form of byKey.get(key)?.heard ?? [])
      if (owners.get(keyOf(form)) === key) owners.delete(keyOf(form));
    byKey.delete(key);
  };
  const takeFromOwner = (formKey: string) => {
    const owner = owners.get(formKey);
    const term = owner === undefined ? undefined : byKey.get(owner);
    if (owner !== undefined && term) {
      byKey.set(owner, {
        ...term,
        heard: term.heard.filter((f) => keyOf(f) !== formKey),
      });
    }
    owners.delete(formKey);
  };
  for (const term of terms) {
    const written = normal(term.written);
    if (written === "") continue;
    const key = keyOf(written);
    const earlier = byKey.get(key)?.heard ?? [];
    release(key);
    takeFromOwner(key);
    const heard = distinctForms(written, [...earlier, ...term.heard.map(normal)]);
    for (const form of heard) {
      if (byKey.has(keyOf(form))) release(keyOf(form));
      takeFromOwner(keyOf(form));
      owners.set(keyOf(form), key);
    }
    byKey.set(key, { written, heard });
  }
  return [...byKey.values()];
};

export const addTerm = (terms: ReadonlyArray<Term>, term: Term) => resolveTerms([...terms, term]);

export const removeTerm = (terms: ReadonlyArray<Term>, written: string) =>
  terms.filter((term) => keyOf(term.written) !== keyOf(written));

const spellings = new WeakMap<ReadonlyArray<Term>, Kept>();

export const spellingsOf = (terms: ReadonlyArray<Term>): Kept => {
  const known = spellings.get(terms);
  if (known) return known;
  const kept = new Set(
    terms.flatMap((term) => [normal(term.written), ...wordsOf(normal(term.written))]),
  );
  spellings.set(terms, kept);
  return kept;
};
