import type { Event } from "@speechify/core";
import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useReducer, useState } from "react";
import { connect } from "./sidecar.ts";
import { initial, next, type Status, stopped } from "./status.ts";

type Action = { readonly event: Event } | { readonly exited: true };

const reduce = (status: Status, action: Action) =>
  "exited" in action ? stopped(status) : next(status, action.event);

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

export const App = () => {
  const [status, dispatch] = useReducer(reduce, initial);
  const [connected, setConnected] = useState(false);
  const [version, setVersion] = useState<string>();

  useEffect(() => {
    void getVersion().then(setVersion, () => undefined);
  }, []);

  useEffect(() => {
    let active = true;
    const disconnect = connect({
      onEvent: (event) => active && dispatch({ event }),
      onExit: () => active && dispatch({ exited: true }),
      onFailure: (message) => active && dispatch({ event: { _tag: "Failed", message } }),
    }).then((stop) => {
      if (active) setConnected(true);
      return stop;
    });
    return () => {
      active = false;
      void disconnect.then((stop) => stop());
    };
  }, []);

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
