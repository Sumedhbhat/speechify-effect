import { describe, type Permission, type PermissionState } from "@speechify/protocol";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { askPermission } from "./commands.ts";
import type { Problem as Shown } from "./status.ts";

const purposes: Record<Permission, string> = {
  Accessibility: "Hears the dictation key and pastes what you say.",
  Microphone: "Hears what you say, only while you dictate.",
};

const openSettings = (permission: Permission) =>
  invoke<void>("open_permission_settings", { permission });

const useAttempt = (attempt: () => Promise<void>) => {
  const [error, setError] = useState<string>();
  const run = () => {
    setError(undefined);
    attempt().catch((cause: unknown) => setError(describe(cause)));
  };
  return { error, run };
};

const Row = ({ state, app }: { readonly state: PermissionState; readonly app: string }) => {
  const { permission, allowed, asksInPlace, page } = state;
  const { error, run } = useAttempt(async () => {
    if (asksInPlace) return askPermission(permission);
    const asked = await Promise.allSettled([askPermission(permission)]);
    await openSettings(permission);
    for (const result of asked) if (result.status === "rejected") throw result.reason;
  });
  return (
    <li aria-label={permission} data-allowed={allowed}>
      <div>
        <strong>{permission}</strong>
        <p>{purposes[permission]}</p>
        {!allowed && !asksInPlace && (
          <p className="where">
            Turn on {app} in {page.replaceAll(" > ", " → ")}. If it is already on, turn it off and
            on again.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      {allowed ? (
        <span className="allowed">Allowed</span>
      ) : (
        <button type="button" onClick={run}>
          Allow
        </button>
      )}
    </li>
  );
};

export const PermissionScreen = ({
  app,
  permissions,
  problems,
}: {
  readonly app: string;
  readonly permissions: ReadonlyArray<PermissionState>;
  readonly problems: ReadonlyArray<Shown>;
}) => {
  const screen = useRef<HTMLElement>(null);
  const missing = permissions.filter(({ allowed }) => !allowed).map(({ permission }) => permission);
  const waiting = missing.join(" and ");
  useEffect(() => {
    if (waiting) screen.current?.focus();
  }, [waiting]);
  return (
    <section
      ref={screen}
      className="permission-screen"
      role="dialog"
      aria-modal="true"
      aria-labelledby="permission-title"
      tabIndex={-1}
    >
      <h1 id="permission-title">Speechify needs your permission</h1>
      <p>Dictation can’t work until macOS allows all of these.</p>
      <ul>
        {permissions.map((state) => (
          <Row key={state.permission} app={app} state={state} />
        ))}
      </ul>
      {problems.map(({ message }) => (
        <p className="error" role="alert" key={message}>
          {message}
        </p>
      ))}
      <p className="where" role="status">
        Still waiting for {waiting}. This screen closes by itself once it is allowed.
      </p>
    </section>
  );
};

export const Problem = ({ problem }: { readonly problem: Shown }) => {
  const { permission } = problem;
  const { error, run } = useAttempt(async () => {
    if (permission) await openSettings(permission);
  });
  const shown = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void shown.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="problem" ref={shown}>
      <p className="error" role="alert">
        {problem.message}
      </p>
      {permission && (
        <button type="button" onClick={run}>
          Open {permission} settings
        </button>
      )}
      {error && <p className="error">System Settings could not be opened: {error}</p>}
    </div>
  );
};
