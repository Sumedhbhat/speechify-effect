import { inMemoryUserData, UserData } from "@speechify/user-data";
import { Effect } from "effect";
import { defaultSettings, type Message } from "@speechify/protocol";
import { startApp } from "@speechify/harness";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const announced = (messages: ReadonlyArray<Message>) =>
  messages.flatMap((message) =>
    message._tag === "Numbered" &&
    (message.event._tag === "SettingsChanged" || message.event._tag === "VocabularyChanged")
      ? [message.event]
      : [],
  );

const term = (written: string, heard: ReadonlyArray<string> = []) => ({ written, heard });

test("settings and words are saved, resolved and come back after a restart", async () => {
  const first = await startApp();
  try {
    await first.ask({ _tag: "ChangeSettings", id: "cleanup", changes: { cleanup: false } });
    for (const [index, added] of [
      term("Priya", ["pria", "pre ya"]),
      term("iOS"),
      term("Pria"),
      term("Priya", ["pree", "Pree"]),
      term("IOS"),
      term("Apple", ["iphone"]),
    ].entries())
      await first.ask({ _tag: "AddTerm", id: `add ${index}`, term: added });
    const removed = await first.ask({ _tag: "RemoveTerm", id: "remove", written: "Apple" });
    assert.equal(removed._tag === "Answer" && removed.error, undefined);
  } finally {
    await first.close();
  }
  const again = await startApp({ data: first.data });
  try {
    await again.ask({ _tag: "Replay", id: "replay" });
    assert.deepEqual(announced(again.messages), [
      { _tag: "SettingsChanged", settings: { ...defaultSettings, cleanup: false } },
      {
        _tag: "VocabularyChanged",
        terms: [term("Pria"), term("Priya", ["pre ya", "pree"]), term("IOS")],
      },
    ]);
  } finally {
    await again.close();
  }
});

test("damaged files lose only what is damaged", async () => {
  const app = await startApp({ seed: "damaged" });
  try {
    const history = await app.ask({ _tag: "History", id: "history" });
    assert.deepEqual(history._tag === "History" && history.entries.map((entry) => entry.text), [
      "After the crash.",
      "Before the crash.",
    ]);
    assert.deepEqual(announced(app.messages), [
      { _tag: "SettingsChanged", settings: { ...defaultSettings, cleanup: false } },
      { _tag: "VocabularyChanged", terms: [] },
    ]);
    assert.ok(existsSync(join(app.data, "vocabulary.damaged.json")));
  } finally {
    await app.close();
  }
});

test("temporary storage keeps preferences, word edits and recording IDs without a file system", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const data = yield* UserData;
      yield* data.changeSettings({ cleanup: false });
      yield* data.changeSettings({ key: "RightAlt" });
      assert.deepEqual(yield* data.settings, {
        ...defaultSettings,
        cleanup: false,
        key: "RightAlt",
      });
      yield* data.addTerm(term("Priya", ["pria"]));
      yield* data.addTerm(term("Priya", ["pree"]));
      assert.deepEqual(yield* data.vocabulary, [term("Priya", ["pria", "pree"])]);
      yield* data.removeTerm("priya");
      assert.deepEqual(yield* data.vocabulary, []);
      yield* data.record("first");
      yield* data.record("two words", "unfinished.wav");
      assert.equal(yield* data.hasRecorded("unfinished.wav"), true);
      assert.equal(yield* data.hasRecorded("other.wav"), false);
      const entries = yield* data.history(1);
      assert.equal(entries.length, 1);
      assert.equal(entries[0]?.text, "two words");
      assert.equal(entries[0]?.words, 2);
    }).pipe(Effect.provide(inMemoryUserData)),
  );
});
