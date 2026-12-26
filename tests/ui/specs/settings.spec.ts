import { expect, test } from "@playwright/test";
import { defaultSettings } from "@speechify/core";
import { openApp } from "./app.ts";

test("settings show what is saved and save each change", async ({ page }) => {
  const app = await openApp(page, {
    replayed: [
      {
        _tag: "SettingsChanged",
        settings: { ...defaultSettings, bar: false },
      },
      { _tag: "Ready" },
    ],
  });
  await page.getByRole("button", { name: "Settings" }).click();
  const cleanup = page.getByRole("checkbox", { name: /Clean up text/ });
  const bar = page.getByRole("checkbox", { name: /Show the bar/ });
  await expect(cleanup).toBeChecked();
  await expect(bar).not.toBeChecked();
  await cleanup.uncheck();
  await expect
    .poll(app.savedSettings)
    .toEqual([{ ...defaultSettings, cleanup: false, bar: false }]);
  await expect(cleanup).not.toBeChecked();
});

test("two quick changes both stick", async ({ page }) => {
  const app = await openApp(page, {
    replayed: [{ _tag: "SettingsChanged", settings: defaultSettings }, { _tag: "Ready" }],
  });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("checkbox", { name: /Clean up text/ }).uncheck();
  await page.getByRole("checkbox", { name: /Show the bar/ }).uncheck();
  await expect
    .poll(async () => (await app.savedSettings()).at(-1))
    .toEqual({
      ...defaultSettings,
      cleanup: false,
      bar: false,
    });
});

test("switching the bar off hides it during a dictation", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 64 });
  const app = await openApp(page, {
    path: "/bar.html",
    windowLabel: "bar",
    replayed: [{ _tag: "SettingsChanged", settings: defaultSettings }, { _tag: "Ready" }],
  });
  await app.say({ _tag: "Heard", text: { committed: "Quietly ", tentative: "now" } });
  await expect.poll(async () => (await app.barRequests()).at(-1)).toBe(true);
  await app.say({
    _tag: "SettingsChanged",
    settings: { ...defaultSettings, bar: false },
  });
  await expect.poll(async () => (await app.barRequests()).at(-1)).toBe(false);
});

test("the same text dictated twice shows up twice in history", async ({ page }) => {
  const app = await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await page.getByRole("button", { name: "History" }).click();
  const items = page.getByRole("list", { name: "Dictations" }).getByRole("listitem");
  for (const count of [1, 2]) {
    await page.evaluate(() =>
      window.speechifyHistory.unshift({ text: "Same again.", at: Date.now(), words: 2 }),
    );
    await app.say({ _tag: "Finished", text: "Same again." });
    await app.say({ _tag: "HistorySaved" });
    await expect(items).toHaveCount(count);
  }
});

test("the chosen key is saved and named on the status page", async ({ page }) => {
  const app = await openApp(page, {
    replayed: [{ _tag: "SettingsChanged", settings: defaultSettings }, { _tag: "Ready" }],
  });
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("combobox", { name: "Dictation key" }).selectOption("Right Alt");
  await page.getByRole("checkbox", { name: /Hands-free/ }).check();
  await expect
    .poll(async () => (await app.savedSettings()).at(-1))
    .toEqual({
      ...defaultSettings,
      key: "RightAlt",
      handsFree: true,
    });
  await page.getByRole("button", { name: "Status" }).click();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Alt and speak, or tap it twice");
});
