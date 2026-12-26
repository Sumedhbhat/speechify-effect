import { type Locator, type Page } from "@playwright/test";
import { clips } from "@speechify/harness";
import { expect, test } from "./fixtures.ts";

const [clip] = clips;

const insideOf = async (inner: Locator, outer: Locator) => {
  const [a, b] = await Promise.all([inner.boundingBox(), outer.boundingBox()]);
  if (!a || !b) return false;
  return a.x >= b.x - 1 && a.x + a.width <= b.x + b.width + 1;
};

const asBar = async (page: Page) => {
  await page.setViewportSize({ width: 420, height: 64 });
  return { page, path: "/bar.html", label: "bar" };
};

test("the bar shows the live end of what is said while dictating, then hides", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const bar = await openWindow(app, await asBar(page));
  await app.waitFor("Ready");
  const text = page.getByLabel("Live text");
  const release = await app.pressAndHold(clip!);
  await expect(text).not.toBeEmpty();
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(true);
  await expect.poll(() => insideOf(text.locator(".tentative"), text)).toBe(true);
  await release();
  await expect(text).toHaveText("");
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(false);
});

test("the bar hides and clears if the dictation program stops mid-dictation", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const bar = await openWindow(app, await asBar(page));
  await app.waitFor("Ready");
  await app.pressAndHold(clip!);
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(true);
  await app.close();
  await expect(page.getByLabel("Live text")).toHaveText("");
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(false);
});

test("switching the bar off in Settings hides it during a dictation", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  const barPage = await page.context().newPage();
  const bar = await openWindow(app, await asBar(barPage));
  await app.waitFor("Ready");
  const release = await app.pressAndHold(clip!);
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(true);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("checkbox", { name: /Show the bar/ }).click();
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(false);
  await release();
});
