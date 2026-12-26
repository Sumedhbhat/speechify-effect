# Design: the Effect version

This document describes how Speechify is put together and why. Every feature pull request updates it, so it always describes the current code.

## What exists

Hold Right Shift and speak. While the key is held, the microphone feeds a streaming speech model, and the words appear in the terminal as they are recognised. When you let go, the final text is pasted into the app you are in. Presses shorter than 300 ms are cancelled.

## Principles

- **Streaming only.** Audio goes into the model while you are still speaking. There is no record-then-transcribe path, and a model that cannot stream is refused when it loads.
- **The logic lives in `core`.** The program does nothing but provide layers and run `core`. Anything that touches the computer is an Effect service that `core` declares and another package implements.
- **End-to-end tests only.** Scenario tests play recorded speech through the real `run` program and the real model. There are no per-function tests.
- **One place for each fact.** Dependency versions are pinned exactly, once, and only to releases at least 14 days old (security fixes excepted). The test model's address and hash live once in `tests/e2e/src/model.ts`.

## Layers

```
apps/speechify ──▶ core ◀── os
       │            ▲
       └──▶ transcribe-cpp
tests/e2e ──▶ core, transcribe-cpp
```

| Project                                                 | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@speechify/core` (`packages/core`)                     | The product, with no native code. `run` is the whole program: it listens to the shortcut stream, starts a dictation on each press and lets it finish in the background after release. A dictation opens a scoped recording, pipes its audio through the `Recognizer`, reports each `Transcript`, and pastes the final text. `core` declares the services it needs (`Keys`, `Microphone`, `Paste`, `Feedback`, `Recognizer`), its `Event`s and its two errors. |
| `@speechify/transcribe-cpp` (`packages/transcribe-cpp`) | The audio→text stage: a `Recognizer` layer over transcribe.cpp. It loads the model once and allows one stream at a time.                                                                                                                                                                                                                                                                                                                                      |
| `@speechify/os` (`packages/os`)                         | Desktop layers merged into one `Desktop` layer. Keys come from uiohook-napi. The microphone is an `arecord` (Linux) or `ffmpeg` (macOS) child process writing raw 16 kHz float audio. Pasting uses the system clipboard tool and a Ctrl+V or Cmd+V tap. Feedback prints to the terminal.                                                                                                                                                                      |
| `@speechify/app` (`apps/speechify`)                     | Reads the model path, provides the layers, and runs `core` with Effect's `runMain`, which handles Ctrl+C and exit codes.                                                                                                                                                                                                                                                                                                                                      |
| `@speechify/e2e` (`tests/e2e`)                          | Replaces `Desktop` with a replay: a shortcut queue the test drives, a microphone that plays a clip and stays open until it is stopped, and queues that collect events and pastes.                                                                                                                                                                                                                                                                             |

`core` uses no other project. Every other project uses only `core`, plus the app and the test, which also use `transcribe-cpp`. Nothing uses the app.

## Decisions

- **Effect services and layers are the plug-in points.** `run` is written against service interfaces only, so the same program runs on the desktop and in the test. Service keys are namespaced (`@speechify/core/Keys`) so they read well in traces.
- **The pipeline is streams.** The recognizer turns `Stream<Float32Array>` into `Stream<Transcript>`. An audio→audio stage will be a `Stream → Stream` function in front of it, and a text→text stage will run on the final text before the paste. Each arrives with its first real use.
- **`core` owns its types.** `Transcript`, `Event`, `PlatformError` and `RecognizerError` belong to `core`, and transcribe.cpp's types stay inside its package, so the UI, history and other engines never load the native library.
- **Release frees the key.** A dictation stops listening to the key as soon as it is released, so a second press while the first is still finishing starts a new dictation. Its audio is buffered until the recognizer, which allows one stream at a time, is free. Pastes take turns, in press order.
- **Errors are tagged and carry a message.** Every failure (recorder exit, clipboard tool, model) becomes a `PlatformError` or `RecognizerError` and reaches `Feedback` as `Failed`, so the terminal, and later the bar and history, can show it.
- **Scoped resources.** The model, the session, each stream, each recorder process and each clipboard command are acquired with `acquireRelease` or a callback cleanup, with timeouts, so interrupting the program releases them in order and a stuck tool can't hang a dictation.
- **transcribe.cpp through its official `transcribe-cpp` npm package**, which ships prebuilt native libraries. Nothing is compiled on install.
- **Parakeet Unified 0.6B (Q8_0)** is the reference model.
- **The microphone is a child process, not a native addon.** The popular Node microphone packages spawn the same tools, and the native ones have stale builds. Windows has no recorder yet.
- **Nx over Bun workspaces, with Node as the runtime.** Bun installs packages and runs scripts. The program and its tests run on Node, because `uiohook-napi` crashes Bun when it starts its key hook (Bun lacks libuv's `uv_cond_init`, oven-sh/bun#18546). Every project has a cached `typecheck`. `test` depends on its dependencies' `typecheck` and is never cached, because it runs a real model. Node 24 runs the TypeScript directly, so there is no build step. TypeScript is 6.0.3 because Nx 24.1 doesn't support 7.
- **Lint and format with oxc, like t3code.** oxlint lints and oxfmt formats with its Prettier-compatible defaults. A husky pre-commit hook runs `bun run fmt` and re-stages the staged files; a Claude Code hook runs `bun run fmt` after each agent edit; CI fails on unformatted code. The Effect language service runs in the editor. TypeScript runs with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
- **Test clips** are eight Svarah recordings (Indian English, CC BY 4.0). The scenario passes if every clip shows live text before release and the pasted text averages at most 15% word error rate against the human transcripts. Two more scenarios check that a short tap pastes nothing and that a second press during the first one's finish is not lost. The tests run under `node --test`, and the `model` target downloads the pinned model and checks its hash first. `SPEECHIFY_TEST_MODEL` points the tests at another model without touching the cache.

## Known gaps

- Wayland: uiohook-napi sees keys only through XWayland.
- Pasting on Linux needs `xclip` or `wl-copy`/`wl-paste`. Only text is restored afterwards, and only if nothing else was copied in the meantime.
- No microphone on Windows yet.
