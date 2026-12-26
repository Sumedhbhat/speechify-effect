import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

declare global {
  interface Window {
    speechifyWindow: string;
    speechifyVersion: string;
    speechifyPage: (page: number | null) => Promise<string>;
    speechifyDownload: (version: string) => Promise<void>;
    speechifyInstall: (version: string) => Promise<void>;
    speechifySend: (line: string) => Promise<void>;
    speechifyBarRequests: Array<boolean>;
    speechifyLine: (line: string) => Promise<void>;
    speechifyExit: (code: number | null) => Promise<void>;
  }
}

window.speechifyBarRequests = [];

mockWindows(window.speechifyWindow);

mockIPC(
  (command, args) => {
    if (command === "plugin:app|version") return window.speechifyVersion;
    if (command === "release_page")
      return window.speechifyPage((args as { page: number | null }).page);
    if (command === "download_update")
      return window.speechifyDownload((args as { version: string }).version);
    if (command === "install_update")
      return window.speechifyInstall((args as { version: string }).version);
    if (command === "set_bar")
      return void window.speechifyBarRequests.push((args as { visible: boolean }).visible);
    if (command === "send") return window.speechifySend((args as { line: string }).line);
    throw new Error(`the shell has no command ${command}`);
  },
  { shouldMockEvents: true },
);

window.speechifyLine = (line) => emit("sidecar://line", line);
window.speechifyExit = (code) => emit("sidecar://exit", code);
