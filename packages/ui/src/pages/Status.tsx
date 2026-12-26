import type { Key } from "@speechify/core";
import { keyNames } from "../keys.ts";
import type { Status as State } from "../status.ts";

const headline = (phase: State["phase"], key: Key, handsFree: boolean): string => {
  switch (phase) {
    case "starting":
      return "Starting";
    case "downloading":
      return "Downloading the speech model";
    case "loading":
      return "Loading the speech model";
    case "ready":
      return handsFree
        ? `Hold ${keyNames[key]} and speak, or tap it twice`
        : `Hold ${keyNames[key]} and speak`;
    case "listening":
      return "Listening";
    case "polishing":
      return "Polishing";
    case "failed":
      return "Speechify stopped";
  }
};

const percent = (progress = 0) => `${Math.floor(progress * 100)}%`;

const Download = ({ progress }: { readonly progress: number | undefined }) =>
  progress === undefined ? (
    <progress aria-label="Download" />
  ) : (
    <progress aria-label="Download" max={1} value={progress}>
      {percent(progress)}
    </progress>
  );

interface Props {
  readonly status: State;
  readonly dictationKey: Key;
  readonly handsFree: boolean;
}

export const Status = ({ status, dictationKey, handsFree }: Props) => (
  <section className="page">
    <h1 aria-live="polite">{headline(status.phase, dictationKey, handsFree)}</h1>
    {status.phase === "downloading" && <Download progress={status.progress} />}
    {status.live && (
      <p className="live" aria-label="Live text">
        {status.live.committed}
        <span className="tentative">{status.live.tentative}</span>
      </p>
    )}
    {status.last && !status.live && (
      <p className="last" aria-label="Last dictation">
        {status.last}
      </p>
    )}
    {status.notice && (
      <p className="notice" role="status">
        Pasted without polishing: {status.notice}
      </p>
    )}
    {status.error && (
      <p className="error" role="alert">
        {status.error}
      </p>
    )}
  </section>
);
