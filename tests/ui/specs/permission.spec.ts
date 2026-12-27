import { clips } from "@speechify/harness";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";

test("a missing permission covers the whole window, comes forward and goes away once allowed", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch({ without: ["Accessibility", "Microphone"] });
  const window = await openWindow(app);
  const screen = page.getByRole("dialog", { name: "Speechify needs your permission" });
  const accessibility = screen.getByRole("listitem", { name: "Accessibility" });
  const microphone = screen.getByRole("listitem", { name: "Microphone" });
  await expect(screen).toBeVisible();
  await expect(screen).toBeFocused();
  await expect(page.locator("main")).toHaveAttribute("inert");
  const size = page.viewportSize()!;
  expect(await screen.boundingBox()).toEqual({ x: 0, y: 0, ...size });
  expect(await window.timesShown()).toBe(1);

  await accessibility.getByRole("button", { name: "Allow" }).click();
  await expect.poll(() => window.settingsOpened()).toEqual(["Accessibility"]);
  await expect(accessibility).toContainText("System Settings → Privacy & Security → Accessibility");
  await app.allow("Accessibility");
  await expect(accessibility).toContainText("Allowed");
  await expect(screen.getByRole("status")).toContainText("Still waiting for Microphone.");
  await expect(screen).toBeFocused();
  await expect.poll(() => window.timesShown()).toBe(2);
  await expect(screen).toBeVisible();

  await microphone.getByRole("button", { name: "Allow" }).click();
  await expect.poll(() => app.asked()).toEqual(["Accessibility", "Microphone"]);
  expect(await window.settingsOpened()).toEqual(["Accessibility"]);
  await expect(microphone).toContainText("System Settings → Privacy & Security → Microphone");
  await microphone.getByRole("button", { name: "Allow" }).click();
  await expect.poll(() => window.settingsOpened()).toEqual(["Accessibility", "Microphone"]);

  const later = await page.context().newPage();
  await openWindow(app, { page: later });
  await expect(later.getByRole("dialog")).toBeVisible();
  await later.close();

  await app.allow("Microphone");
  await expect(screen).toHaveCount(0);
  await expect(page.locator("main")).toBeFocused();
  await page.getByRole("button", { name: "Status" }).click();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await app.hold(clips[0]!);
  await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
});

test("a permission taken away while Speechify runs covers the window until it is back", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const window = await openWindow(app);
  await app.waitFor("Ready");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await window.timesShown()).toBe(0);
  for (const permission of ["Accessibility", "Microphone"] as const) {
    await app.revoke(permission);
    await expect(page.getByRole("dialog")).toBeVisible();
    await app.allow(permission);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  expect(await window.timesShown()).toBe(4);
  await app.waitFor("Ready");
  await page.getByRole("button", { name: "Status" }).click();
  await app.hold(clips[1]!);
  await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
});

test("losing a permission mid-dictation keeps the words in History and pastes nothing", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await app.waitFor("Ready");
  for (const permission of ["Microphone", "Accessibility"] as const) {
    const release = await app.pressAndHold(clips[0]!);
    await app.revoke(permission);
    await expect(page.getByRole("dialog")).toBeVisible();
    await release();
    await app.waitFor("HistorySaved");
    await app.allow(permission);
    await app.waitFor("Ready");
  }
  expect(await app.pastesSoFar()).toEqual([]);
  await expect(page.getByRole("list", { name: "Dictations" }).getByRole("listitem")).toHaveCount(2);
});

test("a permission lost while the paste is being prepared stops it", async ({ launch }) => {
  const app = await launch();
  await app.waitFor("Ready");
  const paste = await app.holdPastes();
  await app.hold(clips[0]!);
  await paste.began;
  await app.revoke("Microphone");
  await app.waitFor("PermissionsChanged");
  await paste.release();
  await app.waitFor("HistorySaved");
  expect(await app.pastesSoFar()).toEqual([]);
});

test("permission checks that recover do not hide a listener that is still broken", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await app.waitFor("Ready");
  await app.breakKeys({ message: "The listener is off." });
  await app.waitFor("KeysLost");
  await app.breakChecks("No answer.");
  await expect(page.getByRole("alert")).toContainText("No answer.");
  await app.eventsSoFar();
  await app.repairChecks();
  await expect(page.getByRole("alert")).toContainText("The listener is off.");
  const since = await app.eventsSoFar();
  expect(since.map(({ _tag }) => _tag)).not.toContain("KeysHeard");
  await app.breakKeys(undefined);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a key listener that dies pastes what you said, then is an error in front of you until it works", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const window = await openWindow(app);
  await app.waitFor("Ready");
  await page.setViewportSize({ width: 640, height: 480 });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.mouse.move(400, 200);
  await page.mouse.wheel(0, 5_000);
  await expect(page.getByText("Clean up text")).not.toBeInViewport();
  await expect(page.getByRole("navigation")).toBeInViewport({ ratio: 1 });
  const release = await app.pressAndHold(clips[0]!);
  await app.breakKeys({ message: "The listener is off." });
  expect(await app.nextPaste()).not.toBe("");
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText(/^Speechify can’t hear the dictation key. The listener is off./);
  await expect(alert).toBeInViewport();
  await release();
  await expect.poll(() => window.timesShown()).toBe(1);
  const later = await page.context().newPage();
  await openWindow(app, { page: later });
  await expect(later.getByRole("alert")).toContainText("The listener is off.");
  await later.close();
  await page.getByRole("button", { name: "Status" }).click();
  await expect(page.getByRole("heading")).toHaveText("Can’t hear the dictation key");
  await app.breakKeys(undefined);
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(alert).toHaveCount(0);
  expect(await window.timesShown()).toBe(1);
  await app.hold(clips[1]!);
  await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
});

for (const how of [{ message: "It never opens." }, { message: "It opens and dies.", opens: true }])
  test(`a key listener broken from the start is an error: ${how.message}`, async ({
    page,
    launch,
    openWindow,
  }) => {
    const app = await launch({ holdDownload: true });
    await openWindow(app);
    await page.getByRole("button", { name: "Status" }).click();
    await app.breakKeys(how);
    await app.finishDownload();
    await expect(page.getByRole("alert")).toContainText(how.message);
    await expect(page.getByRole("heading")).toHaveText("Can’t hear the dictation key");
    await app.breakKeys(undefined);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  });

test("permissions that can't be checked are an error, not a yes", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch({ checksFail: "No answer.", without: ["Microphone"] });
  await openWindow(app);
  await expect(page.getByRole("alert")).toContainText("No answer.");
  expect(app.messages.some((sent) => JSON.stringify(sent).includes('"Ready"'))).toBe(false);
  await app.repairChecks();
  await expect(page.getByRole("dialog")).toContainText("Still waiting for Microphone.");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await app.allow("Microphone");
  await app.waitFor("Ready");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("permissions that can no longer be checked stop dictation with an error until they can", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await app.waitFor("Ready");
  const release = await app.pressAndHold(clips[0]!);
  await app.breakChecks("No answer.");
  await expect(page.getByRole("alert")).toContainText("No answer.");
  await release();
  await app.waitFor("HistorySaved");
  expect(await app.pastesSoFar()).toEqual([]);
  await app.repairChecks();
  await app.waitFor("Ready");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await app.hold(clips[1]!);
  expect(await app.nextPaste()).not.toBe("");
});

test("a microphone that fails just after the key listener comes back stays an error", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await app.waitFor("Ready");
  await app.breakKeys({ message: "The listener is off." });
  await app.waitFor("KeysLost");
  await app.breakKeys(undefined);
  await app.waitFor("Ready");
  await app.failMicrophone("The microphone is unplugged.");
  await app.tapKey();
  expect(await app.failure()).toBe("The microphone is unplugged.");
  await app.waitFor("KeysHeard");
  await expect(page.getByRole("alert")).toHaveText(["The microphone is unplugged."]);
  const later = await page.context().newPage();
  await openWindow(app, { page: later });
  await expect(later.getByRole("alert")).toHaveText(["The microphone is unplugged."]);
});

test("a recording that can't be written down is still an error once a missing permission is allowed", async ({
  page,
  launch,
  openWindow,
}) => {
  const data = mkdtempSync(join(tmpdir(), "speechify-unreadable-"));
  mkdirSync(join(data, "unfinished", "1-0.wav"), { recursive: true });
  const app = await launch({ data, without: ["Microphone"] });
  await openWindow(app);
  await expect(page.getByRole("dialog")).toBeVisible();
  await app.allow("Microphone");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("could not write down");
  await page.getByRole("button", { name: "Status" }).click();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
});

test("a failed paste stays an error after the key listener comes back", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await app.waitFor("Ready");
  await app.failPastes("The clipboard is broken.");
  const release = await app.pressAndHold(clips[0]!);
  await app.breakKeys({ message: "The listener is off." });
  expect(await app.failure()).toBe("The clipboard is broken.");
  await app.breakKeys(undefined);
  await app.waitFor("Ready");
  await release();
  await expect(page.getByRole("alert")).toHaveText(["The clipboard is broken."]);
  const later = await page.context().newPage();
  await openWindow(app, { page: later });
  await expect(later.getByRole("alert")).toHaveText(["The clipboard is broken."]);
});

test("a microphone the system refuses is an error on History with a way to fix it", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const window = await openWindow(app);
  await app.waitFor("Ready");
  const refused = "Speechify may not use the microphone. Allow it in System Settings.";
  await app.failMicrophone(refused, "Microphone");
  await app.tapKey();
  const banner = page.getByRole("complementary", { name: "Problem" });
  await expect(banner.getByRole("alert")).toHaveText(refused);
  await banner.getByRole("button", { name: "Open Microphone settings" }).click();
  await expect.poll(() => window.settingsOpened()).toEqual(["Microphone"]);
  await banner.getByRole("button", { name: "Details" }).click();
  await expect(page.getByRole("alert")).toHaveText(refused);
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
});
