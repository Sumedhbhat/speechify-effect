import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const program = ["apps/sidecar", "packages/core", "packages/os", "packages/transcribe-cpp"];

interface Manifest {
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

const manifestOf = (dir: string): Manifest =>
  JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;

const filesUnder = (dir: string): Array<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });

const findPackage = (from: string, name: string): string | undefined => {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    if (dirname(dir) === dir) return undefined;
  }
};

const storeName = (dir: string) => {
  const parts = dir.split(sep);
  const store = parts.lastIndexOf(".bun");
  return store >= 0 ? parts[store + 1] : undefined;
};

const fingerprint = (root: string) => {
  const hash = createHash("sha256");
  const seen = new Set<string>();
  const visit = (dir: string) => {
    if (seen.has(dir)) return;
    seen.add(dir);
    const manifest = manifestOf(dir);
    const store = storeName(dir);
    if (store === undefined) {
      const files = [join(dir, "package.json"), ...filesUnder(join(dir, "src"))].toSorted();
      for (const file of files) hash.update(relative(root, file)).update(readFileSync(file));
    } else hash.update(store);
    const names = Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies });
    for (const name of names.toSorted()) {
      const found = findPackage(dir, name);
      if (found !== undefined) visit(found);
    }
  };
  for (const workspace of program) visit(realpathSync(join(root, workspace)));
  return hash.digest("hex");
};

console.log(fingerprint(resolve(process.argv[2] ?? ".")));
