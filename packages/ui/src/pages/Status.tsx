import type { Key, Timing } from "@speechify/core";
import { keyNames } from "../keys.ts";
import { Permission, Problem } from "../Permission.tsx";
import type { Log as Logged, Status as State } from "../status.ts";

const headline = (phase: State["phase"], key: Key, handsFree: boolean): string => {
  switch (phase) {
    case "starting":
      return "Starting";
    case "downloading":
      return "Downloading the speech model";
    case "loading":
      return "Loading the speech model";
    case "permission":
      return "Waiting for permission";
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

const shownPhase = (status: State) =>
  status.phase === "failed" && status.error?.permission ? "permission" : status.phase;

const percent = (progress = 0) => `${Math.floor(progress * 100)}%`;

const Download = ({ progress }: { readonly progress: number | undefined }) =>
  progress === undefined ? (
    <progress aria-label="Download" />
  ) : (
    <progress aria-label="Download" max={1} value={progress}>
      {percent(progress)}
    </progress>
  );

const seconds = (millis: number) => `${(millis / 1000).toFixed(1)} s`;

const Speed = ({ timing }: { readonly timing: Timing }) => {
  const parts = [
    `recognition ${Math.round(timing.recognitionMs)} ms`,
    `cleanup ${Math.round(timing.cleanupMs)} ms`,
    ...(timing.polishMs > 0 ? [`polish ${Math.round(timing.polishMs)} ms`] : []),
    `paste ${Math.round(timing.pasteMs)} ms`,
  ];
  return (
    <p className="speed" aria-label="Speed">
      Pasted {seconds(timing.totalMs)} after you stopped dictating: {parts.join(", ")}
    </p>
  );
};

const Log = ({ log }: { readonly log: Logged }) => (
  <section className="log" aria-label="Log">
    {log.lines.length > 0 && (
      <>
        <p>The last lines Speechify wrote:</p>
        <pre>{log.lines.join("\n")}</pre>
      </>
    )}
    {log.file && <p className="last">The full log is in {log.file}</p>}
  </section>
);

interface Props {
  readonly status: State;
  readonly dictationKey: Key;
  readonly handsFree: boolean;
}

export const Status = ({ status, dictationKey, handsFree }: Props) => (
  <section className="page">
    <h1 aria-live="polite">{headline(shownPhase(status), dictationKey, handsFree)}</h1>
    {status.phase === "downloading" && <Download progress={status.progress} />}
    {status.permission && <Permission permission={status.permission} />}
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
    {status.timing && !status.live && <Speed timing={status.timing} />}
    {status.notice && (
      <p className="notice" role="status">
        Pasted without polishing: {status.notice}
      </p>
    )}
    {status.error && <Problem problem={status.error} />}
    {status.log && <Log log={status.log} />}
  </section>
);
