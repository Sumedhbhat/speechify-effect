import { type Event, type SettingsChanges, type Term, type Timing } from "@speechify/protocol";
import { type App, type Clip, clips, errorRate, fakeChat, startApp } from "@speechify/harness";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

const mostWordsWrong = 0.15;
const shortestPressMillis = 300;

let app: App;

before(async () => {
  app = await startApp();
  await app.waitFor("Ready");
});

after(() => app.close());

const timingsIn = (events: ReadonlyArray<Event>): Array<Timing> =>
  events.flatMap((event) => (event._tag === "Timed" ? [event.timing] : []));

const allTimings = () =>
  app.messages.flatMap((message) =>
    message._tag === "Numbered" ? timingsIn([message.event]) : [],
  );

const pastesClip = async (clip: Clip) => {
  await app.waitFor("Finished");
  const pasted = await app.nextPaste();
  assert.ok(errorRate(clip.transcript, pasted) <= mostWordsWrong, `pasted: ${pasted}`);
  await app.waitFor("Timed");
  return pasted;
};

const choose = async (changes: SettingsChanges, terms: ReadonlyArray<Term> = []) => {
  const answer = await app.ask({ _tag: "ChangeSettings", id: crypto.randomUUID(), changes });
  assert.equal(answer._tag === "Answer" && answer.error, undefined);
  for (const term of terms) await app.ask({ _tag: "AddTerm", id: crypto.randomUUID(), term });
};

const restoreDefaults = async (terms: ReadonlyArray<Term> = []) => {
  await choose({ key: "RightShift", handsFree: false, polish: false });
  for (const term of terms)
    await app.ask({ _tag: "RemoveTerm", id: crypto.randomUUID(), written: term.written });
};

test("speech streams while the key is held, is pasted on release and kept in history", async () => {
  const errors: Array<number> = [];
  for (const clip of clips) {
    const heard = await app.hold(clip);
    assert.ok(
      heard.some((event) => event._tag === "Heard"),
      `${clip.audio}: no live text before release`,
    );
    await app.waitFor("Finished");
    const pasted = await app.nextPaste();
    const wrong = errorRate(clip.transcript, pasted);
    console.log(`${wrong.toFixed(2)} ${clip.transcript} | ${pasted}`);
    errors.push(wrong);
    await app.waitFor("HistorySaved");
  }
  const average = errors.reduce((sum, wrong) => sum + wrong, 0) / errors.length;
  assert.ok(
    average <= mostWordsWrong,
    `average word error rate ${average.toFixed(2)} is above ${mostWordsWrong}`,
  );
  const history = await app.ask({ _tag: "History", id: "history" });
  assert.equal(history._tag === "History" && history.entries.length, clips.length);
});

test("a short tap pastes nothing", async () => {
  await app.tap();
  await app.waitFor("Cancelled");
  assert.deepEqual(await app.pastesSoFar(), []);
});

test("a press counts from 300 ms, and a moment shorter is dropped", async () => {
  const [clip] = clips;
  assert.ok(clip);
  await app.hold(clip, "RightShift", shortestPressMillis - 1);
  assert.equal(await app.ending(), "Cancelled");
  assert.deepEqual(await app.pastesSoFar(), []);
  await app.hold(clip, "RightShift", shortestPressMillis);
  assert.equal(await app.ending(), "Finished");
  const pasted = await app.nextPaste();
  assert.ok(errorRate(clip.transcript, pasted) <= mostWordsWrong, `pasted: ${pasted}`);
  await app.waitFor("Timed");
});

test("a second press while the first is still finishing is not lost, and each paste is timed once", async () => {
  const [first, second] = clips;
  assert.ok(first && second);
  const timedBefore = allTimings().length;
  await app.hold(first);
  await app.hold(second);
  const pasted = [await app.nextPaste(), await app.nextPaste()];
  assert.ok(errorRate(first.transcript, pasted[0] ?? "") <= mostWordsWrong, `first: ${pasted[0]}`);
  assert.ok(
    errorRate(second.transcript, pasted[1] ?? "") <= mostWordsWrong,
    `second: ${pasted[1]}`,
  );
  await app.tap();
  await app.waitFor("Cancelled");
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(allTimings().length - timedBefore, 2, "two pastes, two timings, none for the tap");
});

test("a double tap with the chosen key keeps listening until the next tap of that key", async () => {
  const [clip] = clips;
  assert.ok(clip);
  await choose({ key: "RightAlt", handsFree: true });
  try {
    await app.eventsSoFar();
    await app.doubleTap(clip, "RightAlt");
    await app.tapKey("RightShift");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(
      (await app.eventsSoFar()).filter((event) => event._tag === "Finished"),
      [],
      "another key does not end hands-free dictation",
    );
    await app.tapKey("RightAlt", 100);
    await pastesClip(clip);
  } finally {
    await restoreDefaults();
  }
});

test("a new word on its own is recognised, and removing it stops that", async () => {
  const clip = clips.find(({ transcript }) => transcript.includes("bodo"));
  assert.ok(clip);
  const added = [{ written: "Bodho", heard: [] }];
  await choose({}, added);
  const heard = await app.hold(clip);
  assert.ok(
    heard.some((event) => event._tag === "Heard"),
    "live text still shows before release",
  );
  assert.match(await pastesClip(clip), /\bBodho\b/);
  await restoreDefaults(added);
  await app.hold(clip);
  assert.match(await pastesClip(clip), /\bBodo\b/);
});

test("a tap followed by an ordinary hold ends on release, with your words and the model", async () => {
  const [, clip] = clips;
  assert.ok(clip);
  const understand = { written: "UNDERSTAND", heard: ["understand"] };
  const shouting = await fakeChat(async (said) => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return said.toUpperCase();
  });
  const timedBefore = allTimings().length;
  try {
    await choose({ handsFree: true, polish: true, polishUrl: shouting.url }, [understand]);
    await app.tapThenHold(clip, "RightShift");
    const pasted = await pastesClip(clip);
    assert.ok(pasted.includes("UNDERSTAND"), `your words apply: ${pasted}`);
    assert.equal(pasted, pasted.toUpperCase(), "the model's answer is pasted");
    assert.ok(
      shouting.requests.some((request) => request.path === "/api/generate"),
      "the model is woken on the press",
    );
    assert.equal(shouting.chats().length, 1, "one dictation asks the model once");
    const timed = allTimings().slice(timedBefore);
    assert.equal(timed.length, 1, `one pasted dictation is timed once: ${JSON.stringify(timed)}`);
    const [timing] = timed;
    assert.ok(timing && timing.polishMs >= 30, `polish time counted: ${JSON.stringify(timing)}`);
    assert.ok(
      timing.totalMs >= timing.recognitionMs + timing.cleanupMs + timing.polishMs + timing.pasteMs,
      `the time after release covers every part: ${JSON.stringify(timing)}`,
    );
  } finally {
    await restoreDefaults([understand]);
    await shouting.close();
  }
});

test("pastes come out in press order even when the first polish is slow", async () => {
  const [first, second] = clips;
  assert.ok(first && second);
  const secondAsked = Promise.withResolvers<void>();
  let asked = 0;
  let firstAnswered = false;
  let secondArrivedWhileFirstWaited = false;
  const slowFirst = await fakeChat(async (said) => {
    asked += 1;
    if (asked === 1) {
      await secondAsked.promise;
      firstAnswered = true;
    } else {
      secondArrivedWhileFirstWaited = !firstAnswered;
      secondAsked.resolve();
    }
    return said;
  });
  try {
    await choose({ polish: true, polishUrl: slowFirst.url });
    const seenBefore = app.messages.length;
    await app.hold(first);
    await app.hold(second);
    const pasted = [await app.nextPaste(), await app.nextPaste()];
    assert.ok(errorRate(first.transcript, pasted[0] ?? "") <= mostWordsWrong, `1: ${pasted[0]}`);
    assert.ok(errorRate(second.transcript, pasted[1] ?? "") <= mostWordsWrong, `2: ${pasted[1]}`);
    assert.ok(secondArrivedWhileFirstWaited, "the second polish starts while the first waits");
    const since = (tag: string) =>
      app.messages
        .slice(seenBefore)
        .filter((message) => message._tag === "Numbered" && message.event._tag === tag);
    const giveUpAt = Date.now() + 30_000;
    while (since("Timed").length < 2) {
      assert.ok(Date.now() < giveUpAt, "both pastes are timed");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const unpolished = since("Unpolished");
    assert.deepEqual(unpolished, [], "both dictations were polished");
  } finally {
    await restoreDefaults();
    await slowFirst.close();
  }
});

test("a failed paste or microphone is reported and the next dictation still works", async () => {
  const [clip] = clips;
  assert.ok(clip);
  await app.eventsSoFar();
  await app.failPastes("the clipboard is locked");
  await app.hold(clip);
  assert.match(await app.failure(), /the clipboard is locked/);
  await app.failPastes(undefined);
  await app.failMicrophone("the microphone is unplugged");
  await app.tapKey();
  assert.match(await app.failure(), /the microphone is unplugged/);
  await app.hold(clip);
  await pastesClip(clip);
});
