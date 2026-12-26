import type { Event, Settings, Term, Transcript } from "@speechify/core";

export type Phase = "starting" | "downloading" | "loading" | "ready" | "listening" | "failed";

export interface Status {
  readonly phase: Phase;
  readonly progress?: number;
  readonly live?: Transcript;
  readonly last?: string;
  readonly error?: string;
  readonly settings?: Settings;
  readonly terms?: ReadonlyArray<Term>;
  readonly saved: number;
}

export const initial: Status = { phase: "starting", saved: 0 };

const settledPhases: ReadonlyArray<Phase> = ["ready", "listening"];

export const next = (status: Status, event: Event): Status => {
  const { live: _live, error: _error, ...rest } = status;
  if (event._tag === "SettingsChanged") return { ...status, settings: event.settings };
  if (event._tag === "VocabularyChanged") return { ...status, terms: event.terms };
  if (event._tag === "HistorySaved") return { ...status, saved: status.saved + 1 };
  switch (event._tag) {
    case "Downloading": {
      const { progress: _progress, ...withoutProgress } = rest;
      return event.total > 0
        ? { ...withoutProgress, phase: "downloading", progress: event.received / event.total }
        : { ...withoutProgress, phase: "downloading" };
    }
    case "Loading":
      return { ...rest, phase: "loading" };
    case "Ready":
      return { ...rest, phase: "ready" };
    case "Heard":
      return { ...rest, phase: "listening", live: event.text };
    case "Finished":
      return { ...rest, phase: "ready", last: event.text };
    case "Cancelled":
      return { ...rest, phase: "ready" };
    case "Failed":
      return {
        ...rest,
        phase: settledPhases.includes(status.phase) ? "ready" : "failed",
        error: event.message,
      };
  }
};

export const stopped = ({ live: _live, ...status }: Status): Status => ({
  ...status,
  phase: "failed",
  error: status.error ?? "The dictation program stopped.",
});
