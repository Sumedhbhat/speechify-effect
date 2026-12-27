import { Schema } from "effect";
import { Permission, PermissionState } from "./errors.ts";
import { Entry, Settings, SettingsChanges } from "./library.ts";
import { Term, Vocabulary } from "./text/terms.ts";
import { Timing } from "./timing.ts";
import { Transcript } from "./transcript.ts";

export const Event = Schema.TaggedUnion({
  PermissionsChanged: { permissions: Schema.Array(PermissionState) },
  Downloading: { received: Schema.Number, total: Schema.Number },
  Loading: {},
  Ready: {},
  KeysLost: { message: Schema.String },
  KeysHeard: {},
  Pending: { dictations: Schema.Int },
  Level: { level: Schema.Number, dictation: Schema.Int },
  RecordingEnded: { dictation: Schema.Int },
  Heard: { text: Transcript, dictation: Schema.Int },
  Polishing: { dictation: Schema.Int },
  Finished: { text: Schema.String, dictation: Schema.Int },
  Unpolished: { reason: Schema.String, dictation: Schema.Int },
  Timed: { timing: Timing, dictation: Schema.Int },
  Cancelled: { dictation: Schema.Int },
  Failed: { message: Schema.String, permission: Schema.optionalKey(Permission) },
  SettingsChanged: { settings: Settings },
  VocabularyChanged: { terms: Vocabulary },
  HistorySaved: {},
});
export type Event = typeof Event.Type;

export const Command = Schema.TaggedUnion({
  Replay: { id: Schema.String },
  History: { id: Schema.String },
  ChangeSettings: { id: Schema.String, changes: SettingsChanges },
  AddTerm: { id: Schema.String, term: Term },
  RemoveTerm: { id: Schema.String, written: Schema.String },
  AskPermission: { id: Schema.String, permission: Permission },
});
export type Command = typeof Command.Type;

export const Message = Schema.TaggedUnion({
  Numbered: { seq: Schema.Int, event: Event },
  Snapshot: { id: Schema.String, seq: Schema.Int, events: Schema.Array(Event) },
  History: { id: Schema.String, entries: Schema.Array(Entry) },
  Answer: { id: Schema.String, error: Schema.optionalKey(Schema.String) },
});
export type Message = typeof Message.Type;

export const MessageLine = Schema.fromJsonString(Message);
export const CommandLine = Schema.fromJsonString(Command);
