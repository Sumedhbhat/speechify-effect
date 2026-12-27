import { defaultSettings } from "@speechify/core";
import { getName, getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { History } from "./pages/History.tsx";
import { PermissionScreen, Problem } from "./Permission.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Status } from "./pages/Status.tsx";
import { Updates } from "./pages/Updates.tsx";
import { Words } from "./pages/Words.tsx";
import { dictating, problems, type Status as State, waitingFor } from "./status.ts";
import { useStatus } from "./useStatus.ts";

const pages = ["History", "Status", "Words", "Settings"] as const;
type Page = (typeof pages)[number];

const useAbout = (read: () => Promise<string>) => {
  const [known, setKnown] = useState<string>();
  useEffect(() => {
    void read().then(setKnown, () => undefined);
  }, [read]);
  return known;
};

const longestPasteMillis = 1_000;

const showWindow = () => {
  invoke("show_window").catch((cause: unknown) =>
    console.warn("speechify: the window could not be brought forward", cause),
  );
};

const useAttention = (status: State) => {
  const missing = waitingFor(status).join();
  const before = useRef("");
  useEffect(() => {
    if (before.current !== missing) showWindow();
    before.current = missing;
  }, [missing]);
  const failed = status.phase === "failed";
  const broken = failed || status.keysLost !== undefined;
  const pasting = !failed && dictating(status);
  const shown = useRef(false);
  useEffect(() => {
    if (!broken) shown.current = false;
    if (!broken || pasting || shown.current) return;
    const pasted = setTimeout(() => {
      shown.current = true;
      showWindow();
    }, longestPasteMillis);
    return () => clearTimeout(pasted);
  }, [broken, pasting]);
};

export const App = () => {
  const { status, connected } = useStatus();
  const version = useAbout(getVersion);
  const name = useAbout(getName) ?? "Speechify";
  const [page, setPage] = useState<Page>("History");
  const { key, handsFree } = status.settings ?? defaultSettings;
  const blocked = waitingFor(status).length > 0;
  useAttention(status);
  const main = useRef<HTMLElement>(null);
  const covered = useRef(false);
  useEffect(() => {
    if (covered.current && !blocked) main.current?.focus();
    covered.current = blocked;
  }, [blocked]);
  const wrong = problems(status);

  return (
    <>
      {blocked && (
        <PermissionScreen app={name} permissions={status.permissions ?? []} problems={wrong} />
      )}
      <main
        ref={main}
        tabIndex={-1}
        className="app"
        inert={blocked}
        data-phase={status.phase}
        data-connected={connected}
      >
        <nav aria-label="Pages">
          {pages.map((each) => (
            <button
              key={each}
              type="button"
              aria-current={page === each ? "page" : undefined}
              onClick={() => setPage(each)}
            >
              {each}
            </button>
          ))}
        </nav>
        {page !== "Status" && wrong.length > 0 && (
          <aside className="banner" aria-label="Problem">
            {wrong.map((problem) => (
              <Problem key={problem.message} problem={problem} />
            ))}
            <button type="button" className="more" onClick={() => setPage("Status")}>
              Details
            </button>
          </aside>
        )}
        {page === "Status" && <Status status={status} dictationKey={key} handsFree={handsFree} />}
        {page === "History" && <History key={status.saved} />}
        {page === "Words" && <Words terms={status.terms} />}
        {page === "Settings" && <Settings choices={status.settings} />}
        {version && status.settings && !name.endsWith(" Local") && (
          <Updates
            visible={page === "Settings"}
            preference={status.settings.channel}
            version={version}
            dictating={dictating(status)}
          />
        )}
        {version && <footer className="version">Speechify {version}</footer>}
      </main>
    </>
  );
};
