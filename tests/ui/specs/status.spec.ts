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
  await app.say({ _tag: "Heard", text: { committed: "Hello ", tentative: "wor" } });
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).toHaveText("Hello wor");
  await app.say({ _tag: "Finished", text: "Hello world." });
  await expect(page.getByLabel("Last dictation")).toHaveText("Hello world.");
  await expect(page.getByLabel("Live text")).toHaveCount(0);
});

test("opening the window later shows what already happened", async ({ page }) => {
  const app = await openApp(page, {
    replayed: [{ _tag: "Finished", text: "Earlier text." }, { _tag: "Ready" }],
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
  await app.sayLate({ _tag: "Heard", text: { committed: "Late ", tentative: "words" } }, 6);
  await app.releaseReplay();
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).toHaveText("Late words");
});

test("someone else's catch-up does not reset this window", async ({ page }) => {
  const app = await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await app.say({ _tag: "Heard", text: { committed: "Still ", tentative: "talking" } });
  await app.sayRaw({ _tag: "Snapshot", id: "another window", seq: 1, events: [{ _tag: "Ready" }] });
  await expect(page.getByLabel("Live text")).toHaveText("Still talking");
});

test("a window opened in the middle of a dictation shows the live text", async ({ page }) => {
  await openApp(page, {
    replayed: [
      { _tag: "Ready" },
      { _tag: "Heard", text: { committed: "Half ", tentative: "way" } },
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
      { _tag: "Finished", text: "Pasted?" },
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
