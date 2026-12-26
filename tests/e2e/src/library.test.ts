import {
  changeVocabulary,
  defaultSettings,
  entryFor,
  type Event,
  Library,
  makeRemembering,
} from "@speechify/core";
import { LibraryIn } from "@speechify/os/library";
import { Effect, Queue, type Scope } from "effect";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const freshDir = () => mkdtempSync(join(tmpdir(), "speechify-library-"));

const inLibrary = <A, E>(dir: string, effect: Effect.Effect<A, E, Library | Scope.Scope>) =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(LibraryIn(dir))));

const isHistorySaved = (event: Event) => event._tag === "HistorySaved";

test("finished dictations are kept newest first", async () => {
  const dir = freshDir();
  const history = await inLibrary(
    dir,
    Effect.gen(function* () {
      const library = yield* Library;
      const saved = yield* Queue.unbounded<Event>();
      const feedback = yield* makeRemembering(library, {
        report: (event) => Queue.offer(saved, event).pipe(Effect.asVoid),
      });
      yield* feedback.report({ _tag: "Finished", dictation: 1, text: "First note." });
      yield* feedback.report({ _tag: "Cancelled", dictation: 1 });
      yield* feedback.report({ _tag: "Finished", dictation: 1, text: "" });
      yield* feedback.report({
        _tag: "Finished",
        dictation: 1,
        text: "Second note has four words.",
      });
      let count = 0;
      while (count < 2) if (isHistorySaved(yield* Queue.take(saved))) count++;
      return yield* library.history(10);
    }),
  );
  assert.deepEqual(
    history.map((entry) => entry.text),
    ["Second note has four words.", "First note."],
  );
  assert.equal(history[0]?.words, 5);
});

test("settings are saved and come back after a restart", async () => {
  const dir = freshDir();
  await inLibrary(
    dir,
    Effect.gen(function* () {
      const library = yield* Library;
      yield* library.setSettings({ ...defaultSettings, cleanup: false });
    }),
  );
  const reopened = await inLibrary(
    dir,
    Effect.gen(function* () {
      const library = yield* Library;
      return yield* library.settings;
    }),
  );
  assert.deepEqual(reopened, { ...defaultSettings, cleanup: false });
});

test("a damaged history line loses only itself", async () => {
  const dir = freshDir();
  const history = await inLibrary(
    dir,
    Effect.gen(function* () {
      const library = yield* Library;
      yield* library.record(entryFor("Before the crash.", 1));
      appendFileSync(join(dir, "history.jsonl"), '{"text":"cut of');
      yield* library.record(entryFor("After the crash.", 2));
      return yield* library.history(10);
    }),
  );
  assert.deepEqual(
    history.map((entry) => entry.text),
    ["After the crash.", "Before the crash."],
  );
});

const savedVocabulary = Effect.gen(function* () {
  const library = yield* Library;
  return yield* library.vocabulary;
});

const term = (written: string, heard: ReadonlyArray<string> = []) => ({ written, heard });

test("your words are saved with the latest entry winning", async () => {
  const dir = freshDir();
  const saved = await inLibrary(
    dir,
    changeVocabulary(() => [
      term("Priya", ["pria", "pre ya"]),
      term("iOS"),
      term(" ", ["nothing"]),
      term("Pria"),
      term("Priya", ["pree", "Pree"]),
      term("IOS"),
      term("iPhone"),
      term("Apple", ["iphone"]),
    ]),
  );
  const expected = [
    term("Pria"),
    term("Priya", ["pre ya", "pree"]),
    term("IOS"),
    term("Apple", ["iphone"]),
  ];
  assert.deepEqual(saved, expected);
  const reopened = await inLibrary(dir, savedVocabulary);
  assert.deepEqual(reopened, expected);
});

test("a damaged word list is kept aside", async () => {
  const dir = freshDir();
  writeFileSync(join(dir, "vocabulary.json"), '[{"written": ');
  const reopened = await inLibrary(dir, savedVocabulary);
  assert.deepEqual(reopened, []);
  assert.ok(existsSync(join(dir, "vocabulary.damaged.json")));
});

test("a word list from an older version loads, and a damaged one that can't be moved keeps the settings", async () => {
  const older = freshDir();
  writeFileSync(
    join(older, "vocabulary.json"),
    JSON.stringify([{ written: "iPhone" }, { written: "Priya", heard: ["pria"] }]),
  );
  assert.deepEqual(await inLibrary(older, savedVocabulary), [
    term("iPhone"),
    term("Priya", ["pria"]),
  ]);
  const stuck = freshDir();
  writeFileSync(
    join(stuck, "settings.json"),
    JSON.stringify({ ...defaultSettings, cleanup: false }),
  );
  writeFileSync(join(stuck, "vocabulary.json"), "[{");
  mkdirSync(join(stuck, "vocabulary.damaged.json"));
  const reopened = await inLibrary(
    stuck,
    Effect.gen(function* () {
      const library = yield* Library;
      return { settings: yield* library.settings, terms: yield* library.vocabulary };
    }),
  );
  assert.deepEqual(reopened, { settings: { ...defaultSettings, cleanup: false }, terms: [] });
});
