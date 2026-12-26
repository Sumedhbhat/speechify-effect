import type { Settings as Choices } from "@speechify/core";
import { useState } from "react";
import { changeSettings } from "../library.ts";

const switches: ReadonlyArray<{
  readonly key: keyof Choices;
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
];

export const Settings = ({ choices }: { readonly choices: Choices | undefined }) => {
  const [error, setError] = useState<string>();

  const change = (key: keyof Choices, value: boolean) =>
    changeSettings({ [key]: value }).then(
      () => setError(undefined),
      (cause: unknown) =>
        setError(`Could not save: ${cause instanceof Error ? cause.message : String(cause)}`),
    );

  return (
    <section className="page">
      <h1>Settings</h1>
      {choices &&
        switches.map(({ key, label, hint }) => (
          <label className="switch" key={key}>
            <input
              type="checkbox"
              checked={choices[key]}
              onChange={(event) => change(key, event.target.checked)}
            />
            <span>
              <strong>{label}</strong>
              <small>{hint}</small>
            </span>
          </label>
        ))}
      <p className="last">Changes apply from the next dictation.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
};
