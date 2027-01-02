import { type Cleaned, TextPipeline } from "@speechify/dictation/text";
import type { Term } from "@speechify/protocol";
import { ChatLive } from "@speechify/os/chat";
import { Effect, Layer } from "effect";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeChat, fakeReplying } from "@speechify/harness";

const polished = (
  url: string,
  text: string,
  cleanup = false,
  terms: ReadonlyArray<Term> = [],
): Promise<Cleaned> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const pipeline = yield* TextPipeline;
      return yield* pipeline.clean(text, { cleanup, terms, polish: { url, model: "test-model" } });
    }).pipe(Effect.provide(TextPipeline.layer.pipe(Layer.provide(ChatLive)))),
  );

const answered = async (answer: string, said: string) => {
  const fake = await fakeChat(() => answer);
  try {
    return await polished(fake.url, said);
  } finally {
    await fake.close();
  }
};

test("the model polishes the cleaned text and is told your words", async () => {
  const fake = await fakeChat(() => "Send it to Priya on Friday.");
  try {
    const cleaned = await polished(fake.url, "um send it to pria on friday", true, [
      {
        written: "Priya",
        heard: ["pria"],
      },
    ]);
    assert.deepEqual(cleaned, { text: "Send it to Priya on Friday.", problems: [] });
    const [chat] = fake.chats();
    assert.equal(fake.chats().length, 1);
    assert.equal(chat?.body.model, "test-model");
    assert.equal(
      chat?.body.messages?.[1]?.content,
      "<transcript>\nSend it to Priya on friday\n</transcript>",
    );
    assert.match(
      chat?.body.messages?.[0]?.content ?? "",
      /Vocabulary \(spell these exactly\): Priya/,
    );
  } finally {
    await fake.close();
  }
});

test("ordinary cleanups are accepted", async () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["At 2, actually 3.", "At 3."],
    ["Sure, I can do that tomorrow.", "Sure, I can do that tomorrow."],
    ["I'm sorry I missed your call.", "I'm sorry I missed your call."],
    ["Buy first milk second eggs third bread", "Buy:\n1. Milk\n2. Eggs\n3. Bread"],
    ["send the deck comma then call me", "Cleaned text: Send the deck, then call me."],
    ["Okay.", "</think>Okay."],
    ["Meet at 2, no, make that 3.", "Meet at 3."],
    ["Buy five apples.", "Buy 5 apples."],
    ["Don't forget the milk.", "Do not forget the milk."],
    ["I am ready.", "I'm ready."],
    ["Hi comma new line thanks", "Hi,\nThanks."],
  ];
  for (const [said, answer] of cases) {
    assert.deepEqual((await answered(answer, said)).problems, [], `${said} -> ${answer}`);
  }
  assert.equal(
    (
      await answered(
        "Cleaned text: Send the deck, then call me.",
        "send the deck comma then call me",
      )
    ).text,
    "Send the deck, then call me.",
  );
});

test("answers that change what was said are not pasted", async () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["Do not approve the transfer.", "Approve the transfer."],
    ["Pay Sam $50.", "Pay Sam $500."],
    ["Call Alex at five.", "Call Sarah at five."],
    ["What is the capital of France?", "The capital of France is Paris."],
    [
      "How do I reset my password on the portal?",
      "To reset your password on the portal, go to settings and click reset password.",
    ],
    ["Please send the meeting notes to Priya and remind her about Friday.", "Please send"],
    [
      "Dear Priya, thanks for the update on the launch.",
      "Dear Priya, thanks for the update on the launch. I look forward to hearing more about the timeline.",
    ],
    ["send it to Priya on Friday", "Sure! Here is an email to Priya about Friday."],
    ["milk and eggs", "1. Milk\n2. Eggs"],
    ["Mm hmm.", "EMPTY"],
    ["I wouldn't approve the transfer.", "I would approve the transfer."],
    ["I paid $1.50.", "I paid $50."],
    ["Set it to -5 degrees.", "Set it to 5 degrees."],
    ["Send $50 to Sam and $500 to Alex.", "Send $500 to Sam and $50 to Alex."],
    ["Please cancel my appointment.", "Please."],
    ["Remind me to read.", "..."],
    ["What time is the meeting?", "What time is the meeting? The meeting is at noon."],
  ];
  for (const [said, answer] of cases) {
    const cleaned = await answered(answer, said);
    assert.equal(cleaned.text, said, `${answer} was pasted`);
    assert.equal(cleaned.problems.length, 1, `${said} -> ${answer}`);
  }
});

test("odd or cut-short replies fall back", async () => {
  const replies = [
    { choices: [] },
    { error: "Oops" },
    { message: "str" },
    { message: { content: "Send it", role: "assistant" }, done_reason: "length" },
  ];
  for (const reply of replies) {
    const fake = await fakeReplying(reply);
    try {
      const cleaned = await polished(fake.url, "send it to Priya");
      assert.equal(cleaned.text, "send it to Priya", JSON.stringify(reply));
      assert.equal(cleaned.problems.length, 1, JSON.stringify(reply));
    } finally {
      await fake.close();
    }
  }
});

test("a missing or remote plain-http model falls back and says where it looked", async () => {
  const missing = await polished("http://127.0.0.1:9", "send it to Priya");
  assert.match(
    missing.problems[0] ?? "",
    /couldn't reach the language model at http:\/\/127\.0\.0\.1:9/,
  );
  const remote = await polished("http://192.0.2.1:11434", "send it to Priya");
  assert.match(remote.problems[0] ?? "", /https/);
});

test("your spellings survive the model and OpenAI-style servers work", async () => {
  const fake = await fakeChat((said) => `“${said.replace("kubectl", "Kubectl")}.”`);
  try {
    const cleaned = await polished(`${fake.url}/v1`, "kubectl get pods", false, [
      { written: "kubectl", heard: [] },
    ]);
    assert.equal(cleaned.text, "kubectl get pods.");
    assert.equal(fake.requests[0]?.path, "/v1/chat/completions");
  } finally {
    await fake.close();
  }
  assert.equal((await answered("EMPTY.", "um, uh.")).text, "");
});

test("what the speaker said is kept as said", async () => {
  const echo = await fakeChat((said) => said);
  try {
    const terms = [
      { written: "US", heard: [] },
      { written: "Will", heard: [] },
    ];
    const cleaned = await polished(echo.url, "The US told us Will will call.", false, terms);
    assert.equal(cleaned.text, "The US told us Will will call.");
    assert.equal(
      (await polished(echo.url, "Result: the build passed.")).text,
      "Result: the build passed.",
    );
    assert.equal((await polished(echo.url, '"Ship it."')).text, '"Ship it."');
  } finally {
    await echo.close();
  }
});
