# Working on Speechify

Start with one row and its test. Follow imports into another package when the change affects its behaviour. The [startup guide](docs/structure.md) explains what runs together. [Design](docs/design.md) records why.

## Project types

Give each Nx project one `type:` tag in its package manifest. Check the [allowed dependencies](docs/structure.md#project-types) before importing another workspace. Run `bun run lint:types` to verify the graph. Service interfaces live in `packages/contracts/src/`. Shared word parsing lives in `packages/words/src/`.

## Window and bar

Paths below start in `packages/ui/src/`. The matching tests are in `tests/ui/specs/`.

| Change                        | Start here                          | Playwright test      |
| ----------------------------- | ----------------------------------- | -------------------- |
| History list or totals        | `pages/History.tsx`, `tiles.ts`     | `history.spec.ts`    |
| Live text, progress or errors | `pages/Status.tsx`, `status.ts`     | `status.spec.ts`     |
| Word editor                   | `pages/Words.tsx`, `commands.ts`    | `words.spec.ts`      |
| Preferences                   | `pages/Settings.tsx`, `commands.ts` | `settings.spec.ts`   |
| Releases inside Settings      | `pages/Updates.tsx`                 | `updates.spec.ts`    |
| Permission overlay            | `Permission.tsx`, `App.tsx`         | `permission.spec.ts` |
| Floating meter                | `Bar.tsx`, `Wave.tsx`, `bar.css`    | `bar.spec.ts`        |

`Sidebar.tsx` lists the pages. `App.tsx` selects one. Each window has its own `useStatus.ts` subscription. Both import `styles.css`.

## Background work

Start in the directory below. Node tests live in `tests/e2e/src/`.

| Change                               | Directory                      | Start with                               | Test                                 |
| ------------------------------------ | ------------------------------ | ---------------------------------------- | ------------------------------------ |
| Key gestures and access              | `packages/shortcuts/src/`      | `trigger.ts`, `access.ts`                | `dictation.test.ts`                  |
| Starting, cancelling and paste order | `apps/sidecar/src/session/`    | `run.ts`, `dictate.ts`                   | `dictation.test.ts`                  |
| Recording limit and recovery         | `apps/sidecar/src/session/`    | `keeper.ts`, `recovery.ts`               | `recordings.test.ts`                 |
| Audio to text                        | `packages/dictation/src/`      | `index.ts`, `transcription.ts`           | `recordings.test.ts`, `long.test.ts` |
| Listening for saved words            | `packages/dictation/src/`      | `transcription.ts`, `text/terms.ts`      | `dictation.test.ts`, `long.test.ts`  |
| Cleanup and spelling                 | `packages/dictation/src/text/` | `pipeline.ts`, `rules/`, `vocabulary.ts` | `text.test.ts`                       |
| Language model                       | `packages/dictation/src/`      | `text/polish/`, `text/pipeline.ts`       | `polish.test.ts`                     |
| Settings, saved words and history    | `packages/user-data/src/`      | `data.ts`, `vocabulary.ts`, `files.ts`   | `user-data.test.ts`                  |
| Window messages                      | `packages/protocol/src/`       | `events.ts`, `replay.ts`                 | `sidecar.test.ts`                    |

The sidecar handles commands in `apps/sidecar/src/bridge.ts`. The chat client and system devices live in `packages/os/src/`, the speech model adapter in `packages/transcribe-cpp/src/` and release selection in `packages/updates/src/`. For native windows, tray and process lifetime see `apps/desktop/src/`.

## Focused checks from the repository root

```sh
(cd tests/ui && bunx playwright test history.spec.ts)
node --test tests/e2e/src/text.test.ts
cargo test --locked --manifest-path apps/desktop/Cargo.toml --test process
```

Substitute the relevant test file above. [Contributing](CONTRIBUTING.md#4-check-a-change) covers prerequisites, the full checks and Rust tests in `apps/desktop/tests/`.
