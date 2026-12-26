import { TextPipeline } from "@speechify/core";
import { Effect } from "effect";
import assert from "node:assert/strict";
import { test } from "node:test";

const cleaned = (text: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const pipeline = yield* TextPipeline;
      return yield* pipeline.clean(text);
    }).pipe(Effect.provide(TextPipeline.rules)),
  );

test("fillers are removed and the sentence still reads", async () => {
  assert.equal(
    await cleaned("Um, so uh I think we should go with the second option."),
    "So I think we should go with the second option.",
  );
  assert.equal(await cleaned("Erm. Okay."), "Okay.");
  assert.equal(await cleaned("Uh, um."), "");
  assert.equal(await cleaned("That is done, um."), "That is done.");
  assert.equal(await cleaned("Hello\num next line"), "Hello\nNext line");
  assert.equal(await cleaned("Hi , um."), "Hi.");
  assert.equal(await cleaned("It works. Um, the next thing."), "It works. The next thing.");
});

test("words that only look like fillers stay", async () => {
  assert.equal(await cleaned("Go to the ER."), "Go to the ER.");
  assert.equal(await cleaned("Cut it to 5 mm."), "Cut it to 5 mm.");
  assert.equal(await cleaned("Ah, I see."), "Ah, I see.");
});

test("stutters collapse but words meant twice stay", async () => {
  assert.equal(await cleaned("I I think the the plan is fine."), "I think the plan is fine.");
  assert.equal(await cleaned("It works. The the plan holds."), "It works. The plan holds.");
  assert.equal(await cleaned("What it is is simple."), "What it is is simple.");
  assert.equal(
    await cleaned("He had had enough, very very much."),
    "He had had enough, very very much.",
  );
  assert.equal(
    await cleaned("We need to fix the login, the login page bug."),
    "We need to fix the login, the login page bug.",
  );
  assert.equal(await cleaned("Say “the the truth”."), "Say “the truth”.");
  assert.equal(await cleaned("Press 1 1 2 then C C++."), "Press 1 1 2 then C C++.");
});

test("names, paths and links keep their shape", async () => {
  assert.equal(await cleaned("iPhone sales rose."), "iPhone sales rose.");
  assert.equal(
    await cleaned("open .env and https://example.com/a_b"),
    "Open .env and https://example.com/a_b",
  );
  assert.equal(await cleaned("hello , world ."), "Hello, world.");
  assert.equal(await cleaned("src/ holds it, use /etc etc."), "src/ holds it, use /etc etc.");
  assert.equal(await cleaned("one\rtwo\u2028three"), "One\nTwo\nThree");
});

test("ordinary sentences and line breaks are left alone", async () => {
  const text = "Hi Priya,\nThanks for the update. I'll review it today.";
  assert.equal(await cleaned(text), text);
  assert.equal(
    await cleaned("Actually, I think we're fine with the current plan."),
    "Actually, I think we're fine with the current plan.",
  );
});
