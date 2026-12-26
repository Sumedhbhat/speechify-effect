import { Chat, type Term, type TextChoices, TextPipeline } from "@speechify/core";
import { Effect, Layer } from "effect";
import assert from "node:assert/strict";
import { test } from "node:test";

const applied = (text: string, choices: TextChoices) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const pipeline = yield* TextPipeline;
      return (yield* pipeline.clean(text, choices)).text;
    }).pipe(Effect.provide(TextPipeline.layer.pipe(Layer.provide(Chat.unavailable)))),
  );

const cleaned = (text: string) => applied(text, { cleanup: true, terms: [] });

const withTerms = (
  terms: ReadonlyArray<readonly [string, ReadonlyArray<string>]>,
  cleanup = false,
) => {
  const asTerms: ReadonlyArray<Term> = terms.map(([written, heard]) => ({ written, heard }));
  return (text: string) => applied(text, { cleanup, terms: asTerms });
};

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

test("your words replace what was misheard", async () => {
  const words = withTerms([
    ["Priya", ["pria", "pre ya", "priya"]],
    ["Kubernetes", ["cooper netties"]],
    ["PostgreSQL", []],
    ["Pre-release", ["pre ya know"]],
  ]);
  assert.equal(
    await words("Ask pria about the cooper netties setup."),
    "Ask Priya about the Kubernetes setup.",
  );
  assert.equal(
    await words("We moved to postgresql, (pre ya) said."),
    "We moved to PostgreSQL, (Priya) said.",
  );
  assert.equal(
    await words("pria's laptop and priya\u2019s desk"),
    "Priya's laptop and Priya\u2019s desk",
  );
  assert.equal(await words("pre ya know it"), "Pre-release it");
  assert.equal(await words("A priority prior to that."), "A priority prior to that.");
  assert.equal(await words("pre, ya know.\npre\nya"), "pre, ya know.\npre\nya");
});

test("terms with symbols keep their own spelling", async () => {
  const words = withTerms([
    ["C++", ["c plus plus"]],
    [".NET", ["dot net"]],
    ["Dr.", []],
    ["R&D", ["r & d"]],
    ["@priya", []],
  ]);
  assert.equal(
    await words("I wrote it in C++ and plan c failed."),
    "I wrote it in C++ and plan c failed.",
  );
  assert.equal(await words("c plus plus, dot net and .NET."), "C++, .NET and .NET.");
  assert.equal(await words("Dr. Lee runs r & d."), "Dr. Lee runs R&D.");
  assert.equal(await words("Ping @Priya now."), "Ping @priya now.");
});

test("ordinary words and untouched text are left alone", async () => {
  const words = withTerms([
    ["Will", []],
    ["IT", []],
    ["US", ["u s"]],
    ["Priya", ["pria"]],
    ["Example", ["cafe"]],
    ["Cr\u00e8me br\u00fbl\u00e9e", []],
  ]);
  assert.equal(await words("I will call you."), "I will call you.");
  assert.equal(
    await words("I think it is fine and it's done. Tell us."),
    "I think it is fine and it's done. Tell us.",
  );
  assert.equal(await words("made in the u s"), "made in the US");
  assert.equal(await words("Wait ... what  ,  x"), "Wait ... what  ,  x");
  assert.equal(await words("Hi  there ,\tfriend !\r\npria"), "Hi  there ,\tfriend !\r\nPriya");
  assert.equal(await words("cafe\u0301 opens"), "cafe\u0301 opens");
  assert.equal(
    await words("a cre\u0300me bru\u0302le\u0301e please"),
    "a Cr\u00e8me br\u00fbl\u00e9e please",
  );
});

test("cleanup cannot break your words", async () => {
  const words = withTerms(
    [
      ["Uber", ["uh ber"]],
      ["Bora Bora", []],
      ["kubectl", ["cube control"]],
      ["npm", []],
      ["UM", []],
      ["Priya", ["pria"]],
    ],
    true,
  );
  assert.equal(await words("call an uh ber now"), "Call an Uber now");
  assert.equal(await words("cube control get pods"), "kubectl get pods");
  assert.equal(await words("um, npm install it"), "npm install it");
  assert.equal(
    await words("UM is a university, um, in Michigan."),
    "UM is a university, in Michigan.",
  );
  assert.equal(await words("the pria pria said"), "The Priya said");
  assert.equal(
    await words("we flew to bora bora, uh, last year"),
    "We flew to Bora Bora, last year",
  );
});

test("a looser alias never eats a term's symbols", async () => {
  const words = withTerms([
    ["C++", []],
    ["See", ["c"]],
    [".NET", []],
    ["Network", ["net"]],
    ["Dr.", ["doctor"]],
    ["iPhone", ["eye phone"]],
    ["Hello", ["pre ya"]],
    ["\u0085", ["hi"]],
  ]);
  assert.equal(await words("c++ and C# and c."), "C++ and C# and See.");
  assert.equal(await words("use .net on the net"), "use .NET on the Network");
  assert.equal(await words("Ask the doctor."), "Ask the Dr.");
  assert.equal(await words("EYE PHONE\u2019S screen"), "iPhone\u2019S screen");
  assert.equal(await words("pre\u0085ya hi"), "pre\u0085ya hi");
});

test("cleanup keeps names you saved even when they look like fillers or stutters", async () => {
  const words = withTerms(
    [
      ["Um", ["eom"]],
      ["foo foo", ["fufu"]],
    ],
    true,
  );
  assert.equal(await words("call eom tomorrow"), "Call Um tomorrow");
  assert.equal(await words("fufu"), "foo foo");
});

test("proof: a failure on macOS lets the later parts run", () => {
  assert.notEqual(process.platform, "darwin");
});
