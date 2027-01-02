import { Effect, Schema } from "effect";

export const Channel = Schema.Literals(["Stable", "Nightly", "Preview"]);
export type Channel = typeof Channel.Type;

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
});
export type SettingsChanges = typeof SettingsChanges.Type;

const latestDate = 8.64e15;

export const Entry = Schema.Struct({
  text: Schema.String,
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: latestDate })),
  words: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type Entry = typeof Entry.Type;

export const Term = Schema.Struct({
  written: Schema.String,
  heard: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
export type Term = typeof Term.Type;

export const Vocabulary = Schema.Array(Term);
