import { Context, Effect, Layer, Ref, Schema } from "effect";
import type { PlatformError } from "./errors.ts";

const defaulted = <A>(schema: Schema.Codec<A, A>, value: A) =>
  schema.pipe(Schema.withDecodingDefaultKey(Effect.succeed(value)));

export const Key = Schema.Literals(["RightShift", "RightAlt", "RightControl"]);
export type Key = typeof Key.Type;

export const Settings = Schema.Struct({
  cleanup: defaulted(Schema.Boolean, true),
  bar: defaulted(Schema.Boolean, true),
  key: defaulted(Key, "RightShift"),
  handsFree: defaulted(Schema.Boolean, false),
});
export type Settings = typeof Settings.Type;

export const defaultSettings: Settings = Schema.decodeSync(Settings)({});

export const historyShown = 200;

export const SettingsChanges = Schema.Struct({
  cleanup: Schema.optionalKey(Schema.Boolean),
  bar: Schema.optionalKey(Schema.Boolean),
  key: Schema.optionalKey(Key),
  handsFree: Schema.optionalKey(Schema.Boolean),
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

export class Library extends Context.Service<
  Library,
  {
    readonly settings: Effect.Effect<Settings>;
    readonly setSettings: (settings: Settings) => Effect.Effect<void, PlatformError>;
    readonly record: (entry: Entry) => Effect.Effect<void, PlatformError>;
    readonly history: (newest: number) => Effect.Effect<ReadonlyArray<Entry>, PlatformError>;
  }
>()("@speechify/core/Library") {}

export const inMemoryLibrary = Layer.effect(
  Library,
  Effect.gen(function* () {
    const settings = yield* Ref.make(defaultSettings);
    const entries = yield* Ref.make<ReadonlyArray<Entry>>([]);
    return {
      settings: Ref.get(settings),
      setSettings: (next: Settings) => Ref.set(settings, next),
      record: (entry: Entry) => Ref.update(entries, (all) => [entry, ...all]),
      history: (newest: number) => Effect.map(Ref.get(entries), (all) => all.slice(0, newest)),
    };
  }),
);
