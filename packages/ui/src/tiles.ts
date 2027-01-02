import type { Entry } from "@speechify/protocol";

export interface Tile {
  readonly label: string;
  readonly value: number;
}

const startOfDay = (now: number) => {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

const sum = (entries: ReadonlyArray<Entry>) =>
  entries.reduce((total, entry) => total + entry.words, 0);

export const tilesFor = (entries: ReadonlyArray<Entry>, now: number): ReadonlyArray<Tile> => {
  const today = entries.filter((entry) => entry.at >= startOfDay(now));
  const words = sum(entries);
  return [
    { label: "Dictations today", value: today.length },
    { label: "Words today", value: sum(today) },
    { label: "Dictations", value: entries.length },
    { label: "Words", value: words },
    {
      label: "Average words",
      value: entries.length === 0 ? 0 : Math.round(words / entries.length),
    },
    { label: "Longest", value: Math.max(0, ...entries.map((entry) => entry.words)) },
  ];
};
