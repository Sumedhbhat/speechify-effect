import { type App, clips, fakeChat } from "@speechify/harness";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const [clip, second] = clips;

const showStatus = (page: Page) => page.getByRole("button", { name: "Status" }).click();

test("the window follows the model from download to ready, then shows live and pasted text", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch({ holdDownload: true });
  await openWindow(app);
  await showStatus(page);
  await expect(page.getByRole("heading")).toHaveText("Downloading the speech model");
  await expect(page.getByRole("progressbar", { name: "Download" })).toHaveAttribute("value", "0.5");
  await app.finishDownload();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(page.getByText(/^Speechify \d+\.\d+\.\d+$/)).toBeVisible();
  const release = await app.pressAndHold(clip!);
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).not.toBeEmpty();
  await release();
  const pasted = await app.nextPaste();
  await expect(page.getByLabel("Last dictation")).toHaveText(pasted);
  await expect(page.getByLabel("Live text")).toHaveCount(0);
  await expect(page.getByLabel("Speed")).toHaveText(
    /^Pasted \d+\.\d s after you stopped dictating: recognition \d+ ms, cleanup \d+ ms, paste \d+ ms$/,
  );
});

test("a window opened later shows what already happened, and a failure is an alert", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await app.waitFor("Ready");
  await app.hold(clip!);
  const pasted = await app.nextPaste();
  await openWindow(app);
  await showStatus(page);
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(page.getByLabel("Last dictation")).toHaveText(pasted);
  await app.failMicrophone("the microphone is unplugged");
  await app.tapKey();
  await expect(page.getByRole("alert")).toHaveText("the microphone is unplugged");
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
});

const crashed = {
  status: "signal: 6 (SIGABRT)",
  lines: ["hook_run [1405]: Accessibility API is disabled!"],
  log: "/Users/someone/Library/Application Support/speechify/speechify.log",
};

test("a failure while starting stops the app, and the program exiting shows its last log lines", async ({
  page,
  launch,
  openWindow,
}) => {
  const broken = await launch({ keysFail: "cannot read the keyboard" });
  await openWindow(broken);
  await expect(page.getByRole("complementary", { name: "Problem" })).toContainText(
    "cannot read the keyboard",
  );
  await showStatus(page);
  await expect(page.getByRole("heading")).toHaveText("Speechify stopped");
  await expect(page.getByRole("alert")).toHaveText("cannot read the keyboard");
  const app = await launch();
  const other = await page.context().newPage();
  await openWindow(app, { page: other, exit: crashed });
  await app.close();
  const banner = other.getByRole("complementary", { name: "Problem" });
  await expect(banner.getByRole("alert")).toHaveText(
    "The dictation program stopped (signal: 6 (SIGABRT)).",
  );
  await banner.getByRole("button", { name: "Details" }).click();
  await expect(other.getByRole("heading")).toHaveText("Speechify stopped");
  const log = other.getByRole("region", { name: "Log" });
  await expect(log).toContainText(crashed.lines[0]!);
  await expect(log).toContainText(`The full log is in ${crashed.log}`);
  const opened = await page.context().newPage();
  await openWindow(app, { page: opened, crashedBefore: crashed });
  await showStatus(opened);
  await expect(opened.getByRole("alert")).toHaveText(
    "The dictation program stopped (signal: 6 (SIGABRT)).",
  );
  await expect(opened.getByRole("region", { name: "Log" })).toContainText(crashed.lines[0]!);
});

test("a program that stops before the window reaches it still shows its log", async ({
  page,
  launch,
  openWindow,
}) => {
  const window = await openWindow(await launch(), { unreachable: true });
  await showStatus(page);
  await expect(page.getByRole("alert")).toContainText("could not reach Speechify");
  await window.exit(crashed);
  await expect(page.getByRole("region", { name: "Log" })).toContainText(crashed.lines[0]!);
});

test("polishing shows while the model works, and a refused polish is a notice", async ({
  page,
  launch,
  openWindow,
}) => {
  const answered = Promise.withResolvers<void>();
  const model = await fakeChat(async (said) => {
    await answered.promise;
    return `${said} 42`;
  });
  try {
    const app = await launch();
    await app.ask({
      _tag: "ChangeSettings",
      id: "polish",
      changes: { polish: true, polishUrl: model.url },
    });
    const window = await openWindow(app);
    await showStatus(page);
    await app.hold(clip!);
    await expect(page.getByRole("heading")).toHaveText("Polishing");
    await app.eventsSoFar();
    await app.breakKeys({ message: "The listener is off." });
    await app.waitFor("KeysLost");
    await app.breakKeys(undefined);
    await app.waitFor("KeysHeard");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading")).toHaveText("Polishing");
    const later = await page.context().newPage();
    await openWindow(app, { page: later });
    await showStatus(later);
    await expect(later.getByRole("heading")).toHaveText("Polishing");
    await later.close();
    expect(await window.timesShown()).toBe(0);
    answered.resolve();
    await expect(page.getByRole("status")).toContainText("Pasted without polishing: ");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
    await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
  } finally {
    answered.resolve();
    await model.close();
  }
});

test("a permission lost and given back while the model polishes keeps the words in History and pastes nothing", async ({
  page,
  launch,
  openWindow,
}) => {
  const answered = Promise.withResolvers<void>();
  const model = await fakeChat(async (said) => {
    await answered.promise;
    return `${said} 42`;
  });
  try {
    const app = await launch();
    await app.ask({
      _tag: "ChangeSettings",
      id: "polish",
      changes: { polish: true, polishUrl: model.url },
    });
    await openWindow(app);
    await showStatus(page);
    await app.hold(clip!);
    await expect(page.getByRole("heading")).toHaveText("Polishing");
    await app.revoke("Microphone");
    await expect(page.getByRole("dialog")).toBeVisible();
    await app.allow("Microphone");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    answered.resolve();
    await app.waitFor("HistorySaved");
    expect(await app.pastesSoFar()).toEqual([]);
    await expect(page.getByText("Pasted without polishing")).toHaveCount(0);
  } finally {
    answered.resolve();
    await model.close();
  }
});

test("a lost listener waits for an earlier dictation to be pasted, then comes forward only once", async ({
  launch,
  openWindow,
}) => {
  const answered = Promise.withResolvers<void>();
  const model = await fakeChat(async (said) => {
    await answered.promise;
    return said;
  });
  try {
    const app = await launch();
    await app.ask({
      _tag: "ChangeSettings",
      id: "polish",
      changes: { polish: true, polishUrl: model.url },
    });
    const window = await openWindow(app);
    await app.hold(clip!);
    await app.waitFor("Polishing");
    await app.tap();
    await app.waitFor("Cancelled");
    await app.breakKeys({ message: "The listener is off." });
    await app.waitFor("KeysLost");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(await window.timesShown()).toBe(0);
    answered.resolve();
    await app.nextPaste();
    await expect.poll(() => window.timesShown()).toBe(1);
    await app.breakKeys(undefined);
    await app.waitFor("Ready");
    await app.tap();
    await app.waitFor("Cancelled");
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(await window.timesShown()).toBe(1);
  } finally {
    answered.resolve();
    await model.close();
  }
});

const latestHeard = (app: App) => {
  const heard = app.messages.findLast(
    (message) => message._tag === "Numbered" && message.event._tag === "Heard",
  );
  return heard?._tag === "Numbered" && heard.event._tag === "Heard"
    ? heard.event.text.committed + heard.event.text.tentative
    : "";
};

test("another window catching up does not reset this one, and each press keeps its own text", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await showStatus(page);
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  const releaseFirst = await app.pressAndHold(clip!);
  const live = page.getByLabel("Live text");
  await expect(live).not.toBeEmpty();
  const other = await page.context().newPage();
  await openWindow(app, { page: other });
  await showStatus(other);
  const otherLive = other.getByLabel("Live text");
  await expect
    .poll(async () => {
      const heard = latestHeard(app);
      const shown = [await live.textContent(), await otherLive.textContent()];
      return heard !== "" && shown.every((text) => text === heard);
    })
    .toBe(true);
  const firstHeard = latestHeard(app);
  await releaseFirst();
  const releaseSecond = await app.pressAndHold(second!);
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(live).not.toHaveText(firstHeard);
  await releaseSecond();
  await app.nextPaste();
  await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
});

test("events that arrive before the window's catch-up are neither lost nor undone", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await app.waitFor("Ready");
  const held = await openWindow(app, { holdReplay: true });
  await showStatus(page);
  await held.replayHeld();
  await app.hold(clip!);
  const pasted = await app.nextPaste();
  await app.waitFor("HistorySaved");
  await expect(page.getByLabel("Last dictation")).toHaveCount(0);
  held.releaseReplay();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(page.getByLabel("Last dictation")).toHaveText(pasted);
});
