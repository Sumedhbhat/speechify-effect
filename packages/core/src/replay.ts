import type { Event, Message } from "./events.ts";

export interface Remembered {
  readonly seq: number;
  readonly status?: Event;
  readonly permission?: Event;
  readonly live?: Extract<Event, { _tag: "Heard" }>;
  readonly polishing?: Event;
  readonly finished?: Event;
  readonly notice?: Event;
  readonly timing?: Event;
  readonly failure?: Event;
  readonly settings?: Event;
  readonly vocabulary?: Event;
}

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
      return remembered;
    case "NeedsPermission":
      return { ...remembered, permission: event, status: event };
    case "Ready": {
      const { permission: _permission, ...rest } = remembered;
      return { ...rest, status: event };
    }
    case "Failed": {
      if (remembered.status?._tag === "Ready") return { ...remembered, failure: event };
      const { permission: _permission, ...rest } = remembered;
      return { ...rest, status: event };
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
    permission,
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
    permission === status ? undefined : permission,
    status,
    live,
    polishing,
    failure,
  ].filter((event) => event !== undefined),
});
