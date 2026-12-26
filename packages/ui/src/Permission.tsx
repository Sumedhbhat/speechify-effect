import { describe, type Permission as Needed } from "@speechify/core";
import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import type { Problem as Shown } from "./status.ts";

const purposes: Record<Needed, string> = {
  Accessibility: "to hear the dictation key and to paste what you say",
  Microphone: "to hear what you say",
};

const OpenSettings = ({ permission }: { readonly permission: Needed }) => {
  const [error, setError] = useState<string>();
  const open = () => {
    setError(undefined);
    invoke("open_permission_settings", { permission }).catch((cause: unknown) =>
      setError(`System Settings could not be opened: ${describe(cause)}`),
    );
  };
  return (
    <>
      <button type="button" onClick={open}>
        Open {permission} settings
      </button>
      {error && <p className="error">{error}</p>}
    </>
  );
};

export const Permission = ({ permission }: { readonly permission: Needed }) => (
  <section className="permission" aria-label={`${permission} permission`}>
    <p>
      Speechify needs {permission} permission {purposes[permission]}. Turn Speechify on in System
      Settings → Privacy &amp; Security → {permission}.
    </p>
    <OpenSettings permission={permission} />
    <p className="last">After you allow it, Speechify continues by itself.</p>
  </section>
);

export const Problem = ({ problem }: { readonly problem: Shown }) => (
  <div className="problem">
    <p className="error" role="alert">
      {problem.message}
    </p>
    {problem.permission && <OpenSettings permission={problem.permission} />}
  </div>
);
