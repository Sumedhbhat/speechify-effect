import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("..", import.meta.url));
const sidecar = join(desktop, "sidecar");
const node = join(desktop, "binaries", readdirSync(join(desktop, "binaries"))[0] ?? "missing");

const loadNativeModules = `
  const transcribe = await import("transcribe-cpp")
  await transcribe.initialize()
  await import("uiohook-napi")
  const { inputDevices, version } = await import("decibri")
  version()
  try { inputDevices() } catch (error) { if (error.code !== "DEVICE_ENUMERATION_FAILED") throw error }
  console.log("native modules load")
`;

const replay = () => {
  const { DISPLAY: _display, WAYLAND_DISPLAY: _wayland, ...env } = process.env;
  const data = mkdtempSync(join(tmpdir(), "speechify-check-"));
  const run = spawnSync(node, ["main.mjs"], {
    cwd: sidecar,
    env: { ...env, SPEECHIFY_DATA: data, SPEECHIFY_MODELS: join(data, "models") },
    input: `${JSON.stringify({ _tag: "Replay", id: "check" })}\n`,
    encoding: "utf8",
    timeout: 30_000,
  });
  const snapshot = run.stdout.split("\n").find((line) => line.includes(`"_tag":"Snapshot"`));
  if (!snapshot)
    throw new Error(`the bundled sidecar sent no snapshot:\n${run.stdout}\n${run.stderr}`);
  console.log("the bundled sidecar answers a replay");
};

const loadNative = () => {
  const run = spawnSync(node, ["--input-type=module", "-e", loadNativeModules], {
    cwd: sidecar,
    encoding: "utf8",
  });
  if (!run.stdout.includes("native modules load")) {
    throw new Error(`the bundled native modules do not load:\n${run.stdout}\n${run.stderr}`);
  }
  console.log("the bundled native modules load");
};

loadNative();
if (process.platform === "linux") replay();
