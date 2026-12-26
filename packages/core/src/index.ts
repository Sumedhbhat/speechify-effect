export { describe, type DictationError, PlatformError, RecognizerError } from "./errors.ts";
export type { Event } from "./events.ts";
export {
  Feedback,
  Keys,
  Microphone,
  Paste,
  type Recording,
  type ShortcutEvent,
} from "./platform.ts";
export { Recognizer, sampleRate } from "./recognizer.ts";
export { run } from "./run.ts";
export { fullText, type Transcript } from "./transcript.ts";
