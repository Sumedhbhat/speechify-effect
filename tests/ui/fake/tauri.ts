import { defaultSettings, type Entry, type Message, type Settings } from "@speechify/core";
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
    speechifyHistory: Array<Entry>;
    speechifySavedSettings: Array<Settings>;
  }
}

window.speechifyBarRequests = [];

const replayReleased = new Promise<void>((release) => {
  window.speechifyReleaseReplay = release;
});

const say = (message: Message) => emit("sidecar://line", JSON.stringify(message));

const answerReplay = async (id: string) => {
  const announced =
    window.speechifySnapshot._tag === "Snapshot"
      ? window.speechifySnapshot.events.find((event) => event._tag === "SettingsChanged")
      : undefined;
  if (announced?._tag === "SettingsChanged") currentSettings = announced.settings;
  if (window.speechifyHoldReplay) await replayReleased;
  await say({ ...window.speechifySnapshot, id } as Message);
};

let currentSettings: Settings = defaultSettings;

const saveChanges = async (id: string, changes: Partial<Settings>) => {
  currentSettings = { ...currentSettings, ...changes };
  window.speechifySavedSettings.push(currentSettings);
  const seq = 1_000 + window.speechifySavedSettings.length;
  await say({
    _tag: "Numbered",
    seq,
    event: { _tag: "SettingsChanged", settings: currentSettings },
  });
  await say({ _tag: "Answer", id });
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
    if (sent._tag === "History")
      void say({ _tag: "History", id: sent.id, entries: window.speechifyHistory });
    if (sent._tag === "ChangeSettings") void saveChanges(sent.id, sent.changes);
  },
  { shouldMockEvents: true },
);

window.speechifySay = say;
window.speechifyExit = () => emit("sidecar://exit", 1);
