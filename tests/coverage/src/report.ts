import { CoverageReport, type V8CoverageEntry } from "monocart-coverage-reports";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const coverage = join(root, ".build", "coverage");
const nodeDir = join(coverage, "node");
const browserDir = join(coverage, "browser");
const requiredLines = 85;

const nodeDirs = [
  "apps/sidecar/src",
  "packages/contracts/src",
  "packages/words/src",
  "packages/dictation/src",
  "packages/protocol/src",
  "packages/shortcuts/src",
  "packages/user-data/src",
  "packages/os/src",
  "packages/transcribe-cpp/src",
];
// The window runs release selection. Its Node test fixture also imports the
// Updater service, but the two runtimes report different generated sources.
const productionDirs = [...nodeDirs, "packages/ui/src", "packages/updates/src"];

const inProduction = (path: string, dirs = productionDirs) =>
  dirs.some((dir) => `/${path.replaceAll("\\", "/")}`.includes(`/${dir}/`));

const servedWindow =
  /^http:\/\/127\.0\.0\.1:5173\/(?:src|@fs\/.*\/packages\/updates\/src)\/.*\.tsx?$/;
const servedPath = /^.*127\.0\.0\.1-5173\/src\//;

const fromRoot = (path: string) => {
  const slashed = path.replaceAll("\\", "/");
  const starts = productionDirs.map((dir) => slashed.indexOf(`${dir}/`)).filter((at) => at >= 0);
  return starts.length === 0 ? slashed : slashed.slice(Math.min(...starts));
};

const onDisk = (path: string, info?: { readonly distFile?: string }) => {
  const served = info?.distFile ? posix.join(posix.dirname(info.distFile), path) : path;
  return fromRoot(served.replace(servedPath, "packages/ui/src/"));
};

const keepEntry = (entry: V8CoverageEntry) =>
  entry.url.startsWith("file:")
    ? inProduction(fileURLToPath(entry.url), nodeDirs) && /\.tsx?$/.test(entry.url)
    : servedWindow.test(entry.url);

const withoutTypes = (entry: V8CoverageEntry) => {
  if (!entry.url.startsWith("file:") || !entry.url.endsWith(".ts")) return;
  entry.source = stripTypeScriptTypes(readFileSync(fileURLToPath(entry.url), "utf8"));
};

interface NodeCoverage {
  readonly result: Array<V8CoverageEntry>;
  readonly "source-map-cache"?: Record<string, unknown>;
}

const strippedByNode = ({ result, "source-map-cache": compiled = {} }: NodeCoverage) =>
  result.filter((entry) => !(entry.url in compiled));

const nodeEntries = () =>
  existsSync(nodeDir)
    ? readdirSync(nodeDir).flatMap((file) =>
        strippedByNode(JSON.parse(readFileSync(join(nodeDir, file), "utf8")) as NodeCoverage),
      )
    : [];

const browserEntries = () =>
  existsSync(browserDir)
    ? readdirSync(browserDir).flatMap(
        (file) =>
          JSON.parse(readFileSync(join(browserDir, file), "utf8")) as Array<V8CoverageEntry>,
      )
    : [];

const report = new CoverageReport({
  name: "Speechify",
  outputDir: join(coverage, "report"),
  reports: [["lcovonly"], ["html"]],
  entryFilter: keepEntry,
  sourcePath: onDisk,
  sourceFilter: (path: string) => inProduction(onDisk(path)),
  onEntry: withoutTypes,
  all: {
    dir: productionDirs.map((dir) => join(root, dir)),
    filter: (path: string) => /\.tsx?$/.test(path),
  },
  cleanCache: true,
});

const nodeKept = nodeEntries().filter(keepEntry);
nodeKept.forEach(withoutTypes);
await report.add(nodeKept);
await report.add(browserEntries().filter(keepEntry));
const results = await report.generate();

const executed = (hits: number | string) => (typeof hits === "number" ? hits > 0 : true);

const lines = (results?.files ?? []).map((file) => {
  const all = Object.values(file.data?.lines ?? {});
  return { path: file.sourcePath, total: all.length, run: all.filter(executed).length };
});
const counted = new Set<string>();
for (const file of lines) {
  if (counted.has(file.path)) {
    console.error(`${file.path} was counted twice`);
    process.exitCode = 1;
  }
  counted.add(file.path);
}
const total = lines.reduce((sum, file) => sum + file.total, 0);
const run = lines.reduce((sum, file) => sum + file.run, 0);
const percent = total === 0 ? 0 : (run * 100) / total;

for (const file of lines.toSorted((a, b) => b.total - b.run - (a.total - a.run)).slice(0, 8))
  console.log(`${file.path}: ${file.total - file.run} of ${file.total} lines never run`);
console.log(`Lines run: ${run} of ${total}, ${percent.toFixed(2)}%; required ${requiredLines}%`);
if (!(percent >= requiredLines)) process.exitCode = 1;
