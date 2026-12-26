# Contributing

This guide takes you from a fresh machine to a running copy of Speechify. [docs/design.md](docs/design.md) explains how the code is put together.

## 1. Install the tools

You need:

- **Bun 1.4.5**, from [bun.sh](https://bun.sh). It installs packages and runs scripts.
- **Node 24**, from [nodejs.org](https://nodejs.org) or a version manager. The program and the tests run on Node, not Bun.

### Linux (Ubuntu 24.04 or newer)

`alsa-utils` records the microphone, `xclip` reaches the clipboard and `libxtst6` is for the keys.

```sh
sudo apt-get update
sudo apt-get install -y curl git unzip alsa-utils xclip libxtst6
```

On Wayland, install `wl-clipboard` instead of `xclip`. There, the key is only seen while an XWayland window has focus.

Then install Node 24 from [nodejs.org](https://nodejs.org), and Bun:

```sh
curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.5"
```

### macOS

```sh
brew install ffmpeg
```

FFmpeg records the microphone. Then install Bun and Node as above. The first time you dictate, macOS asks for **Microphone** and **Accessibility** access. When you run from source, grant them to the terminal you started it from, then start it again.

### Windows

There is no microphone recorder for Windows yet, so you can work on the code and run the dictation tests there, but not dictate.

- [Bun 1.4.5](https://bun.sh) and [Node 24](https://nodejs.org)

## 2. Get the code and check your setup

```sh
git clone https://github.com/Sumedhbhat/speechify.git
cd speechify
bun install
bun run check
```

If the check passes, your setup is complete.

`bun install` also sets up a commit hook that formats the files you commit.

## 3. Run it

```sh
bunx nx run @speechify/e2e:model
bun start .build/models/parakeet-unified-en-0.6b-Q8_0.gguf
```

The first command downloads the speech model, Parakeet Unified 0.6B (731 MB, English), and checks its hash. When the terminal says it is ready, hold Right Shift and speak. Setting `SPEECHIFY_MODEL` works instead of the argument. A press shorter than 300 ms is ignored. Ctrl+C quits.

## 4. Check a change

```sh
bun run check     # typecheck every project
bun run fmt:check # oxfmt; bun run fmt rewrites files
bun run lint      # oxlint
bun run test
```

The dictation test holds a replayed key through eight recorded clips, feeds them to the real model, and checks the live text and the pasted text against the human transcripts. It downloads the model once and needs no microphone.

## If something goes wrong

| What you see                                 | What to do                            |
| -------------------------------------------- | ------------------------------------- |
| `arecord`, `xclip` or `wl-copy` is not found | Install the Linux packages in step 1. |
| `ffmpeg` is not found                        | Run `brew install ffmpeg`.            |

## Keep this guide true

A pull request that changes what someone has to install, or how they run or check the project, updates this file in the same pull request.
