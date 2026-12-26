import type { Event, Message } from "./events.ts";

export interface Remembered {
  readonly seq: number;
  readonly status?: Event;
  readonly live?: Event;
  readonly finished?: Event;
  readonly failure?: Event;
  readonly settings?: Event;
  readonly vocabulary?: Event;
}

export const nothingRemembered: Remembered = { seq: 0 };

const afterDictation = ({ live: _live, failure: _failure, ...rest }: Remembered): Remembered =>
  rest;

export const remember = (previous: Remembered, event: Event): Remembered => {
  const remembered = { ...previous, seq: previous.seq + 1 };
  switch (event._tag) {
    case "Heard":
      return { ...afterDictation(remembered), live: event };
    case "Cancelled":
      return afterDictation(remembered);
    case "SettingsChanged":
      return { ...remembered, settings: event };
    case "VocabularyChanged":
      return { ...remembered, vocabulary: event };
    case "HistorySaved":
      return remembered;
    case "Finished":
      return { ...afterDictation(remembered), finished: event };
    case "Failed":
      return remembered.status?._tag === "Ready"
        ? { ...afterDictation(remembered), failure: event }
        : { ...remembered, status: event };
    default:
      return { ...remembered, status: event };
  }
};

export const snapshot = (
  id: string,
  { seq, settings, vocabulary, status, live, finished, failure }: Remembered,
): Message => ({
  _tag: "Snapshot",
  id,
  seq,
  events: [settings, vocabulary, finished, status, live, failure].filter(
    (event) => event !== undefined,
  ),
});
