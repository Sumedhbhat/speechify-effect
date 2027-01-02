import { normalizeTerm } from "@speechify/dictation/terms";
import type { Term } from "@speechify/protocol";

const keyOf = (text: string) => normalizeTerm(text).toLowerCase();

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
    const written = normalizeTerm(term.written);
    if (written === "") continue;
    const key = keyOf(written);
    const earlier = byKey.get(key)?.heard ?? [];
    release(key);
    takeFromOwner(key);
    const heard = distinctForms(written, [...earlier, ...term.heard.map(normalizeTerm)]);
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
