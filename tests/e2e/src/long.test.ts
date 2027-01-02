import type { Event } from "@speechify/protocol";
import { errorRate, joinedTo, startApp } from "@speechify/harness";
import assert from "node:assert/strict";
import { test } from "node:test";
import { using, wordsOf } from "./using.ts";

const mostWordsWrongOverMinutes = 0.1;
const mostWordsLostOrAdded = 0.03;
const longestWaitMillis = 15_000;
const shownBeforeRelease = 0.8;

test("three minutes of speech are written down while you speak and pasted soon after release", async () => {
  const speech = joinedTo(180);
  await using(await startApp(), async (app) => {
    const release = await app.pressAndHold(speech.audio);
    const before = await app.eventsSoFar();
    await release();
    const pasted = await app.nextPaste();
    const { timing } = await app.waitFor("Timed");
    const wrong = errorRate(speech.transcript, pasted);
    const spoken = wordsOf(speech.transcript).length;
    const written = wordsOf(pasted).length;
    const live = before.filter(
      (event): event is Extract<Event, { _tag: "Heard" }> => event._tag === "Heard",
    );
    const shown = wordsOf(live.at(-1)?.text.committed ?? "").length;
    console.log(
      `${wrong.toFixed(3)} wrong, ${written} of ${spoken} words, ${shown} shown, ${JSON.stringify(timing)}`,
    );
    assert.ok(wrong <= mostWordsWrongOverMinutes, `word error rate ${wrong.toFixed(3)}: ${pasted}`);
    assert.ok(
      Math.abs(written - spoken) <= spoken * mostWordsLostOrAdded,
      `${written} words written for ${spoken} spoken: ${pasted}`,
    );
    assert.ok(
      shown >= spoken * shownBeforeRelease,
      `only ${shown} of ${spoken} words were shown before release`,
    );
    assert.ok(
      timing.totalMs <= longestWaitMillis,
      `the paste came ${timing.totalMs} ms after release`,
    );
  });
});
