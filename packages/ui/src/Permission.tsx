import { describe, type Permission, type PermissionState } from "@speechify/core";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { askPermission } from "./library.ts";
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

const Row = ({ state }: { readonly state: PermissionState }) => {
  const { permission, allowed, asksInPlace, page } = state;
  const { error, run } = useAttempt(async () => {
    if (asksInPlace) return askPermission(permission);
    await askPermission(permission).catch(() => undefined);
    await openSettings(permission);
  });
  return (
    <li aria-label={permission} data-allowed={allowed}>
      <div>
        <strong>{permission}</strong>
        <p>{purposes[permission]}</p>
        {!allowed && !asksInPlace && (
          <p className="where">
            Turn on Speechify Effect in {page.replaceAll(" > ", " → ")}. If it is already on, turn
            it off and on again.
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
  permissions,
}: {
  readonly permissions: ReadonlyArray<PermissionState>;
}) => {
  const screen = useRef<HTMLElement>(null);
  useEffect(() => screen.current?.focus(), []);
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
      <p>Dictation can’t work until macOS allows both of these.</p>
      <ul>
        {permissions.map((state) => (
          <Row key={state.permission} state={state} />
        ))}
      </ul>
      <p className="where" role="status">
        Checking… this screen closes by itself once everything is allowed.
      </p>
    </section>
  );
};

export const Problem = ({ problem }: { readonly problem: Shown }) => {
  const { permission } = problem;
  const { error, run } = useAttempt(async () => {
    if (permission) await openSettings(permission);
  });
  return (
    <div className="problem">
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
