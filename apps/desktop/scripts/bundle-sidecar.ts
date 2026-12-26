import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("..", import.meta.url));
const root = join(desktop, "..", "..");
const out = join(desktop, "sidecar");
const binaries = join(desktop, "binaries");
const nativePackages = {
  decibri: join(root, "packages", "os"),
  "transcribe-cpp": join(root, "packages", "transcribe-cpp"),
  koffi: join(root, "packages", "os"),
  "uiohook-napi": join(root, "packages", "os"),
};

const speechDetectionFiles = /onnx/i;

interface Manifest {
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

const packageDir = (name: string, from: string): string | undefined => {
  const candidate = join(from, "node_modules", name);
  if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
  const parent = dirname(from);
  return parent === from ? undefined : packageDir(name, parent);
};

const copyWithDependencies = (
  name: string,
  from: string,
  copied: Set<string>,
  required: boolean,
) => {
  if (copied.has(name)) return;
  const dir = packageDir(name, from);
  if (!dir) {
    if (required)
      throw new Error(`${name} is needed by the sidecar but is not installed; run bun install`);
    return;
  }
  copied.add(name);
  cpSync(dir, join(out, "node_modules", name), {
    recursive: true,
    dereference: true,
    filter: (source) => !speechDetectionFiles.test(basename(source)),
  });
  const manifest: Manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  for (const dependency of Object.keys(manifest.dependencies ?? {}))
    copyWithDependencies(dependency, dir, copied, true);
  for (const dependency of Object.keys(manifest.optionalDependencies ?? {})) {
    copyWithDependencies(dependency, dir, copied, false);
  }
};

const requireOneOf = (copied: Set<string>, prefix: string) => {
  if (![...copied].some((name) => name.startsWith(prefix))) {
    throw new Error(
      `no ${prefix}* package for ${process.platform}-${process.arch} was installed; run bun install on this machine`,
    );
  }
};

const hostTriple = () => {
  const info = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  const host = info.split("\n").find((line) => line.startsWith("host: "));
  if (!host) throw new Error("rustc -vV printed no host triple");
  return host.slice("host: ".length);
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [join(root, "apps", "sidecar", "src", "main.ts")],
  outfile: join(out, "main.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: Object.keys(nativePackages),
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: "warning",
});
const copied = new Set<string>();
for (const [name, owner] of Object.entries(nativePackages))
  copyWithDependencies(name, owner, copied, true);
requireOneOf(copied, "@decibri/decibri-");
requireOneOf(copied, "@transcribe-cpp/");
requireOneOf(copied, "@koromix/koffi-");

mkdirSync(binaries, { recursive: true });
const extension = process.platform === "win32" ? ".exe" : "";
const node = join(binaries, `speechify-node-${hostTriple()}${extension}`);
cpSync(process.execPath, node);
console.error(
  `bundled the sidecar with ${[...copied].toSorted().join(", ")} and ${process.execPath}`,
);
