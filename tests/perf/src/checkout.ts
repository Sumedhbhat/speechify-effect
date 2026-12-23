import { spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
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
  for (const tool of tools) {
    rmSync(join(dir, tool), { recursive: true, force: true });
    cpSync(join(root, tool), join(dir, tool), {
      recursive: true,
      filter: (path) => !path.includes("node_modules"),
    });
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
