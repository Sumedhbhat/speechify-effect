import type { Key, Settings as Choices, SettingsChanges } from "@speechify/core";
import { type KeyboardEvent, useState } from "react";
import { keyNames, keys } from "../keys.ts";
import { changeSettings } from "../library.ts";

type Switch = "cleanup" | "bar" | "handsFree" | "polish" | "keepRecordings" | "learnedWords";
type Field = "polishUrl" | "polishModel";

const switches: ReadonlyArray<{
  readonly key: Switch;
  readonly label: string;
  readonly hint: string;
}> = [
  {
    key: "cleanup",
    label: "Clean up text",
    hint: "Remove fillers like “um” and repeated words before pasting.",
  },
  {
    key: "bar",
    label: "Show the bar",
    hint: "Show the live text near the bottom of the screen while dictating.",
  },
  {
    key: "handsFree",
    label: "Hands-free",
    hint: "Tap the key twice to keep listening; tap it once more to paste.",
  },
  {
    key: "keepRecordings",
    label: "Keep recordings",
    hint: "Save the sound of each dictation in the data folder, so the learning tools can learn your voice. Speechify never sends them anywhere.",
  },
  {
    key: "learnedWords",
    label: "Use learned words",
    hint: "Correct words the speech model often mishears, using tables the learning tools made from your dictations. They work with any model, and your own words win.",
  },
  {
    key: "polish",
    label: "Polish with a language model",
    hint: "After cleanup, a language model you run (Ollama by default) fixes corrections, spoken punctuation and mishearings. Each dictation is sent to the server below; one on another machine needs https. If its answer can't be trusted, the cleaned text is pasted.",
  },
];

const fields: ReadonlyArray<{ readonly key: Field; readonly label: string }> = [
  { key: "polishUrl", label: "Polishing server" },
  { key: "polishModel", label: "Polishing model" },
];

interface TextSettingProps {
  readonly label: string;
  readonly value: string;
  readonly onSave: (value: string) => void;
}

const TextSetting = ({ label, value, onSave }: TextSettingProps) => {
  const [draft, setDraft] = useState(value);
  const save = () => {
    if (draft.trim() === "") setDraft(value);
    else if (draft.trim() !== value) onSave(draft.trim());
  };
  const saveOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") save();
  };
  return (
    <label className="choice">
      <strong>{label}</strong>
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={saveOnEnter}
      />
    </label>
  );
};

export const Settings = ({ choices }: { readonly choices: Choices | undefined }) => {
  const [error, setError] = useState<string>();

  const change = (changes: SettingsChanges) =>
    changeSettings(changes).then(
      () => setError(undefined),
      (cause: unknown) =>
        setError(`Could not save: ${cause instanceof Error ? cause.message : String(cause)}`),
    );

  return (
    <section className="page">
      <h1>Settings</h1>
      {choices && (
        <>
          <label className="choice">
            <strong>Dictation key</strong>
            <select
              value={choices.key}
              onChange={(event) => change({ key: event.target.value as Key })}
            >
              {keys.map((key) => (
                <option key={key} value={key}>
                  {keyNames[key]}
                </option>
              ))}
            </select>
          </label>
          {switches.map(({ key, label, hint }) => (
            <label className="switch" key={key}>
              <input
                type="checkbox"
                checked={choices[key]}
                onChange={(event) => change({ [key]: event.target.checked })}
              />
              <span>
                <strong>{label}</strong>
                <small>{hint}</small>
              </span>
            </label>
          ))}
          {choices.polish &&
            fields.map(({ key, label }) => (
              <TextSetting
                key={`${key}:${choices[key]}`}
                label={label}
                value={choices[key]}
                onSave={(value) => change({ [key]: value })}
              />
            ))}
        </>
      )}
      <p className="last">Changes apply from the next dictation.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
};
