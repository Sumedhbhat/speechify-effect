import {
  type Event,
  nowAllowed,
  type Permission,
  type PermissionState,
  type Settings,
  type Term,
  type Timing,
  type Transcript,
} from "@speechify/protocol";

export type Phase =
  | "starting"
  | "downloading"
  | "loading"
  | "ready"
  | "listening"
  | "polishing"
  | "failed";

export interface Status {
  readonly phase: Phase;
  readonly progress?: number;
  readonly live?: Transcript;
  readonly dictation?: number;
  readonly recording?: number;
  readonly recorded: number;
  readonly last?: string;
  readonly error?: Problem;
  readonly notice?: string;
  readonly timing?: Timing;
  readonly finishedDictation?: number;
  readonly settings?: Settings;
  readonly terms?: ReadonlyArray<Term>;
  readonly saved: number;
  readonly pending: number;
  readonly permissions?: ReadonlyArray<PermissionState>;
  readonly keysLost?: string;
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

export const initial: Status = { phase: "starting", saved: 0, pending: 0, recorded: 0 };

const cannotHear = "Speechify can’t hear the dictation key.";
const keepsTrying = "It keeps trying; if this stays, quit Speechify and open it again.";

const settledPhases: ReadonlyArray<Phase> = ["ready", "listening", "polishing"];

const later = (status: Status, dictation: number) =>
  status.dictation !== undefined && status.dictation > dictation;

const recordingStarted = (status: Status, dictation: number): Status =>
  dictation <= Math.max(status.recorded, status.recording ?? 0)
    ? status
    : { ...status, recording: dictation };

const recordingEnded = ({ recording, ...status }: Status, dictation: number): Status => ({
  ...status,
  recorded: Math.max(status.recorded, dictation),
  ...(recording !== undefined && recording > dictation ? { recording } : {}),
});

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

const heardAgain = ({ keysLost: _keysLost, ...status }: Status): Status => status;

const ready = (status: Status): Status => {
  if (settledPhases.includes(status.phase)) return status;
  const { error: _error, ...rest } = status;
  return { ...rest, phase: "ready" };
};

const permissionsChanged = (
  { error, ...status }: Status,
  permissions: ReadonlyArray<PermissionState>,
): Status => {
  const kept = error && !(status.phase === "ready" && nowAllowed(permissions, error.permission));
  return { ...status, ...(kept ? { error } : {}), permissions };
};

export const waitingFor = ({ permissions = [] }: Status) =>
  permissions.filter(({ allowed }) => !allowed).map(({ permission }) => permission);

export const next = (status: Status, event: Event): Status => {
  const { live: _live, dictation: _dictation, error: _error, notice: _notice, ...rest } = status;
  if (event._tag === "Level") return recordingStarted(status, event.dictation);
  if (event._tag === "RecordingEnded") return recordingEnded(status, event.dictation);
  if (event._tag === "SettingsChanged") return { ...status, settings: event.settings };
  if (event._tag === "VocabularyChanged") return { ...status, terms: event.terms };
  if (event._tag === "PermissionsChanged") return permissionsChanged(status, event.permissions);
  if (event._tag === "KeysLost") return { ...status, keysLost: event.message };
  if (event._tag === "KeysHeard") return heardAgain(status);
  if (event._tag === "Pending") return { ...status, pending: event.dictations };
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
    case "Loading":
      return { ...rest, phase: "loading" };
    case "Ready":
      return ready(status);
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
      return {
        ...rest,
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
  {
    live: _live,
    recording: _recording,
    permissions: _permissions,
    keysLost: _keysLost,
    ...status
  }: Status,
  exit: Exit,
): Status => ({
  ...status,
  pending: 0,
  phase: "failed",
  error: { message: stopMessage(exit) },
  log: { lines: exit.lines ?? [], ...(exit.log ? { file: exit.log } : {}) },
});

export const problems = ({ keysLost, error }: Status): ReadonlyArray<Problem> => [
  ...(keysLost === undefined ? [] : [{ message: `${cannotHear} ${keysLost} ${keepsTrying}` }]),
  ...(error ? [error] : []),
];

export const dictating = ({ pending }: Status) => pending > 0;

export const unheard = ({ keysLost, phase }: Status) =>
  keysLost !== undefined && (phase === "ready" || phase === "loading");
