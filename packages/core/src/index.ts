export {
  Chat,
  type ModelServer,
  refusalFor,
  serverAddress,
  shownAddress,
  speaksOpenAi,
} from "./chat.ts";
export {
  describe,
  type DictationError,
  PlatformError,
  RecognizerError,
  TextProblem,
} from "./errors.ts";
export { Command, CommandLine, Event, Message, MessageLine } from "./events.ts";
export {
  changeSettings,
  changeVocabulary,
  defaultSettings,
  Entry,
  entryFor,
  historyShown,
  inMemoryLibrary,
  flacName,
  Key,
  Library,
  millisOf,
  Saved,
  Settings,
  SettingsChanges,
  wordsFor,
} from "./library.ts";
export { type DeviceTable, Learned, LearnedTable, mergeLearned } from "./learned.ts";
export { Recordings, type Unconverted } from "./recordings.ts";
export { type ModelFile, Models, type Progress, referenceModel } from "./models.ts";
export { Feedback, type KeyEvent, Keys, Microphone, Paste, type Recording } from "./platform.ts";
export { Recognizer, type Reserved, sampleRate, type Streaming } from "./recognizer.ts";
export { nothingRemembered, remember, type Remembered, snapshot } from "./replay.ts";
export { run } from "./run.ts";
export { start } from "./start.ts";
export {
  type Cleaned,
  type NamedStage,
  rule,
  ruleStages,
  type TextChoices,
  TextPipeline,
  type TextStage,
} from "./text/pipeline.ts";
export { addTerm, removeTerm, resolveTerms, Term, Vocabulary } from "./text/terms.ts";
export { Timing, timingTracer } from "./timing.ts";
export { fullText, Transcript } from "./transcript.ts";
export { type Kept, keptNowhere, type LeftOver, Unfinished } from "./unfinished.ts";
export { Channel, installedChannel, type Release, releases, update, Updater } from "./updates.ts";
