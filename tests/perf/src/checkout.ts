import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const tools = ["tests/harness", "tests/perf"];

const run = (command: string, args: ReadonlyArray<string>, cwd: string) => {
  const done = spawnSync(command, args, {
    cwd,
    stdio: ["ignore", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")} failed in ${cwd}`);
};

const known = (root: string, ref: string) =>
  spawnSync("git", ["cat-file", "-e", `${ref}^{commit}`], { cwd: root }).status === 0;

export const checkout = (root: string, name: string, ref: string) => {
  const dir = resolve(root, ".build", "perf", name);
  if (existsSync(dir)) run("git", ["worktree", "remove", "--force", dir], root);
  rmSync(dir, { recursive: true, force: true });
  if (!known(root, ref)) run("git", ["fetch", "--no-tags", "--depth=1", "origin", ref], root);
  run("git", ["worktree", "add", "--detach", dir, ref], root);
  const harness = join(dir, "tests/harness");
  const manifest = join(harness, "package.json");
  const legacy = existsSync(join(dir, "packages/core/package.json"));
  const bindings = legacy ? readFileSync(manifest, "utf8") : undefined;
  for (const tool of tools) {
    rmSync(join(dir, tool), { recursive: true, force: true });
    cpSync(join(root, tool), join(dir, tool), {
      recursive: true,
      filter: (path) => !path.includes("node_modules"),
    });
  }
  // Compare against the pre-split app using its workspace names. The driver,
  // audio, commands and measurement code still come from the PR on both sides.
  if (bindings !== undefined) {
    writeFileSync(manifest, bindings);
    writeFileSync(
      join(harness, "src/program.ts"),
      `
      export * from "@speechify/core";
      export { LibraryIn as UserDataIn } from "@speechify/os/library";
      export { UnfinishedIn } from "@speechify/os/unfinished";
    `,
    );
  }
  run("bun", ["install"], dir);
  return dir;
};

export const sideFrom = (root: string, named: string) => {
  const [name = "", ...rest] = named.split("=");
  const target = rest.join("=");
  const dir = resolve(root, target);
  return [
    name,
    existsSync(join(dir, "package.json")) ? dir : checkout(root, name, target),
  ] as const;
};
