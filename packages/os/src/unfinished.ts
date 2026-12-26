import { describe, type Kept, PlatformError, sampleRate, Unfinished } from "@speechify/core";
import { Effect, Layer } from "effect";
import {
  type FileHandle,
  mkdir,
  open,
  readdir,
  readFile,
  truncate,
  unlink,
} from "node:fs/promises";
import { join } from "node:path";

const folder = "unfinished";
const headerBytes = 44;
const firstChunk = 12;
const chunkHeader = 8;
const loudest = 32_767;

const attempt = <A>(what: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new PlatformError({ message: `${what}: ${describe(cause)}` }),
  });

const header = () => {
  const bytes = Buffer.alloc(headerBytes);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(headerBytes - chunkHeader, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  return bytes;
};

const pcm = (audio: Float32Array) => {
  const bytes = Buffer.alloc(audio.length * 2);
  audio.forEach((sample, index) =>
    bytes.writeInt16LE(Math.trunc(Math.max(-1, Math.min(1, sample)) * loudest), index * 2),
  );
  return bytes;
};

const sizes = (dataBytes: number) => {
  const riff = Buffer.alloc(4);
  riff.writeUInt32LE(headerBytes - chunkHeader + dataBytes);
  const data = Buffer.alloc(4);
  data.writeUInt32LE(dataBytes);
  return { riff, data };
};

const samplesIn = (bytes: Buffer) => {
  for (let at = firstChunk; at + chunkHeader <= bytes.length;) {
    const size = bytes.readUInt32LE(at + 4);
    if (bytes.toString("ascii", at, at + 4) === "data") {
      const start = at + chunkHeader;
      const count = Math.floor((bytes.length - start) / 2);
      return Float32Array.from(
        { length: count },
        (_, i) => bytes.readInt16LE(start + i * 2) / 32_768,
      );
    }
    at += chunkHeader + size + (size % 2);
  }
  return new Float32Array();
};

const emptied = (path: string) =>
  attempt(`emptying ${path}`, () => truncate(path, headerBytes)).pipe(Effect.ignore);

const remove = (path: string) =>
  attempt(`deleting ${path}`, () => unlink(path)).pipe(
    Effect.catch((error) =>
      error.message.includes("ENOENT")
        ? Effect.void
        : Effect.andThen(
            emptied(path),
            Effect.logWarning("could not delete a written-down recording", error.message),
          ),
    ),
  );

const writeAll = async (file: FileHandle, bytes: Buffer, position: number) => {
  for (let done = 0; done < bytes.length;) {
    const { bytesWritten } = await file.write(bytes, done, bytes.length - done, position + done);
    done += bytesWritten;
  }
};

const createFree = async (dir: string) => {
  const stamp = Date.now();
  for (let tried = 0; ; tried += 1) {
    const name = `${stamp}-${tried}`;
    try {
      return {
        name,
        path: join(dir, `${name}.wav`),
        file: await open(join(dir, `${name}.wav`), "wx"),
      };
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
    }
  }
};

const keptIn = (name: string, path: string, file: FileHandle) => {
  let written = 0;
  let closing: Promise<void> | undefined;
  const closed = Effect.promise(() => (closing ??= file.close().catch(() => undefined)));
  const kept: Kept = {
    name,
    read: Effect.map(
      attempt(`reading ${path}`, () => readFile(path)),
      samplesIn,
    ),
    append: (audio) =>
      attempt(`keeping ${path}`, async () => {
        const bytes = pcm(audio);
        await writeAll(file, bytes, headerBytes + written);
        written += bytes.length;
        const { riff, data } = sizes(written);
        await writeAll(file, riff, 4);
        await writeAll(file, data, 40);
      }),
    forget: Effect.andThen(closed, remove(path)),
  };
  return { kept, closed };
};

const begin = (dir: string) =>
  Effect.gen(function* () {
    yield* attempt(`creating ${dir}`, () => mkdir(dir, { recursive: true }));
    const { kept } = yield* Effect.acquireRelease(
      attempt(`starting a recording in ${dir}`, async () => {
        const { name, path, file } = await createFree(dir);
        try {
          await writeAll(file, header(), 0);
        } catch (cause) {
          await file.close();
          throw cause;
        }
        return keptIn(name, path, file);
      }),
      ({ closed }) => closed,
    );
    return kept;
  });

const leftOver = (dir: string) =>
  attempt(`listing ${dir}`, () => readdir(dir)).pipe(
    Effect.map((names) =>
      names
        .filter((name) => name.endsWith(".wav"))
        .toSorted()
        .map((file) => {
          const path = join(dir, file);
          return {
            name: file.slice(0, -".wav".length),
            read: Effect.map(
              attempt(`reading ${path}`, () => readFile(path)),
              samplesIn,
            ),
            forget: remove(path),
          };
        }),
    ),
    Effect.catch((error) =>
      error.message.includes("ENOENT")
        ? Effect.succeed([])
        : Effect.as(
            Effect.logWarning("unfinished recordings could not be listed", error.message),
            [],
          ),
    ),
  );

export const UnfinishedIn = (dataDir: string) =>
  Layer.succeed(Unfinished, {
    begin: begin(join(dataDir, folder)),
    leftOver: leftOver(join(dataDir, folder)),
  });
