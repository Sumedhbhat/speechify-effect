import { Layer } from "effect";
import { KeysLive } from "./keys.ts";
import { MicrophoneLive } from "./microphone.ts";
import { PasteLive } from "./paste.ts";
import { TerminalLive } from "./terminal.ts";

export const Desktop = Layer.mergeAll(KeysLive, MicrophoneLive, PasteLive, TerminalLive);

export { KeysLive, MicrophoneLive, PasteLive, TerminalLive };
