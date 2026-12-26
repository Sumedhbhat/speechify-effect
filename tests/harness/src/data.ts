import { cpSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const seeds = fileURLToPath(new URL("../fixtures/data/", import.meta.url));

export const seededData = (seed?: string) => {
  const dir = mkdtempSync(join(tmpdir(), "speechify-data-"));
  if (seed === undefined) return dir;
  const from = join(seeds, seed);
  if (!existsSync(from)) throw new Error(`no data fixture named ${seed}`);
  cpSync(from, dir, { recursive: true });
  return dir;
};
