import { expect, test } from "@playwright/test";
import { openApp } from "./app.ts";

test("the window follows the model from download to ready", async ({ page }) => {
  const app = await openApp(page);
  await app.say({ _tag: "Downloading", received: 50, total: 100 });
  await expect(page.getByRole("heading")).toHaveText("Downloading the speech model");
  await expect(page.getByRole("progressbar", { name: "Download" })).toHaveAttribute("value", "0.5");
  await app.say({ _tag: "Loading" });
  await expect(page.getByRole("heading")).toHaveText("Loading the speech model");
  await app.say({ _tag: "Ready" });
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(page.getByText("Speechify 0.1.0-test")).toBeVisible();
});

test("live text shows while dictating, then the pasted text stays", async ({ page }) => {
  const app = await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await app.say({ _tag: "Heard", dictation: 1, text: { committed: "Hello ", tentative: "wor" } });
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).toHaveText("Hello wor");
  await app.say({ _tag: "Finished", dictation: 1, text: "Hello world." });
  await expect(page.getByLabel("Last dictation")).toHaveText("Hello world.");
  await expect(page.getByLabel("Live text")).toHaveCount(0);
});

test("opening the window later shows what already happened", async ({ page }) => {
  const app = await openApp(page, {
    replayed: [{ _tag: "Finished", dictation: 1, text: "Earlier text." }, { _tag: "Ready" }],
  });
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(page.getByLabel("Last dictation")).toHaveText("Earlier text.");
  await app.say({ _tag: "Failed", message: "the microphone failed" });
  await expect(page.getByRole("alert")).toHaveText("the microphone failed");
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
});

test("a failure while starting, or the program exiting, stops the app", async ({ page }) => {
  const app = await openApp(page, {
    replayed: [{ _tag: "Failed", message: "cannot read the keyboard" }],
  });
  await expect(page.getByRole("heading")).toHaveText("Speechify stopped");
  await expect(page.getByRole("alert")).toHaveText("cannot read the keyboard");
  await app.exit();
  await expect(page.getByRole("alert")).toHaveText("cannot read the keyboard");
});

test("events that arrive while the window catches up are neither lost nor undone", async ({
  page,
}) => {
  const app = await openApp(page, {
    replayed: [{ _tag: "Ready" }],
    replayedUpTo: 5,
    holdReplay: true,
  });
  await app.sayLate({ _tag: "Loading" }, 4);
  await app.sayLate(
    { _tag: "Heard", dictation: 1, text: { committed: "Late ", tentative: "words" } },
    6,
  );
  await app.releaseReplay();
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).toHaveText("Late words");
});

test("someone else's catch-up does not reset this window", async ({ page }) => {
  const app = await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await app.say({
    _tag: "Heard",
    dictation: 1,
    text: { committed: "Still ", tentative: "talking" },
  });
  await app.sayRaw({ _tag: "Snapshot", id: "another window", seq: 1, events: [{ _tag: "Ready" }] });
  await expect(page.getByLabel("Live text")).toHaveText("Still talking");
});

test("a window opened in the middle of a dictation shows the live text", async ({ page }) => {
  await openApp(page, {
    replayed: [
      { _tag: "Ready" },
      { _tag: "Heard", dictation: 1, text: { committed: "Half ", tentative: "way" } },
    ],
  });
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).toHaveText("Half way");
});

test("a failure after the last dictation is shown to a window that opens later", async ({
  page,
}) => {
  await openApp(page, {
    replayed: [
      { _tag: "Finished", dictation: 1, text: "Pasted?" },
      { _tag: "Ready" },
      {
        _tag: "Failed",
        message: "the paste failed",
      },
    ],
  });
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(page.getByRole("alert")).toHaveText("the paste failed");
});

test("polishing shows while the model works, and a skipped polish is a notice, not an error", async ({
  page,
}) => {
  const app = await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await app.say({
    _tag: "Heard",
    dictation: 1,
    text: { committed: "send it to priya", tentative: "" },
  });
  await app.say({ _tag: "Polishing", dictation: 1 });
  await expect(page.getByRole("heading")).toHaveText("Polishing");
  await app.say({ _tag: "Finished", dictation: 1, text: "Send it to Priya" });
  await app.say({
    _tag: "Unpolished",
    dictation: 1,
    reason: "the language model's answer changed a number",
  });
  await expect(page.getByRole("status")).toHaveText(
    "Pasted without polishing: the language model's answer changed a number",
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
});

test("a second press while the first is polishing keeps its own live text", async ({ page }) => {
  const app = await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await app.say({ _tag: "Heard", dictation: 1, text: { committed: "first one", tentative: "" } });
  await app.say({ _tag: "Polishing", dictation: 1 });
  await app.say({
    _tag: "Heard",
    dictation: 2,
    text: { committed: "second one ", tentative: "still held" },
  });
  await app.say({ _tag: "Finished", dictation: 1, text: "First one." });
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).toHaveText("second one still held");
  await app.say({ _tag: "Finished", dictation: 2, text: "Second one, still held." });
  await expect(page.getByLabel("Last dictation")).toHaveText("Second one, still held.");
});

test("how long the last dictation took after the key came up is shown", async ({ page }) => {
  const app = await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await app.say({ _tag: "Finished", dictation: 1, text: "Send it to Priya" });
  await app.say({
    _tag: "Timed",
    dictation: 1,
    timing: { recognitionMs: 420, cleanupMs: 3, polishMs: 1250, pasteMs: 80, totalMs: 1753 },
  });
  await expect(page.getByLabel("Speed")).toHaveText(
    "Pasted 1.8 s after you stopped dictating: recognition 420 ms, cleanup 3 ms, polish 1250 ms, paste 80 ms",
  );
});

test("a timing that arrives after the next dictation finished is not shown with it", async ({
  page,
}) => {
  const app = await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await app.say({ _tag: "Finished", dictation: 1, text: "First." });
  await app.say({ _tag: "Finished", dictation: 2, text: "Second." });
  await app.say({
    _tag: "Timed",
    dictation: 1,
    timing: { recognitionMs: 400, cleanupMs: 2, polishMs: 0, pasteMs: 90, totalMs: 500 },
  });
  await expect(page.getByLabel("Last dictation")).toHaveText("Second.");
  await expect(page.getByLabel("Speed")).toHaveCount(0);
});
