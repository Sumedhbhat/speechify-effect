import type { Event, Permission, Settings, Term, Timing, Transcript } from "@speechify/core";

export type Phase =
  | "starting"
  | "downloading"
  | "loading"
  | "permission"
  | "ready"
  | "listening"
  | "polishing"
  | "failed";

export interface Status {
  readonly phase: Phase;
  readonly progress?: number;
  readonly live?: Transcript;
  readonly dictation?: number;
  readonly last?: string;
  readonly error?: Problem;
  readonly notice?: string;
  readonly timing?: Timing;
  readonly finishedDictation?: number;
  readonly settings?: Settings;
  readonly terms?: ReadonlyArray<Term>;
  readonly saved: number;
  readonly permission?: Permission;
  readonly log?: Log;
}

export interface Problem {
  readonly message: string;
  readonly permission?: Permission;
}

export interface Log {
  readonly lines: ReadonlyArray<string>;
  readonly file?: string;
}

export interface Exit {
  readonly status?: string;
  readonly lines?: ReadonlyArray<string>;
  readonly log?: string;
}

export const initial: Status = { phase: "starting", saved: 0 };

const settledPhases: ReadonlyArray<Phase> = ["ready", "listening", "polishing"];

const later = (status: Status, dictation: number) =>
  status.dictation !== undefined && status.dictation > dictation;

const ended = (status: Status, dictation: number): Status => {
  if (later(status, dictation)) return status;
  const { live: _live, dictation: _dictation, error: _error, ...rest } = status;
  return { ...rest, phase: "ready" };
};

const heard = (status: Status, event: Extract<Event, { _tag: "Heard" }>): Status => {
  const { error: _error, notice: _notice, ...rest } = status;
  const fresh = status.dictation !== event.dictation ? rest : status;
  return { ...fresh, phase: "listening", live: event.text, dictation: event.dictation };
};

export const next = (status: Status, event: Event): Status => {
  const { live: _live, dictation: _dictation, error: _error, notice: _notice, ...rest } = status;
  if (event._tag === "SettingsChanged") return { ...status, settings: event.settings };
  if (event._tag === "VocabularyChanged") return { ...status, terms: event.terms };
  if (event._tag === "HistorySaved") return { ...status, saved: status.saved + 1 };
  if (event._tag === "Polishing")
    return later(status, event.dictation) ? status : { ...status, phase: "polishing" };
  if (event._tag === "Unpolished") return { ...status, notice: event.reason };
  if (event._tag === "Timed") {
    return event.dictation === status.finishedDictation
      ? { ...status, timing: event.timing }
      : status;
  }
  switch (event._tag) {
    case "Downloading": {
      const { progress: _progress, ...withoutProgress } = rest;
      return event.total > 0
        ? { ...withoutProgress, phase: "downloading", progress: event.received / event.total }
        : { ...withoutProgress, phase: "downloading" };
    }
    case "NeedsPermission":
      return { ...rest, phase: "permission", permission: event.permission };
    case "Loading":
      return { ...rest, phase: "loading" };
    case "Ready": {
      const { permission: _permission, ...allowed } = rest;
      return { ...allowed, phase: "ready" };
    }
    case "Heard":
      return heard(status, event);
    case "Finished": {
      const { timing: _timing, ...untimed } = ended(status, event.dictation);
      return { ...untimed, last: event.text, finishedDictation: event.dictation };
    }
    case "Cancelled":
      return ended(status, event.dictation);
    case "Failed": {
      const settled = settledPhases.includes(status.phase);
      const { permission: _permission, ...stoppedWaiting } = rest;
      return {
        ...(settled ? rest : stoppedWaiting),
        phase: settled ? "ready" : "failed",
        error: event.permission
          ? { message: event.message, permission: event.permission }
          : { message: event.message },
      };
    }
  }
};

const stopMessage = (exit: Exit) =>
  exit.status
    ? `The dictation program stopped (${exit.status}).`
    : "The dictation program stopped.";

export const stopped = (
  { live: _live, permission: _permission, ...status }: Status,
  exit: Exit,
): Status => ({
  ...status,
  phase: "failed",
  error: { message: stopMessage(exit) },
  log: { lines: exit.lines ?? [], ...(exit.log ? { file: exit.log } : {}) },
});
