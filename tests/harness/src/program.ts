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
export {
  type KeyEvent,
  Keys,
  Microphone,
  Models,
  Paste,
  Permissions,
  Recognizer,
} from "@speechify/contracts";
export { referenceModel } from "@speechify/dictation/models";
export { TextPipeline } from "@speechify/dictation/text";
export { UserDataIn, UnfinishedIn } from "@speechify/user-data";
