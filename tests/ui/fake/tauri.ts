import type { Message } from "@speechify/core";
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

declare global {
  interface Window {
    speechifySnapshot: Message;
    speechifyHoldReplay?: boolean;
    speechifyReleaseReplay: () => void;
    speechifySay: (message: Message) => Promise<void>;
    speechifyExit: () => Promise<void>;
    speechifyWindow?: string;
    speechifyBarRequests: Array<boolean>;
  }
}

window.speechifyBarRequests = [];

const replayReleased = new Promise<void>((release) => {
  window.speechifyReleaseReplay = release;
});

const say = (message: Message) => emit("sidecar://line", JSON.stringify(message));

const answerReplay = async (id: string) => {
  if (window.speechifyHoldReplay) await replayReleased;
  await say({ ...window.speechifySnapshot, id } as Message);
};

mockWindows(window.speechifyWindow ?? "main");

mockIPC(
  (command, args) => {
    if (command === "plugin:app|version") return "0.1.0-test";
    if (command === "set_bar")
      return void window.speechifyBarRequests.push((args as { visible: boolean }).visible);
    if (command !== "send") throw new Error(`the fake Tauri has no command ${command}`);
    const { line } = args as { line: string };
    const sent = JSON.parse(line);
    if (sent._tag === "Replay") void answerReplay(sent.id);
  },
  { shouldMockEvents: true },
);

window.speechifySay = say;
window.speechifyExit = () => emit("sidecar://exit", 1);
