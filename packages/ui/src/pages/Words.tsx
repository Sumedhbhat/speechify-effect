import type { Term } from "@speechify/protocol";
import { type FormEvent, useState } from "react";
import { addTerm, removeTerm } from "../commands.ts";

const splitForms = (text: string) =>
  text
    .split(",")
    .map((form) => form.trim())
    .filter((form) => form !== "");

const describeFailure = (cause: unknown) =>
  `Could not save: ${cause instanceof Error ? cause.message : String(cause)}`;

interface AddTermProps {
  readonly ready: boolean;
  readonly onAdd: (term: Term) => Promise<boolean>;
}

const AddTerm = ({ ready, onAdd }: AddTermProps) => {
  const [written, setWritten] = useState("");
  const [heard, setHeard] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || written.trim() === "") return;
    const draft = { written, heard };
    setWritten("");
    setHeard("");
    void onAdd({ written: written.trim(), heard: splitForms(heard) }).then((saved) => {
      if (saved) return;
      setWritten((now) => (now === "" ? draft.written : now));
      setHeard((now) => (now === "" ? draft.heard : now));
    });
  };
  return (
    <form className="add-word" onSubmit={submit}>
      <label>
        <strong>New word</strong>
        <input
          value={written}
          onChange={(event) => setWritten(event.target.value)}
          placeholder="Kubernetes"
        />
      </label>
      <label>
        <strong>Often misheard as (optional)</strong>
        <input
          value={heard}
          onChange={(event) => setHeard(event.target.value)}
          placeholder="cooper netties"
        />
      </label>
      <button type="submit" disabled={!ready}>
        Add
      </button>
    </form>
  );
};

export const Words = ({ terms }: { readonly terms: ReadonlyArray<Term> | undefined }) => {
  const [error, setError] = useState<string>();
  const save = (saving: Promise<void>) =>
    saving.then(
      () => {
        setError(undefined);
        return true;
      },
      (cause: unknown) => {
        setError(describeFailure(cause));
        return false;
      },
    );
  return (
    <section className="page">
      <h1>Your words</h1>
      <p className="last">
        Add names and terms you use, and Speechify listens for them when you dictate. If one still
        comes out wrong, add it again with what Speechify wrote instead, and that is always replaced
        with your word.
      </p>
      <AddTerm ready={terms !== undefined} onAdd={(term) => save(addTerm(term))} />
      {terms && terms.length === 0 && <p className="last">No words yet.</p>}
      <ul className="words" aria-label="Your words">
        {terms?.map((term) => (
          <li key={term.written}>
            <span>
              <strong>{term.written}</strong>
              {term.heard.length > 0 && <small>heard as {term.heard.join(", ")}</small>}
            </span>
            <button
              type="button"
              aria-label={`Remove ${term.written}`}
              onClick={() => void save(removeTerm(term.written))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
};
