import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

declare global {
  interface Window {
    speechifyWindow: string;
    speechifyVersion: string;
    speechifyName: string;
    speechifyPage: (page: number | null) => Promise<string>;
    speechifyDownload: (version: string) => Promise<void>;
    speechifyInstall: (version: string) => Promise<void>;
    speechifySend: (line: string) => Promise<void>;
    speechifyBarRequests: Array<boolean>;
    speechifyOpened: Array<string>;
    speechifyShown: number;
    speechifyExited: unknown;
    speechifyLine: (line: string) => Promise<void>;
    speechifyExit: (exit: unknown) => Promise<void>;
  }
}

window.speechifyBarRequests = [];
window.speechifyOpened = [];
window.speechifyShown = 0;
window.speechifyExited ??= null;

mockWindows(window.speechifyWindow);

mockIPC(
  (command, args) => {
    if (command === "plugin:app|version") return window.speechifyVersion;
    if (command === "plugin:app|name") {
      if (window.speechifyName === "") throw new Error("the shell did not give its name");
      return window.speechifyName;
    }
    if (command === "release_page")
      return window.speechifyPage((args as { page: number | null }).page);
    if (command === "download_update")
      return window.speechifyDownload((args as { version: string }).version);
    if (command === "install_update")
      return window.speechifyInstall((args as { version: string }).version);
    if (command === "set_bar")
      return void window.speechifyBarRequests.push((args as { visible: boolean }).visible);
    if (command === "open_permission_settings")
      return void window.speechifyOpened.push((args as { permission: string }).permission);
    if (command === "show_window") return void window.speechifyShown++;
    if (command === "sidecar_exit") return window.speechifyExited;
    if (command === "send") return window.speechifySend((args as { line: string }).line);
    throw new Error(`the shell has no command ${command}`);
  },
  { shouldMockEvents: true },
);

window.speechifyLine = (line) => emit("sidecar://line", line);
window.speechifyExit = (exit) => {
  window.speechifyExited = exit;
  return emit("sidecar://exit", exit);
};
