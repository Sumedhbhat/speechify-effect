import { Layer } from "effect";
import { KeysLive } from "./keys.ts";
import { MicrophoneLive } from "./microphone.ts";
import { PasteLive } from "./paste.ts";

export const Desktop = Layer.mergeAll(KeysLive, MicrophoneLive, PasteLive);

export { KeysLive, MicrophoneLive, PasteLive };
export { ChatLive } from "./chat.ts";
export { LibraryIn } from "./library.ts";
export { ModelsIn } from "./models.ts";
export { UnfinishedIn } from "./unfinished.ts";
