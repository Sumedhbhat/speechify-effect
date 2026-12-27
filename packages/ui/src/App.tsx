import { defaultSettings } from "@speechify/core";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { History } from "./pages/History.tsx";
import { PermissionScreen, Problem } from "./Permission.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Status } from "./pages/Status.tsx";
import { Updates } from "./pages/Updates.tsx";
import { Words } from "./pages/Words.tsx";
import { type Status as State, waitingFor } from "./status.ts";
import { useStatus } from "./useStatus.ts";

const pages = ["History", "Status", "Words", "Settings"] as const;
type Page = (typeof pages)[number];

const useVersion = () => {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    void getVersion().then(setVersion, () => undefined);
  }, []);
  return version;
};

const useAttention = (status: State) => {
  const needs = [...waitingFor(status), ...(status.phase === "failed" ? ["failure"] : [])].join();
  const before = useRef("");
  useEffect(() => {
    if (before.current === needs) return;
    before.current = needs;
    invoke("show_window").catch((cause: unknown) =>
      console.warn("speechify: the window could not be brought forward", cause),
    );
  }, [needs]);
};

export const App = () => {
  const { status, connected } = useStatus();
  const version = useVersion();
  const [page, setPage] = useState<Page>("History");
  const { key, handsFree } = status.settings ?? defaultSettings;
  const blocked = waitingFor(status).length > 0;
  useAttention(status);

  return (
    <>
      {blocked && <PermissionScreen permissions={status.permissions ?? []} />}
      <main className="app" inert={blocked} data-phase={status.phase} data-connected={connected}>
        <nav aria-label="Pages">
          {pages.map((name) => (
            <button
              key={name}
              type="button"
              aria-current={page === name ? "page" : undefined}
              onClick={() => setPage(name)}
            >
              {name}
            </button>
          ))}
        </nav>
        {page !== "Status" && status.error && (
          <aside className="banner" aria-label="Problem">
            <Problem problem={status.error} />
            <button type="button" className="more" onClick={() => setPage("Status")}>
              Details
            </button>
          </aside>
        )}
        {page === "Status" && <Status status={status} dictationKey={key} handsFree={handsFree} />}
        {page === "History" && <History key={status.saved} />}
        {page === "Words" && <Words terms={status.terms} />}
        {page === "Settings" && <Settings choices={status.settings} />}
        {version && status.settings && (
          <Updates
            visible={page === "Settings"}
            preference={status.settings.channel}
            version={version}
            dictating={status.phase === "listening" || status.phase === "polishing"}
          />
        )}
        {version && <footer className="version">Speechify {version}</footer>}
      </main>
    </>
  );
};
