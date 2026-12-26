import { defaultSettings } from "@speechify/core";
import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import { History } from "./pages/History.tsx";
import { Permission, Problem } from "./Permission.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Status } from "./pages/Status.tsx";
import { Updates } from "./pages/Updates.tsx";
import { Words } from "./pages/Words.tsx";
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

export const App = () => {
  const { status, connected } = useStatus();
  const version = useVersion();
  const [page, setPage] = useState<Page>("History");
  const { key, handsFree } = status.settings ?? defaultSettings;

  return (
    <main className="app" data-phase={status.phase} data-connected={connected}>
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
      {page !== "Status" && status.permission && <Permission permission={status.permission} />}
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
  );
};
