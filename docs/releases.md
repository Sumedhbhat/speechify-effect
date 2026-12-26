# Releases

Speechify ships on two channels, following the same rules as every other project here.

| Channel | Comes from           | Version                                | GitHub release                                            |
| ------- | -------------------- | -------------------------------------- | --------------------------------------------------------- |
| Nightly | every push to `main` | `<package.json version>-nightly.<run>` | a prerelease, `v0.1.0-nightly.57`                         |
| Stable  | `release/X.Y`        | the `package.json` version, `X.Y.Z`    | `vX.Y.Z`, the first time that version lands on the branch |

The `version` in the root `package.json` is the only place a version is written; Tauri reads it from there. CI adds the nightly suffix and passes the result to Tauri (`--config {"version": …}`), so the window footer, `speechify --version`, the installer names, the `VERSION` file and the release title all agree. Every release carries `SHA256SUMS`.

Pull requests build all three installers and keep them as workflow artifacts for a week, but publish nothing. A push runs the CI tests too, and publishes only if they pass. Every push gets its own run, so one nightly never cancels another.

Publishing is safe to rerun. The release is created as a draft with every file attached and only then made public; a draft left behind by an interrupted run is deleted and made again, and a published release is never touched.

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

- **macOS**: `apps/desktop/scripts/package-macos.sh` signs the app with the certificate in the `MACOS_CERTIFICATE_P12` secret, then builds the disk image. A stable identity matters because macOS ties Accessibility and microphone permission to it: an ad hoc signature would make every user grant them again after each update. Releases refuse to build without the certificate; pull requests sign ad hoc. `speechify-node` is signed with the same certificate. It keeps the entitlements the Node project signed it with, which V8 needs under the hardened runtime (JIT, unsigned executable memory, loading the unsigned native modules), and gains the microphone one, because it is the process that opens the microphone and Node's own signature doesn't have it. CI checks both kinds of entitlement and then, in a step of its own that can't see the certificate, loads the native modules with the signed Node. The app is signed with the hardened runtime, which notarization will need. The certificate is self-signed and the app is not notarized, so on first launch macOS blocks it: open System Settings → Privacy & Security and choose Open Anyway.
- **Windows**: not signed yet. SmartScreen warns on first run. `speechify --version` prints only when its output is redirected, because the app is a GUI program without a console.
- **Linux**: the `.deb` is not signed; its checksum is in `SHA256SUMS`.

## Why not Alchemy

[Alchemy](https://github.com/alchemy-run/alchemy) was evaluated on 2026-12-15 for releases and signing. Its second version is written in Effect and still in beta. Its GitHub package can manage repository secrets, variables, environments and rulesets, and a `Release` resource that creates the release record, but nothing uploads release assets, and no resource builds, signs, notarizes or produces updater manifests. Those steps are exactly what this workflow does, so Alchemy would add a beta dependency without removing any of them. A declarative `Release` resource would also delete the release when its stack is torn down, which goes against never removing a published release.

Where it could help later is the repository around the release: keeping the signing secrets (for example from 1Password), the `main` ruleset and its required checks, and an update bucket in code. That is worth revisiting when the updater arrives, because the update feed needs a stable place to live, separately for nightly and stable.

## Later

- The in-app updater. Tauri should then sign the macOS app itself (`APPLE_CERTIFICATE` and an explicit signing identity), so the update archives it makes carry the same signature as the disk image.
- Windows signing through `bundle.windows.signCommand`, and Developer ID notarization on macOS.
- On Linux, nightly versions sort after the stable release of the same number in `dpkg`; the `.deb` version will need `~nightly` once people move between channels.
- Pruning old nightly releases.
