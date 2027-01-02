# Contributing

This guide takes you from a fresh machine to a running copy of Speechify. [docs/design.md](docs/design.md) explains how the code is put together.

## 1. Install the tools

You need:

- **Bun 1.4.5**, from [bun.sh](https://bun.sh). It installs packages and runs scripts.
- **Node 24**, from [nodejs.org](https://nodejs.org) or a version manager. The sidecar and the tests run on Node, not Bun.
- **Rust**, through [rustup](https://rustup.rs), and a C compiler. They build the desktop shell. `rust-toolchain.toml` pins the exact version.

### Linux (Ubuntu 24.04 or newer)

Install these before the first build. Without the `-dev` packages the build stops with an error such as `The system library webkit2gtk-4.1 required by crate webkit2gtk-sys was not found`.

```sh
sudo apt-get update
sudo apt-get install -y build-essential curl git pkg-config unzip libasound2t64 xclip libxtst6 libvulkan1 \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev
```

`libasound2t64` lets the app record the microphone, `xclip` reaches the clipboard and `libxtst6` is for the keys. `libvulkan1` lets the speech model run on the graphics card; without it, the model runs on the processor, which is several times slower. The rest builds the window.

On Wayland, install `wl-clipboard` instead of `xclip`. There, the key is only seen while an XWayland window has focus.

Then install Node 24 from [nodejs.org](https://nodejs.org), and Bun and Rust:

```sh
curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.5"
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

### macOS (Apple silicon)

```sh
xcode-select --install
```

Then install Bun, Rust and Node as above. Node must be the arm64 build, because the microphone package has no Intel one.

Speechify needs two permissions on macOS, both under System Settings → Privacy & Security:

- **Accessibility**, to hear the dictation key and to paste. macOS 27.3 and later call this page **System & App Protection Override**.
- **Microphone**, to hear you.

Until both are allowed, a screen covers the window with an **Allow** button for each. It closes by itself within a second or two of the last one; you don't need to restart Speechify.

When you run from source, macOS asks on behalf of the terminal you started it from, so turn that terminal on instead.

### Windows

- [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with **Desktop development with C++**
- [rustup](https://rustup.rs)
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/), which Windows 11 already has
- [Bun 1.4.5](https://bun.sh) and [Node 24](https://nodejs.org)

To dictate, Settings → Privacy & security → Microphone must allow desktop apps.

## 2. Get the code and check your setup

```sh
git clone https://github.com/Sumedhbhat/speechify-effect.git
cd speechify-effect
rustup toolchain install
bun install
bun run check
cargo check --workspace
```

If both checks pass, your setup is complete. `cargo check` compiles the desktop shell, so its first run takes a few minutes.

`bun install` also sets up a commit hook that formats the files you commit.

## 3. Run it

```sh
bun run dev
```

Everything built from this repository is called **Speechify Effect Local**. It has its own macOS permissions, settings and history, so it never touches an installed Speechify Effect. Both listen for the same key, so quit one while you use the other.

On first start the app downloads the speech model, Parakeet Unified 0.6B (731 MB, English), and checks its hash. The window opens on History; the Status page shows the download. When Status says it is ready, hold Right Shift and speak. A press shorter than 300 ms is ignored.

## 4. Check a change

```sh
(cd tests/ui && bunx playwright install --with-deps chromium)   # once, for the window tests
bun run check     # typecheck every project
bun run fmt:check # oxfmt; bun run fmt rewrites files
bun run lint      # oxlint
bunx nx run-many -t lint   # rustfmt and clippy on the desktop shell
bun run test
```

The tests start Speechify's real program inside the test process, with the keyboard, microphone, clipboard and data folder swapped for test versions, so they need no microphone and never touch your settings. Dictation tests press a pretend key through eight recorded clips, feed them to the real model, and check the live text and the pasted text against the human transcripts. Playwright opens the real window in Chromium against the same program. The model is downloaded once into `.build/models`.

Rust tests go in `apps/desktop/tests`, one file per module, never in a `#[cfg(test)]` block inside `src`. They reach the code through `src/lib.rs`, so a module that needs tests is declared there as `pub mod` instead of in `main.rs`.

To see line coverage, which CI requires to be at least 85%:

```sh
rm -rf .build/coverage
NODE_V8_COVERAGE=$PWD/.build/coverage/node SPEECHIFY_BROWSER_COVERAGE=$PWD/.build/coverage/browser bun run test
bun run coverage   # the report is in .build/coverage/report
```

CI also measures how fast a pull request that affects the program is compared with the build it would merge into, and comments the numbers. [docs/performance.md](docs/performance.md) explains what is measured and how far to trust it.

### What CI runs

`.github/workflows/ci.yml` runs on every pull request, and `.github/workflows/release.yml` calls it for every push to `main` and `release/**` and for every preview.

- **Linux and Windows** run the tests, the performance check and the installer build as separate jobs. The two `Test` jobs always run and are required to merge.
- **macOS** does everything in one job, because macOS runners can take many minutes to arrive and this way a push waits for only one. The job is required to merge. It measures performance only for releases, not on pull requests, and does that first, because its numbers are noisier after the tests. A part that fails doesn't stop the later ones, but the job still fails.

On a pull request, the `Find what changed` job asks Nx which projects are affected. The performance check runs when `@speechify/sidecar` is and has changed since the pull request's last commit whose performance was settled, which `.github/scripts/last-measured.sh` finds: the newest completed run where the check passed or wasn't needed. So a later push that only touches the window or the docs isn't measured again, and one that touches the sidecar is measured in full against the pull request's base. The installers are built when `@speechify/desktop` is. The tests always run. If that job fails, everything runs, as it does for every release. To see what a change would run:

```sh
bunx nx show projects --affected --base=main
```

Nx only follows files inside a project and the ones listed as its inputs. `nx.json` names the shared ones: `cargo` for the Cargo files at the root and `ci` for the workflow and its actions. If you add a file outside a project that changes what is measured or shipped, add it there.

GitHub sometimes runs out of macOS runners, and a job then fails with "The job was not acquired by Runner of type hosted even after multiple attempts" before any step runs. `.github/workflows/retry-unstarted.yml` watches `CI` and `Release`: when a first attempt fails and every failed job never got a runner, it retries the failed jobs once. A job that ran and failed is never retried. Neither is a pull request's older commit, because the retry would cancel the newer commit's run. A newer push to a pull request cancels its older CI run, which frees its runners; pushes to `main` and `release/**` are never cancelled.

### Checking the updater

Run `(cd tests/ui && bunx playwright test updates.spec.ts)` to exercise channel selection, paging and rollback through the real Settings window with a fake release feed and installer. No signing key or GitHub access is needed. Only a build with the release identifier can reach the real updater. Only test installation from a packaged build on a disposable machine.

To publish a permanent preview, push a trusted branch and use **Actions → Release → Run workflow**. Select that branch and click **Run workflow**. [Release instructions](docs/releases.md) cover signing, choosing a release and switching channels.

### Mutation testing

Coverage shows which lines the tests run. Mutation testing shows whether they would notice those lines being wrong. [StrykerJS](https://stryker-mutator.io) makes hundreds of small changes to the code in `packages/*/src` and `apps/sidecar/src`, such as `>=` to `>` or `true` to `false`, and runs the tests in `tests/e2e` against each one. A change the tests fail on is **killed**. One they still pass is a **survivor**, and points at behaviour nothing checks.

It is slow, so it runs weekly and on demand from the **Mutation testing** workflow, never on pull requests, and it never fails a build. The HTML report is uploaded with the run. To try it locally on a few files:

```sh
cd tests/mutation
bun run mutate --mutate packages/shortcuts/src/trigger.ts,packages/dictation/src/text/rules/fillers.ts
```

The report is in `.build/mutation/report.html`. Stryker edits your files in place while it runs and puts them back when it ends, so let it finish, or run `git checkout` on those files if you stop it. It remembers results in `.build/mutation/incremental.json` and only tests mutants again when their code or the tests change. The Playwright tests are left out, because each mutant would start a browser.

The microphone's own test plays a clip out loud and records it, so it is skipped unless you ask for it with `SPEECHIFY_TEST_CABLE=1`, and it only passes where the speaker is looped back to the microphone. CI does that with virtual devices (on Linux, a null sink from `pulseaudio` with `libasound2-plugins`). Don't set it on your own machine unless you want to hear it.

## 5. Build the app

```sh
bun run build           # build Speechify Effect Local
bun run install:local   # macOS: build it, put it in /Applications and open it
```

The app or installers land in `target/release/bundle`. Speechify Effect Local offers no updates; build it again instead. On Linux and Windows, its installer is meant for a machine without Speechify Effect: on Linux both packages contain `/usr/bin/speechify-node`, so they can't be installed together.

Only CI's release build is called Speechify Effect. It adds `apps/desktop/tauri.release.json`, which holds the real name and identifier.

On macOS the first build makes a signing key for this Mac in `~/.config/speechify-effect-local/signing.p12` and every later build reuses it, so macOS keeps the permissions you gave. Never commit, share or sync that file: whoever has it can sign a program that macOS treats as Speechify Effect Local, with its Accessibility and Microphone permission. If you delete it, the next build makes a new one and you allow both permissions again. It is not the release key, which only CI has.

CI builds the installers for Linux, macOS and Windows on every pull request that affects the app. They use the release name, so that what gets released is what was tested, but they are not releases: don't install one over your own Speechify Effect. [docs/releases.md](docs/releases.md) covers versions, signing and publishing.

A program or library the finished app needs on Linux must also be listed under `bundle.linux.deb.depends` in `apps/desktop/tauri.conf.json`. People who install the `.deb` don't have the packages from step 1, so a missing entry only breaks on their machine.

## Optional: polishing with a language model

Polishing is off by default, and nothing else needs it. To try it, install [Ollama](https://ollama.com/download), download the default model, then turn polishing on in Settings:

```sh
ollama pull gemma3:4b
```

## If something goes wrong

| What you see                                                                                     | What to do                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `The system library … was not found`, or `Package … was not found in the pkg-config search path` | Install the Linux packages in step 1.                                                                                                                       |
| rust-analyzer: `Failed to run build scripts of some packages`                                    | Run `cargo check --workspace` to see the real error, which is usually a missing package from step 1. Fix it, then restart the language server.              |
| rust-analyzer: `Failed to discover workspace`                                                    | It started before `Cargo.toml` was there, for example on another branch. Restart the language server.                                                       |
| `xclip` or `wl-copy` is not found                                                                | Install the Linux packages in step 1.                                                                                                                       |
| The log says `the speech model is loaded` with `backend: CPU` on a machine with a graphics card  | On Linux, install `libvulkan1` and the Vulkan driver for your card (`mesa-vulkan-drivers` for AMD and Intel). On Windows, update the graphics driver.       |
| `The microphone recorded only silence`                                                           | The microphone is muted, or the system hasn't allowed Speechify (or your terminal, when you run from source) to use it.                                     |
| A screen saying `Speechify needs your permission` on macOS                                       | Choose **Allow** and turn Speechify (or your terminal, when you run from source) on in System Settings. If it is already on, turn it off and on again.      |
| `Speechify can’t hear the dictation key`                                                         | The system stopped the key listener. Speechify tries again every second; if the message stays, quit it and open it again. The reason is in `speechify.log`. |
| `Speechify stopped` with log lines under it                                                      | The lines are the end of `speechify.log` in the app's data folder; the window shows where. Include them when you report the problem.                        |

## Keep this guide true

A pull request that changes what someone has to install, or how they run or check the project, updates this file in the same pull request. Every Linux package that `.github/workflows/ci.yml` and `.github/actions/build-installer` installs must be listed here too. CI installs from its own list, so it won't notice one missing from this guide.
