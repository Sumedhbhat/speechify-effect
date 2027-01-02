import { Clock, Context, Effect, Layer, Ref } from "effect";
import {
  defaultSettings,
  type Entry,
  type Settings,
  type SettingsChanges,
  type PlatformError,
  type Term,
} from "@speechify/protocol";
import { addTerm, removeTerm } from "./vocabulary.ts";

const entryFor = (text: string, at: number): Entry => ({
  text,
  at,
  words: text.split(/\s+/).filter((word) => word !== "").length,
});

interface Storage {
  readonly settings: Effect.Effect<Settings>;
  readonly setSettings: (settings: Settings) => Effect.Effect<void, PlatformError>;
  readonly record: (entry: Entry, recording?: string) => Effect.Effect<void, PlatformError>;
  readonly hasRecorded: (recording: string) => Effect.Effect<boolean, PlatformError>;
  readonly history: (newest: number) => Effect.Effect<ReadonlyArray<Entry>, PlatformError>;
  readonly vocabulary: Effect.Effect<ReadonlyArray<Term>>;
  readonly setVocabulary: (terms: ReadonlyArray<Term>) => Effect.Effect<void, PlatformError>;
}

export const userData = (store: Storage) => {
  const changeSettings = (changes: SettingsChanges) =>
    Effect.gen(function* () {
      const settings = { ...(yield* store.settings), ...changes };
      yield* store.setSettings(settings);
      return settings;
    });

  const edit = (change: (terms: ReadonlyArray<Term>) => ReadonlyArray<Term>) =>
    Effect.gen(function* () {
      const terms = change(yield* store.vocabulary);
      yield* store.setVocabulary(terms);
      return terms;
    });

  return {
    settings: store.settings,
    changeSettings,
    vocabulary: store.vocabulary,
    addTerm: (term: Term) => edit((terms) => addTerm(terms, term)),
    removeTerm: (written: string) => edit((terms) => removeTerm(terms, written)),
    history: store.history,
    hasRecorded: store.hasRecorded,
    record: (text: string, recording?: string) =>
      Effect.flatMap(Clock.currentTimeMillis, (at) => store.record(entryFor(text, at), recording)),
  };
};

export class UserData extends Context.Service<UserData, ReturnType<typeof userData>>()(
  "@speechify/user-data/UserData",
) {}

export const inMemoryUserData = Layer.effect(
  UserData,
  Effect.gen(function* () {
    const settings = yield* Ref.make(defaultSettings);
    const entries = yield* Ref.make<ReadonlyArray<Entry>>([]);
    const recordings = yield* Ref.make<ReadonlySet<string>>(new Set());
    const terms = yield* Ref.make<ReadonlyArray<Term>>([]);
    return userData({
      settings: Ref.get(settings),
      setSettings: (next: Settings) => Ref.set(settings, next),
      record: (entry: Entry, recording?: string) =>
        Effect.andThen(
          Ref.update(entries, (all) => [entry, ...all]),
          Ref.update(recordings, (all) => (recording ? new Set([...all, recording]) : all)),
        ),
      hasRecorded: (recording: string) =>
        Effect.map(Ref.get(recordings), (all) => all.has(recording)),
      history: (newest: number) => Effect.map(Ref.get(entries), (all) => all.slice(0, newest)),
      vocabulary: Ref.get(terms),
      setVocabulary: (next: ReadonlyArray<Term>) => Ref.set(terms, next),
    });
  }),
);
