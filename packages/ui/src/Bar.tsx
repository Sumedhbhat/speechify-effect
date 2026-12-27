import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef } from "react";
import { useStatus } from "./useStatus.ts";
import { Wave } from "./Wave.tsx";

const useBarWindow = (visible: boolean) => {
  useEffect(() => {
    invoke("set_bar", { visible }).catch((cause: unknown) =>
      console.warn("speechify: the bar could not be shown or hidden", cause),
    );
  }, [visible]);
};

export const Bar = () => {
  const level = useRef(0);
  const newest = useRef(0);
  const hear = useCallback((heard: number, dictation: number) => {
    if (dictation < newest.current) return;
    newest.current = dictation;
    level.current = heard;
  }, []);
  const { status, connected } = useStatus(hear);
  const visible = status.recording !== undefined && status.settings?.bar !== false;
  useBarWindow(visible);

  return (
    <main className="bar" data-connected={connected} aria-label="Dictation bar">
      {visible && (
        <div className="pill">
          <Wave level={level} />
        </div>
      )}
    </main>
  );
};
