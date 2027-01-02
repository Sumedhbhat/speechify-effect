// The performance runner supplies the same harness to both revisions.
// Keep the workspace bindings that differ across revisions here.
export {
  type Command,
  CommandLine,
  type Event,
  type Key,
  type Message,
  MessageLine,
  type Permission,
  PlatformError,
} from "@speechify/protocol";
export { Recognizer } from "@speechify/dictation/recognizer";
export { Models, referenceModel } from "@speechify/dictation/models";
export { TextPipeline } from "@speechify/dictation/text";
export { type KeyEvent, Keys, Permissions } from "@speechify/shortcuts";
export { Microphone, Paste } from "@speechify/os/services";
export { UserDataIn, UnfinishedIn } from "@speechify/user-data";
