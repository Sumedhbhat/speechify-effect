# Speechify

Hold Right Shift (or the key you pick) and speak, or double-tap it to dictate hands-free. A local streaming speech model transcribes while you talk, a small bar near the bottom of the screen shows how loud you are, and when you release the key the text is pasted into the focused app, with the model listening for the names and terms in your word list. Optionally, a local language model (Ollama by default) polishes the text before it is pasted.

[How Speechify starts](docs/structure.md) maps the windows and dictation engine. The [feature index](AGENTS.md) pairs each change with its source files and tests. [Design](docs/design.md) explains the architecture in depth.

## Install

Download the installer for your system from the [latest release](https://github.com/Sumedhbhat/speechify-effect/releases/latest), or a nightly or branch preview from the [releases page](https://github.com/Sumedhbhat/speechify-effect/releases). Use **Settings → Updates** to [switch channels or choose a preview](docs/releases.md).

On Linux, install the `.deb` with `sudo apt install ./Speechify-Effect-<version>-linux-amd64.deb`, so `apt` also installs the libraries it needs.

## Run it from source

[CONTRIBUTING.md](CONTRIBUTING.md) is the setup guide: what to install on Linux, macOS and Windows, how to run Speechify, and how to check a change.

## Layout

An [Nx](https://nx.dev) workspace over Bun workspaces.

| Project                     | Directory                  | What it is                                                               |
| --------------------------- | -------------------------- | ------------------------------------------------------------------------ |
| `@speechify/shortcuts`      | `packages/shortcuts/`      | Key gestures, access checks and listener recovery                        |
| `@speechify/dictation`      | `packages/dictation/`      | Live or recorded speech to text, cleanup and polishing                   |
| `@speechify/user-data`      | `packages/user-data/`      | Settings, vocabulary, history and unfinished audio                       |
| `@speechify/contracts`      | `packages/contracts/`      | Interfaces shared by the application, features and native adapters       |
| `@speechify/words`          | `packages/words/`          | Word parsing and vocabulary normalization                                |
| `@speechify/protocol`       | `packages/protocol/`       | Commands, events, snapshots and shared data shapes                       |
| `@speechify/updates`        | `packages/updates/`        | Release selection, download and installation requests                    |
| `@speechify/transcribe-cpp` | `packages/transcribe-cpp/` | The speech model, through transcribe.cpp                                 |
| `@speechify/os`             | `packages/os/`             | The desktop's keys, microphone, clipboard and model downloads            |
| `@speechify/sidecar`        | `apps/sidecar/`            | The Node program that coordinates recordings, pastes and window commands |
| `@speechify/desktop`        | `apps/desktop/`            | The Tauri window and tray, piping lines to the sidecar                   |
| `@speechify/ui`             | `packages/ui/`             | The window, in React                                                     |
| `@speechify/e2e`            | `tests/e2e/`               | Dictation scenarios with recorded clips, and the sidecar's protocol      |
| `@speechify/ui-e2e`         | `tests/ui/`                | Playwright tests of the window                                           |

## Known gaps

- **Wayland.** uiohook-napi uses X11. Under GNOME Wayland it needs `DISPLAY` (XWayland), and it only sees keys while an XWayland window has focus.
- **Clipboard on Linux.** This needs `wl-copy`/`wl-paste` or `xclip`. Only text is saved and restored.
- **Graphics cards.** The speech model runs on the graphics card through Vulkan (Linux, Windows) or Metal (Mac), and on the processor when there is none. CUDA is not used.
