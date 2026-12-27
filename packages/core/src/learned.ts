import { Effect, Schema } from "effect";
import type { Term } from "./text/terms.ts";

export const Learned = Schema.Struct({
  heard: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
  written: Schema.String,
  at: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  removed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
});
export type Learned = typeof Learned.Type;

export const LearnedTable = Schema.Struct({
  entries: Schema.Array(Learned).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});

export interface DeviceTable {
  readonly device: string;
  readonly entries: ReadonlyArray<Learned>;
}

const keyOf = ({ heard, written }: Learned) =>
  (heard.trim() === "" ? written : heard).split(/\s+/u).filter(Boolean).join(" ").toLowerCase();

interface Ranked {
  readonly at: number;
  readonly device: string;
  readonly entry: Learned;
}

const outranks = (next: Ranked, best: Ranked | undefined) =>
  best === undefined || next.at > best.at || (next.at === best.at && next.device > best.device);

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const mergeLearned = (tables: ReadonlyArray<DeviceTable>): ReadonlyArray<Term> => {
  const winners = new Map<string, Ranked>();
  for (const { device, entries } of tables)
    for (const entry of entries) {
      const next = { at: entry.at, device, entry };
      if (outranks(next, winners.get(keyOf(entry)))) winners.set(keyOf(entry), next);
    }
  const terms = new Map<string, Array<string>>();
  const kept = [...winners.entries()]
    .toSorted(([a], [b]) => byText(a, b))
    .map(([, { entry }]) => entry)
    .filter((entry) => !entry.removed);
  for (const { heard, written } of kept) {
    const forms = terms.get(written) ?? [];
    if (heard.trim() !== "") forms.push(heard);
    terms.set(written, forms);
  }
  return [...terms.entries()]
    .toSorted(([a], [b]) => byText(a, b))
    .map(([written, heard]) => ({ written, heard }));
};
