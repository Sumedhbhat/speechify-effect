# Releases

Speechify Effect ships on three channels.

| Channel | Comes from               | Version                             | GitHub release                                            |
| ------- | ------------------------ | ----------------------------------- | --------------------------------------------------------- |
| Stable  | `release/X.Y`            | the `package.json` version, `X.Y.Z` | `vX.Y.Z`, the first time that version lands on the branch |
| Nightly | every push to `main`     | `<manifest>-nightly.<run>`          | a prerelease such as `v0.1.0-nightly.57`                  |
| Preview | manually selected branch | `<manifest>-preview.<run>`          | a prerelease such as `v0.1.0-preview.58`                  |

The root `package.json` is the source of the app version. CI passes the full version to Tauri, so the window footer, the executable's `--version` output, installer names, `VERSION` file and release title agree. Each release carries `SHA256SUMS`. The numeric GitHub run number keeps versions unique and sortable even when branch names contain slashes or punctuation.

Pull requests that affect the app build the installers and keep them as workflow artifacts for a week. They never publish or use the signing secrets. For pushes and manual runs, `release.yml` picks the version and calls `ci.yml` to test and build everything, then publishes only if the tests and all three installers succeed. The workflow attaches all files to a draft before making it public. A rerun skips a published version. It can rebuild an unfinished draft for the same commit and stops if the tag or draft belongs to a different commit. Never move a tag or replace a released file.

## Publish a preview

1. Push the branch to this repository. Choose trusted code only. The branch's own workflow runs with access to signing secrets and must include preview support.
2. Open [Actions → Release](https://github.com/Sumedhbhat/speechify-effect/actions/workflows/release.yml). Click **Run workflow**, select the branch under **Use workflow from**, then click **Run workflow** again. Even on `main` or a release branch, a manual run makes a preview.
3. Find **Preview of <branch>** on the [releases page](https://github.com/Sumedhbhat/speechify-effect/releases). The notes identify the commit. To publish another preview, start a new run.

## Install or change channels

For a first install, download the Linux x64 `.deb`, Apple silicon `.dmg` or Windows x64 `-installer.exe` from the release. The `.app.tar.gz` is for the updater.

Open **Settings → Updates**. The installed version and its channel appear above **Update channel**. It defaults to the installed channel until you choose another. Choosing a channel saves it and looks up its releases on GitHub.

- **Stable** uses GitHub's latest stable release. **Nightly** finds the newest signed nightly and skips previews. The latest release is selected for you, even if it is older than the installed version. If the channel has no signed release yet, Settings says so. Click **Check for updates** to look again.
- **Preview** lists signed previews by branch, version and publication date. Click **Browse previews** to refresh the list, and **Load older previews** if needed.

Choose a release, click **Download <version>**, then click **Install <version> and restart** after verification. This also works for an older version. Finish dictating first. Linux may prompt for administrator access to run `dpkg`. The app never checks or installs in the background: it contacts GitHub only when you choose a channel, look for releases or download one. Releases from before signed updates were added require a manual install.

## Updater signatures

The publish job uses the project's Tauri CLI to sign the Linux and Windows installers and an archive of the already code-signed macOS app. Each signature also covers the version. The release's `update.json` holds download URLs and signatures for all three platforms. The Tauri updater checks the exact selected version and verifies the signature with the public key in `apps/desktop/tauri.conf.json`. A checksum alone cannot authorize an update.

Keep the encrypted private key and password in the repository Actions secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Protect a separate backup. Changing keys without first distributing the new public key in an update signed with the old key will strand existing installations.

## Cutting a stable release

1. Check that `package.json` on `main` says `X.Y.0`.
2. `git switch -c release/X.Y main && git push -u origin release/X.Y`. CI publishes `vX.Y.0`.
3. Open a pull request on `main` that bumps `package.json` to `X.(Y+1).0`.

A fix for a released line goes into a pull request against `release/X.Y` that also bumps the patch version. A push that leaves the version unchanged builds but doesn't publish.

## What an installer contains

The window and the Tauri shell, plus everything the Node sidecar needs, so nothing has to be installed first:

- **Node itself**, copied from the build machine's Node 24 as Tauri's `externalBin` (`binaries/speechify-node-<target triple>`, named so it never clashes with a system `node`).
- **The sidecar** bundled by esbuild into one `sidecar/main.mjs`, with Effect and the rest of the TypeScript inside it.
- **The native packages** next to it in `sidecar/node_modules`: decibri and transcribe-cpp with the prebuilt library for that platform, koffi, and uiohook-napi. decibri's package also carries ONNX Runtime and speech-detection models for features Speechify doesn't use; they are left out, which leaves about 2 MB of it.

`apps/desktop/scripts/bundle-sidecar.ts` prepares all three and fails if a required package or this platform's decibri, transcribe-cpp or koffi build is missing. After every installer build, CI runs `apps/desktop/scripts/check-bundle.ts`, which loads the native modules with the shipped Node and only the shipped packages, and on Linux also starts the bundled sidecar and checks that it answers a replay.

What the installed app needs from the system:

- **Linux**: the `.deb` depends on ALSA's library, the X11 test extension and `xclip` or `wl-clipboard`.
- **macOS**: 13.5 or newer on Apple silicon, because that is what Node 24 needs.
- **Windows**: nothing more. Settings → Privacy & security → Microphone must allow desktop apps.

The bundling script only runs for installers: `tauri.bundle.json` adds it to the build and lists the Node binary and the sidecar folder, so development builds and clippy never need them. A release build of the shell starts that Node with that script; a debug build starts the system's `node` with the sidecar's source.

## Signing

- **macOS**: `apps/desktop/scripts/package-macos.sh` signs the app with the certificate in the `MACOS_CERTIFICATE_P12` secret, then builds the disk image. A stable identity matters because macOS ties Accessibility and microphone permission to it: an ad hoc signature would make every user grant them again after each update. `release.yml` hands the certificate to `ci.yml` when it calls it, and only the signing step sees it. Pull requests run `ci.yml` directly, so they never receive it and sign ad hoc. Releases refuse to build without it. `speechify-node` is signed with the same certificate. It keeps the entitlements the Node project signed it with, which V8 needs under the hardened runtime (JIT, unsigned executable memory, loading the unsigned native modules), and gains the microphone one, because it is the process that opens the microphone and Node's own signature doesn't have it. CI checks both kinds of entitlement and then, in a step of its own that can't see the certificate, loads the native modules with the signed Node. The app is signed with the hardened runtime, which notarization will need. The certificate is self-signed and the app is not notarized, so on first launch macOS blocks it: open System Settings → Privacy & Security and choose Open Anyway.
- **Windows**: no Authenticode signature yet. SmartScreen warns on first run. `speechify --version` prints only when its output is redirected, because the app is a GUI program without a console.
- **Linux**: the updater checks the detached signature on the `.deb`. For a manual download, verify the checksum in `SHA256SUMS`.

## Why not Alchemy

[Alchemy](https://github.com/alchemy-run/alchemy) was evaluated on 2026-12-15 for releases and signing. Its second version is written in Effect and still in beta. Its GitHub package can manage repository secrets, variables, environments and rulesets, and a `Release` resource that creates the release record, but nothing uploads release assets, and no resource builds, signs, notarizes or produces updater manifests. Those steps are exactly what this workflow does, so Alchemy would add a beta dependency without removing any of them. A declarative `Release` resource would also delete the release when its stack is torn down, which goes against never removing a published release.

## Later

- Windows signing through `bundle.windows.signCommand` and Developer ID notarization on macOS.
- Debian treats a prerelease as newer than the stable release of the same number. The updater installs the chosen package directly with `dpkg -i`. An apt repository would need Debian's `~` prerelease separator.
