import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { model } from "./model.ts";

const target = model.cachePath;

const sha256 = (path: string) =>
  new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });

const download = async () => {
  const response = await fetch(model.url);
  if (!response.ok || !response.body)
    throw new Error(`${model.url}: ${response.status} ${response.statusText}`);
  const partial = `${target}.partial`;
  await writeFile(partial, response.body);
  const actual = await sha256(partial);
  if (actual !== model.sha256)
    throw new Error(`${model.file}: expected sha256 ${model.sha256}, got ${actual}`);
  await rename(partial, target);
};

await mkdir(dirname(target), { recursive: true });
if (existsSync(target) && (await sha256(target)) === model.sha256)
  console.log(`${model.file} is up to date`);
else {
  console.log(`downloading ${model.file}`);
  await download();
}
