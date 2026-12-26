# Speechify

Hold Right Shift and speak. A local streaming speech model transcribes while you talk, and the live text appears on one line in the terminal. Release the key and the text is pasted into the focused app.

For now it is a background program started from a terminal. [docs/design.md](docs/design.md) explains how it is built.

## Run it from source

[CONTRIBUTING.md](CONTRIBUTING.md) is the setup guide: what to install on Linux, macOS and Windows, how to run Speechify, and how to check a change.

## Layout

An [Nx](https://nx.dev) workspace over Bun workspaces.

| Project           | Directory         | What it is                                                                                       |
| ----------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| `@speechify/core` | `packages/core/`  | The program: the recognizer and the dictation loop, plus the services it needs from the computer |
| `@speechify/os`   | `packages/os/`    | The desktop's keys, microphone, clipboard and terminal                                           |
| `@speechify/app`  | `apps/speechify/` | Starts `core` with the desktop layers                                                            |
| `@speechify/e2e`  | `tests/e2e/`      | The scenario test with recorded clips                                                            |

## Known gaps

- **Wayland.** uiohook-napi uses X11. Under GNOME Wayland it needs `DISPLAY` (XWayland), and it only sees keys while an XWayland window has focus.
- **Clipboard on Linux.** This needs `wl-copy`/`wl-paste` or `xclip`. Only text is saved and restored.
- **Windows microphone.** There is no recorder for Windows yet.
