import {
  defaultSettings,
  describe,
  LearnedTable,
  Library,
  mergeLearned,
  PlatformError,
  resolveTerms,
  sampleRate,
  Saved,
  Settings,
  type Term,
  Vocabulary,
} from "@speechify/core";
import { Effect, Layer, Option, Ref, Schema } from "effect";
import { appendFile, mkdir, open, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { encodeFlac } from "./flac.ts";

const settingsFile = "settings.json";
const historyFile = "history.jsonl";
const vocabularyFile = "vocabulary.json";
const recordingsDir = "recordings";
const learnedDir = "learned";
const largest = 32_767;
const smallest = -32_768;
const decodeTable = Schema.decodeUnknownEffect(Schema.fromJsonString(LearnedTable));

const decodeSaved = Schema.decodeUnknownOption(Schema.fromJsonString(Saved));
const encodeSaved = Schema.encodeSync(Schema.fromJsonString(Saved));

const savedIn = (lines: string) =>
  lines.split("\n").flatMap((line) => Option.toArray(decodeSaved(line)));

const attempt = <A>(what: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new PlatformError({ message: `${what}: ${describe(cause)}` }),
  });

const isMissing = (error: PlatformError) => error.message.includes("ENOENT");

const readOrEmpty = (path: string) =>
  attempt(`reading ${path}`, () => readFile(path, "utf8")).pipe(
    Effect.catchIf(isMissing, () => Effect.succeed("")),
  );

const writeWhole = (path: string, contents: string | Uint8Array) =>
  attempt(`writing ${path}`, async () => {
    await writeFile(`${path}.partial`, contents);
    await rename(`${path}.partial`, path);
  });

const endsWithNewline = async (path: string) => {
  const file = await open(path, "a+");
  try {
    const { size } = await file.stat();
    if (size === 0) return true;
    const last = Buffer.alloc(1);
    await file.read(last, 0, 1, size - 1);
    return last[0] === 0x0a;
  } finally {
    await file.close();
  }
};

const appendLine = async (path: string, line: string) => {
  const start = (await endsWithNewline(path)) ? "" : "\n";
  await appendFile(path, `${start}${line}\n`);
};

const loadOrDefault = <A>(path: string, schema: Schema.Codec<A, unknown>, fallback: A) =>
  Effect.gen(function* () {
    const saved = yield* readOrEmpty(path);
    if (saved === "") return fallback;
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(schema))(saved);
    if (Option.isSome(decoded)) return decoded.value;
    const damaged = path.replace(/\.json$/, ".damaged.json");
    yield* attempt(`keeping ${path}`, () => rename(path, damaged)).pipe(
      Effect.andThen(Effect.logWarning(`${path} could not be read; kept it as ${damaged}`)),
      Effect.catch((error) =>
        Effect.logWarning(`${path} could not be read or kept aside: ${error.message}`),
      ),
    );
    return fallback;
  });

const deviceTable = (path: string) =>
  readOrEmpty(path).pipe(
    Effect.flatMap(decodeTable),
    Effect.map(({ entries }) => [{ device: basename(path, ".json"), entries }]),
    Effect.catch((error) =>
      Effect.as(Effect.logWarning(`skipped learned words in ${path}: ${error.message}`), []),
    ),
  );

const learnedIn = (dir: string) =>
  attempt(`listing ${dir}`, () => readdir(dir)).pipe(
    Effect.catchIf(isMissing, () => Effect.succeed([])),
    Effect.flatMap((names) =>
      Effect.forEach(names.filter((name) => name.endsWith(".json")).toSorted(), (name) =>
        deviceTable(join(dir, name)),
      ),
    ),
    Effect.map((tables) => mergeLearned(tables.flat())),
    Effect.catch((error) =>
      Effect.as(Effect.logWarning(`learned words could not be read: ${error.message}`), []),
    ),
  );

const pcmOf = (audio: Float32Array) => {
  const samples = new Int16Array(audio.length);
  for (let i = 0; i < audio.length; i++)
    samples[i] = Math.round(Math.min(largest, Math.max(smallest, (audio[i] ?? 0) * -smallest)));
  return samples;
};

const keepRecordingIn = (dir: string, name: string, audio: Float32Array) =>
  attempt(`creating ${dir}`, () => mkdir(dir, { recursive: true })).pipe(
    Effect.andThen(Effect.sync(() => encodeFlac(pcmOf(audio), sampleRate))),
    Effect.flatMap((flac) => writeWhole(join(dir, name), flac)),
  );

export const LibraryIn = (dir: string) =>
  Layer.effect(
    Library,
    Effect.gen(function* () {
      yield* attempt(`creating ${dir}`, () => mkdir(dir, { recursive: true }));
      const settings = yield* Ref.make(
        yield* loadOrDefault(join(dir, settingsFile), Settings, defaultSettings),
      );
      const vocabulary = yield* Ref.make(
        resolveTerms(yield* loadOrDefault(join(dir, vocabularyFile), Vocabulary, [])),
      );
      return {
        settings: Ref.get(settings),
        setSettings: (next: Settings) =>
          writeWhole(join(dir, settingsFile), JSON.stringify(next, null, 2)).pipe(
            Effect.andThen(Ref.set(settings, next)),
          ),
        record: (saved: Saved) =>
          attempt("saving the dictation", () =>
            appendLine(join(dir, historyFile), encodeSaved(saved)),
          ),
        keepRecording: (name: string, audio: Float32Array) =>
          keepRecordingIn(join(dir, recordingsDir), name, audio),
        learned: learnedIn(join(dir, learnedDir)),
        hasRecorded: (recording: string) =>
          Effect.map(readOrEmpty(join(dir, historyFile)), (lines) =>
            savedIn(lines).some((saved) => saved.recording === recording),
          ),
        history: (newest: number) =>
          Effect.map(readOrEmpty(join(dir, historyFile)), (lines) =>
            savedIn(lines)
              .toReversed()
              .slice(0, newest)
              .map(({ text, at, words }) => ({ text, at, words })),
          ),
        vocabulary: Ref.get(vocabulary),
        setVocabulary: (terms: ReadonlyArray<Term>) => {
          const resolved = resolveTerms(terms);
          return writeWhole(join(dir, vocabularyFile), JSON.stringify(resolved, null, 2)).pipe(
            Effect.andThen(Ref.set(vocabulary, resolved)),
          );
        },
      };
    }),
  );
