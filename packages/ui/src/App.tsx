import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import type { Status } from "./status.ts";
import { useStatus } from "./useStatus.ts";

const headline: Record<Status["phase"], string> = {
  starting: "Starting",
  downloading: "Downloading the speech model",
  loading: "Loading the speech model",
  ready: "Hold Right Shift and speak",
  listening: "Listening",
  failed: "Speechify stopped",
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

const useVersion = () => {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    void getVersion().then(setVersion, () => undefined);
  }, []);
  return version;
};

export const App = () => {
  const { status, connected } = useStatus();
  const version = useVersion();

  return (
    <main className="app" data-phase={status.phase} data-connected={connected}>
      <h1 aria-live="polite">{headline[status.phase]}</h1>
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
      {status.error && (
        <p className="error" role="alert">
          {status.error}
        </p>
      )}
      {version && <footer className="version">Speechify {version}</footer>}
    </main>
  );
};
