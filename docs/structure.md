# How Speechify starts and where to make a change

Speechify can dictate while both windows are hidden. The desktop shell starts a background Node process called the sidecar. That process owns the life of a recording. The windows send it commands and display its events.

```text
Tauri desktop shell
├── React main window and floating bar
│   ├── protocol       Commands, events and saved data shapes
│   └── updates        Release channels, downloads and installation requests
└── Node sidecar
    ├── shortcuts      Key events → start, finish or cancel
    ├── session        Coordinates one recording and orders pastes
    ├── dictation      Audio + choices → live words and final text
    │   └── transcribe-cpp implements the speech recognizer
    ├── user-data      Preferences, vocabulary, history and unfinished recordings
    └── os             System keys, permissions, microphone, clipboard and network
```

These boxes describe responsibilities. Each package is a private library of code that runs inside its caller. A package has no separate process, server or download. The [feature index](../AGENTS.md) pairs each part with a test. [Design](design.md) covers the tradeoffs.

## Project types

Each Nx project has one `type:` tag under `nx.tags` in its package manifest. The type describes what the project does. For example, `ui` starts the whole React application, so its type is `app`. A reusable component library would use `type:ui`.

| Type          | Current projects                               | May directly import                               |
| ------------- | ---------------------------------------------- | ------------------------------------------------- |
| `app`         | desktop, sidecar, ui                           | feature, ui, data-access, adapter, contract, util |
| `feature`     | dictation, shortcuts, updates                  | ui, data-access, contract, util                   |
| `ui`          | Reserved for component libraries               | ui, contract, util                                |
| `data-access` | user-data                                      | data-access, contract, util                       |
| `adapter`     | os, transcribe-cpp                             | contract, util                                    |
| `contract`    | contracts, protocol                            | contract, util                                    |
| `util`        | words                                          | util                                              |
| `test`        | coverage, e2e, harness, mutation, perf, ui-e2e | All types                                         |

The desktop build packages the window and sidecar through implicit Nx dependencies. Direct imports between apps are forbidden. The [rules](../scripts/project-types.mjs) check the workspace graph, including imports Nx resolves in source files and dependencies declared in manifests. External packages have no workspace type.

For example, the dictation feature uses the [Recognizer interface](../packages/contracts/src/recognizer.ts). The transcribe-cpp adapter implements it. The sidecar connects them. This lets the adapter change without importing the feature.

Run `bunx nx show projects --projects 'tag:type:feature'` to list the features. Run `bun run lint:types` to check dependencies locally. The same check runs in CI through `bun run lint`.

## Follow a single recording

1. [Desktop setup](../apps/desktop/src/main.rs) starts the tray and the sidecar. [The sidecar](../apps/sidecar/src/serve.ts) accepts commands while [startup](../apps/sidecar/src/session/start.ts) finds and loads the model. Once permissions allow it, the [listener](../packages/shortcuts/src/access.ts) reports `Ready`.
2. Hold Right Shift. The [trigger](../packages/shortcuts/src/trigger.ts) interprets the gesture. [The session](../apps/sidecar/src/session/run.ts) reads the settings and vocabulary once, so editing a word mid-sentence affects the next recording.
3. [The recorder](../apps/sidecar/src/session/dictate.ts) opens the microphone. The [keeper](../apps/sidecar/src/session/keeper.ts) saves a recoverable copy, feeds the level meter and queues audio for the [dictation engine](../packages/dictation/src/index.ts). The engine returns live words through a callback. With words saved, it also [writes finished stretches down again](../packages/dictation/src/transcription.ts) with the model listening for them.
4. Release the key. A short tap cancels. Otherwise the session stops the microphone and waits for the engine's final text. The engine frees the recognizer before optional polishing, so another recording can start.
5. The session waits for earlier pastes, checks access, pastes the result and asks [user-data](../packages/user-data/src/data.ts) to record it. A paste failure still leaves the text in History. A failed save leaves the recording for [recovery](../apps/sidecar/src/session/recovery.ts) at the next start.

## Use the engine on its own

For example, recover a recording without pressing a key. Inside an Effect with the engine provided, the entire conversion is:

```ts
const engine = yield * DictationEngine;
const { text, problems } = yield * engine.recording(audio, { cleanup: true, terms });
```

Here `audio` is a mono Float32Array at 16 kHz. The engine chooses how to divide it, runs recognition, applies the user's spellings and cleans the result. The caller decides where the text goes. Recovery saves it to History without pasting or sending it to a language model. The [standalone test](../tests/e2e/src/recordings.test.ts) runs this with a real speech model and a custom spelling.

For a live microphone, call `engine.live(audioQueue, choices, progress)`. The caller ends the queue before waiting for `finish`, or uses `cancel` to abandon it. Both paths use the same [text pipeline](../packages/dictation/src/text/pipeline.ts).

## What the windows load

[App](../packages/ui/src/App.tsx) imports all four pages and renders the selected one, starting with History. Each window [subscribes](../packages/ui/src/useStatus.ts) and asks for the current state. History separately requests the most recent 200 entries. The Updates panel stays mounted in eligible builds so a download survives switching pages. The [bar](../packages/ui/src/Bar.tsx) has its own Vite entry.

The UI imports only the protocol and update packages from the application. To measure the initial JavaScript, run `bun run --filter @speechify/ui build` and sum the script and static imports in `packages/ui/dist/index.html` once each. Exclude the bar's own entry. This measures bytes. For startup latency, time launch to usable History on the same device. The [performance suite](performance.md) measures the sidecar and dictation separately.

## Example change

To change the definition of “Words today”, start with [tilesFor](../packages/ui/src/tiles.ts) and the [History test](../tests/ui/specs/history.spec.ts). They already have timestamps and word counts. A lifetime total needs more data. The [file store](../packages/user-data/src/files.ts) reads the complete file, the [bridge](../apps/sidecar/src/bridge.ts) requests a limited list, and the [protocol](../packages/protocol/src/events.ts) defines what History receives. A lifetime count would have to travel with that reply.
