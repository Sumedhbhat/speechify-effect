import { Context, Effect, Layer, Ref, Schema } from "effect";
import type { PlatformError } from "./errors.ts";
import { sampleRate } from "./recognizer.ts";
import { Channel } from "./updates.ts";
import { resolveTerms, type Term } from "./text/terms.ts";

const defaulted = <A>(schema: Schema.Codec<A, A>, value: A) =>
  schema.pipe(Schema.withDecodingDefaultKey(Effect.succeed(value)));

export const Key = Schema.Literals(["RightShift", "RightAlt", "RightControl"]);
export type Key = typeof Key.Type;

export const Settings = Schema.Struct({
  channel: Schema.optionalKey(Channel),
  cleanup: defaulted(Schema.Boolean, true),
  bar: defaulted(Schema.Boolean, true),
  key: defaulted(Key, "RightShift"),
  handsFree: defaulted(Schema.Boolean, false),
  polish: defaulted(Schema.Boolean, false),
  polishUrl: defaulted(Schema.String, "http://127.0.0.1:11434"),
  polishModel: defaulted(Schema.String, "gemma3:4b"),
  keepRecordings: defaulted(Schema.Boolean, true),
  learnedWords: defaulted(Schema.Boolean, false),
});
export type Settings = typeof Settings.Type;

export const defaultSettings: Settings = Schema.decodeSync(Settings)({});

export const historyShown = 200;

export const SettingsChanges = Schema.Struct({
  channel: Schema.optionalKey(Channel),
  cleanup: Schema.optionalKey(Schema.Boolean),
  bar: Schema.optionalKey(Schema.Boolean),
  key: Schema.optionalKey(Key),
  handsFree: Schema.optionalKey(Schema.Boolean),
  polish: Schema.optionalKey(Schema.Boolean),
  polishUrl: Schema.optionalKey(Schema.String),
  polishModel: Schema.optionalKey(Schema.String),
  keepRecordings: Schema.optionalKey(Schema.Boolean),
  learnedWords: Schema.optionalKey(Schema.Boolean),
});
export type SettingsChanges = typeof SettingsChanges.Type;

const latestDate = 8.64e15;

export const Entry = Schema.Struct({
  text: Schema.String,
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: latestDate })),
  words: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type Entry = typeof Entry.Type;

export const entryFor = (text: string, at: number): Entry => ({
  text,
  at,
  words: text.split(/\s+/).filter((word) => word !== "").length,
});

export const Saved = Schema.Struct({
  ...Entry.fields,
  recording: Schema.optionalKey(Schema.String),
  raw: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
  ms: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  audio: Schema.optionalKey(Schema.String),
});
export type Saved = typeof Saved.Type;

export const flacName = (recording: string) => `${recording}.flac`;

export const millisOf = (samples: number) => Math.floor((samples * 1000) / sampleRate);

export class Library extends Context.Service<
  Library,
  {
    readonly settings: Effect.Effect<Settings>;
    readonly setSettings: (settings: Settings) => Effect.Effect<void, PlatformError>;
    readonly record: (saved: Saved) => Effect.Effect<void, PlatformError>;
    readonly keepRecording: (
      name: string,
      audio: Float32Array,
    ) => Effect.Effect<void, PlatformError>;
    readonly hasRecorded: (recording: string) => Effect.Effect<boolean, PlatformError>;
    readonly history: (newest: number) => Effect.Effect<ReadonlyArray<Entry>, PlatformError>;
    readonly vocabulary: Effect.Effect<ReadonlyArray<Term>>;
    readonly setVocabulary: (terms: ReadonlyArray<Term>) => Effect.Effect<void, PlatformError>;
    readonly learned: Effect.Effect<ReadonlyArray<Term>>;
  }
>()("@speechify/core/Library") {}

export const changeSettings = (changes: SettingsChanges) =>
  Effect.gen(function* () {
    const library = yield* Library;
    const settings = { ...(yield* library.settings), ...changes };
    yield* library.setSettings(settings);
    return settings;
  });

export const wordsFor = (settings: Settings) =>
  Effect.gen(function* () {
    const library = yield* Library;
    const yours = yield* library.vocabulary;
    if (!settings.learnedWords) return yours;
    return resolveTerms([...(yield* library.learned), ...yours]);
  });

export const changeVocabulary = (change: (terms: ReadonlyArray<Term>) => ReadonlyArray<Term>) =>
  Effect.gen(function* () {
    const library = yield* Library;
    const terms = resolveTerms(change(yield* library.vocabulary));
    yield* library.setVocabulary(terms);
    return terms;
  });

export const inMemoryLibrary = Layer.effect(
  Library,
  Effect.gen(function* () {
    const settings = yield* Ref.make(defaultSettings);
    const entries = yield* Ref.make<ReadonlyArray<Entry>>([]);
    const recordings = yield* Ref.make<ReadonlySet<string>>(new Set());
    const terms = yield* Ref.make<ReadonlyArray<Term>>([]);
    return {
      settings: Ref.get(settings),
      setSettings: (next: Settings) => Ref.set(settings, next),
      record: ({ recording, ...saved }: Saved) =>
        Effect.andThen(
          Ref.update(entries, (all) => [saved, ...all]),
          Ref.update(recordings, (all) => (recording ? new Set([...all, recording]) : all)),
        ),
      keepRecording: () => Effect.void,
      hasRecorded: (recording: string) =>
        Effect.map(Ref.get(recordings), (all) => all.has(recording)),
      history: (newest: number) => Effect.map(Ref.get(entries), (all) => all.slice(0, newest)),
      vocabulary: Ref.get(terms),
      setVocabulary: (next: ReadonlyArray<Term>) => Ref.set(terms, resolveTerms(next)),
      learned: Effect.succeed([]),
    };
  }),
);
