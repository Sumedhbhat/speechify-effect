import { describe, PlatformError } from "@speechify/protocol";
import { type ModelFile, Models, type Progress } from "@speechify/dictation/models";
import { Effect, Layer } from "effect";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, type WriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";

const stallTimeout = "60 seconds";

const fail = (what: string) => (cause: unknown) =>
  new PlatformError({ message: `${what}: ${describe(cause)}` });

const attempt = <A>(what: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: fail(what) }).pipe(
    Effect.timeoutOrElse({
      duration: stallTimeout,
      orElse: () =>
        Effect.fail(new PlatformError({ message: `${what}: no progress for a minute` })),
    }),
  );

const digestOf = (path: string) =>
  new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });

const openPartial = (path: string) =>
  Effect.acquireRelease(
    Effect.sync(() => createWriteStream(path).on("error", () => undefined)),
    (file) => Effect.sync(() => file.destroy()),
  );

const write = (file: WriteStream, chunk: Uint8Array) =>
  new Promise<void>((resolve, reject) =>
    file.write(chunk, (error) => (error ? reject(error) : resolve())),
  );

const finish = (file: WriteStream) =>
  new Promise<void>((resolve, reject) =>
    file.end((error?: Error | null) => (error ? reject(error) : resolve())),
  );

const openBody = (model: ModelFile) =>
  Effect.gen(function* () {
    const response = yield* attempt(`downloading ${model.file}`, (signal) =>
      fetch(model.url, { signal }),
    );
    if (!response.ok || !response.body) {
      return yield* new PlatformError({
        message: `downloading ${model.file}: HTTP ${response.status}`,
      });
    }
    const total = Number(response.headers.get("content-length") ?? 0);
    const reader = yield* Effect.acquireRelease(
      Effect.sync(() => response.body!.getReader()),
      (opened) => Effect.promise(() => opened.cancel()).pipe(Effect.ignore),
    );
    return { reader, total };
  });

const download = (model: ModelFile, partial: string, progress: Progress) =>
  Effect.gen(function* () {
    const { reader, total } = yield* openBody(model);
    const file = yield* openPartial(partial);
    const hash = createHash("sha256");
    let received = 0;
    while (true) {
      const { done, value } = yield* attempt(`downloading ${model.file}`, () => reader.read());
      if (done) break;
      hash.update(value);
      yield* attempt(`writing ${partial}`, () => write(file, value));
      received += value.length;
      yield* progress(received, total);
    }
    yield* attempt(`writing ${partial}`, () => finish(file));
    return hash.digest("hex");
  }).pipe(Effect.scoped);

const removePartial = (partial: string) =>
  Effect.promise(() => rm(partial, { force: true })).pipe(Effect.ignore);

const ensureIn = (dir: string) => (model: ModelFile, progress: Progress) =>
  Effect.gen(function* () {
    const target = join(dir, model.file);
    if (
      existsSync(target) &&
      (yield* attempt(`checking ${target}`, () => digestOf(target))) === model.sha256
    ) {
      return target;
    }
    yield* attempt(`creating ${dir}`, () => mkdir(dir, { recursive: true }));
    const partial = `${target}.${process.pid}.partial`;
    const digest = yield* download(model, partial, progress).pipe(
      Effect.onError(() => removePartial(partial)),
    );
    if (digest !== model.sha256) {
      yield* removePartial(partial);
      return yield* new PlatformError({
        message: `${model.file} has sha256 ${digest}, expected ${model.sha256}`,
      });
    }
    yield* attempt(`saving ${target}`, () => rename(partial, target));
    return target;
  });

export const ModelsIn = (dir: string) => Layer.succeed(Models, { ensure: ensureIn(dir) });
