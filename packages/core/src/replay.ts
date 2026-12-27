import type { Permission, PermissionState } from "./errors.ts";
import type { Event, Message } from "./events.ts";

export interface Remembered {
  readonly seq: number;
  readonly status?: Event;
  readonly permissions?: Extract<Event, { _tag: "PermissionsChanged" }>;
  readonly keysLost?: Event;
  readonly pending?: Event;
  readonly live?: Extract<Event, { _tag: "Heard" }>;
  readonly polishing?: Event;
  readonly finished?: Event;
  readonly notice?: Event;
  readonly timing?: Event;
  readonly failure?: Extract<Event, { _tag: "Failed" }>;
  readonly settings?: Event;
  readonly vocabulary?: Event;
}

export const nowAllowed = (
  permissions: ReadonlyArray<PermissionState>,
  needed: Permission | undefined,
) => permissions.some(({ permission, allowed }) => allowed && permission === needed);

export const nothingRemembered: Remembered = { seq: 0 };

const endDictation = (remembered: Remembered, dictation: number): Remembered => {
  if (remembered.live !== undefined && remembered.live.dictation > dictation) return remembered;
  const { live: _live, polishing: _polishing, failure: _failure, ...rest } = remembered;
  return rest;
};

export const remember = (previous: Remembered, event: Event): Remembered => {
  const remembered = { ...previous, seq: previous.seq + 1 };
  switch (event._tag) {
    case "Heard": {
      const { notice: _notice, failure: _failure, ...rest } = remembered;
      return { ...rest, live: event };
    }
    case "Polishing":
      return { ...remembered, polishing: event };
    case "Cancelled":
      return endDictation(remembered, event.dictation);
    case "Finished": {
      const { timing: _timing, ...rest } = endDictation(remembered, event.dictation);
      return { ...rest, finished: event };
    }
    case "Timed":
      return remembered.finished?._tag === "Finished" &&
        remembered.finished.dictation === event.dictation
        ? { ...remembered, timing: event }
        : remembered;
    case "Unpolished":
      return { ...remembered, notice: event };
    case "SettingsChanged":
      return { ...remembered, settings: event };
    case "VocabularyChanged":
      return { ...remembered, vocabulary: event };
    case "HistorySaved":
    case "Level":
    case "RecordingEnded":
      return remembered;
    case "PermissionsChanged": {
      const { failure, ...rest } = remembered;
      const fixed = nowAllowed(event.permissions, failure?.permission);
      return { ...rest, ...(failure && !fixed ? { failure } : {}), permissions: event };
    }
    case "KeysHeard": {
      const { keysLost: _keysLost, ...rest } = remembered;
      return rest;
    }
    case "Pending":
      return { ...remembered, pending: event };
    case "KeysLost":
      return { ...remembered, keysLost: event };
    case "Failed": {
      const { live: _live, polishing: _polishing, ...rest } = remembered;
      return rest.status?._tag === "Ready"
        ? { ...rest, failure: event }
        : { ...rest, status: event };
    }
    default:
      return { ...remembered, status: event };
  }
};

export const snapshot = (
  id: string,
  {
    seq,
    settings,
    vocabulary,
    status,
    permissions,
    keysLost,
    pending,
    live,
    polishing,
    finished,
    notice,
    timing,
    failure,
  }: Remembered,
): Message => ({
  _tag: "Snapshot",
  id,
  seq,
  events: [
    settings,
    vocabulary,
    finished,
    notice,
    timing,
    permissions,
    status,
    live,
    polishing,
    failure,
    pending,
    keysLost,
  ].filter((event) => event !== undefined),
});
