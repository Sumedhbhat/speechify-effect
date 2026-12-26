import { defaultSettings, entryFor, type Event, Library, makeRemembering } from "@speechify/core";
import { LibraryIn } from "@speechify/os/library";
import { Effect, Queue, type Scope } from "effect";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync } from "node:fs";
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
      yield* feedback.report({ _tag: "Finished", text: "First note." });
      yield* feedback.report({ _tag: "Cancelled" });
      yield* feedback.report({ _tag: "Finished", text: "" });
      yield* feedback.report({ _tag: "Finished", text: "Second note has four words." });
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
