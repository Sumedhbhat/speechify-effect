import { clips } from "@speechify/harness";
import { expect, test } from "./fixtures.ts";

test("without Accessibility the window asks for it on every page and carries on once allowed", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch({ withoutAccessibility: true, holdDownload: true });
  const window = await openWindow(app);
  const asking = page.getByRole("region", { name: "Accessibility permission" });
  await expect(page.getByRole("heading")).toHaveText("History");
  await expect(asking).toContainText(
    "Speechify needs Accessibility permission to hear the dictation key",
  );
  await expect(asking).toContainText("After you allow it, Speechify continues by itself.");
  await asking.getByRole("button", { name: "Open Accessibility settings" }).click();
  await expect.poll(() => window.settingsOpened()).toEqual(["Accessibility"]);
  await page.getByRole("button", { name: "Status" }).click();
  await expect(page.getByRole("heading")).toHaveText("Downloading the speech model");
  await expect(asking).toBeVisible();
  await app.finishDownload();
  await expect(page.getByRole("heading")).toHaveText("Waiting for permission");
  const later = await page.context().newPage();
  await openWindow(app, { page: later });
  await expect(later.getByRole("region", { name: "Accessibility permission" })).toBeVisible();
  await later.close();
  await app.allowAccessibility();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(asking).toHaveCount(0);
  await app.hold(clips[0]!);
  await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
  await app.revokeAccessibility();
  await expect(page.getByRole("heading")).toHaveText("Waiting for permission");
  await expect(asking).toBeVisible();
  await app.allowAccessibility();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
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
