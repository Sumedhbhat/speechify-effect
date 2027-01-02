import { defaultSettings } from "@speechify/protocol";
import { getName, getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { History } from "./pages/History.tsx";
import { PermissionScreen, Problem } from "./Permission.tsx";
import { Settings } from "./pages/Settings.tsx";
import { type Page, Sidebar } from "./Sidebar.tsx";
import { Status } from "./pages/Status.tsx";
import { Updates } from "./pages/Updates.tsx";
import { Words } from "./pages/Words.tsx";
import { dictating, problems, type Status as State, waitingFor } from "./status.ts";
import { useStatus } from "./useStatus.ts";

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
  const known = useAbout(getName);
  const name = known ?? "Speechify";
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
  const content = useRef<HTMLDivElement>(null);
  const choose = (next: Page) => {
    setPage(next);
    content.current?.scrollTo(0, 0);
  };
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
        <Sidebar app={name} version={version} page={page} onChoose={choose} />
        <div className="content" ref={content} tabIndex={0} role="region" aria-label={page}>
          {page !== "Status" && wrong.length > 0 && (
            <aside className="banner" aria-label="Problem">
              {wrong.map((problem) => (
                <Problem key={problem.message} problem={problem} />
              ))}
              <button type="button" className="more" onClick={() => choose("Status")}>
                Details
              </button>
            </aside>
          )}
          {page === "Status" && <Status status={status} dictationKey={key} handsFree={handsFree} />}
          {page === "History" && <History key={status.saved} />}
          {page === "Words" && <Words terms={status.terms} />}
          {page === "Settings" && <Settings choices={status.settings} />}
          {version && status.settings && known !== undefined && !known.endsWith(" Local") && (
            <Updates
              visible={page === "Settings"}
              preference={status.settings.channel}
              version={version}
              dictating={dictating(status)}
            />
          )}
        </div>
      </main>
    </>
  );
};
