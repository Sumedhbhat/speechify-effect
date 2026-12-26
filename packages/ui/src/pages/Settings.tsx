import type { Key, Settings as Choices, SettingsChanges } from "@speechify/core";
import { useState } from "react";
import { keyNames, keys } from "../keys.ts";
import { changeSettings } from "../library.ts";

type Switch = "cleanup" | "bar" | "handsFree";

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
];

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
