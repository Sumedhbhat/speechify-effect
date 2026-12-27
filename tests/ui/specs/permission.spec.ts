import { clips } from "@speechify/harness";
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

test("losing a permission mid-dictation stops it and pastes nothing", async ({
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
    await app.waitFor("Cancelled");
    await expect(page.getByRole("dialog")).toBeVisible();
    await release();
    await app.allow(permission);
    await app.waitFor("Ready");
  }
  expect(await app.pastesSoFar()).toEqual([]);
});

test("a key listener that dies is an error in front of you until it works again", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const window = await openWindow(app);
  await app.waitFor("Ready");
  await app.breakKeys("The listener is off.");
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText(/^Speechify can’t hear the dictation key. The listener is off./);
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
