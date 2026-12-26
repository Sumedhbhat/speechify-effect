import { expect, type Locator, test } from "@playwright/test";
import { openApp } from "./app.ts";

const insideOf = async (inner: Locator, outer: Locator) => {
  const [a, b] = await Promise.all([inner.boundingBox(), outer.boundingBox()]);
  if (!a || !b) return false;
  return a.x >= b.x - 1 && a.x + a.width <= b.x + b.width + 1;
};

const openBar = async (page: Parameters<typeof openApp>[0]) => {
  await page.setViewportSize({ width: 420, height: 64 });
  return openApp(page, { path: "/bar.html", windowLabel: "bar", replayed: [{ _tag: "Ready" }] });
};

test("the bar shows the live end of what is said while dictating", async ({ page }) => {
  const app = await openBar(page);
  const text = page.getByLabel("Live text");
  await app.say({
    _tag: "Heard",
    dictation: 1,
    text: { committed: "Write the report ", tentative: "tomor" },
  });
  await expect(text).toHaveText("Write the report tomor");
  await expect.poll(async () => (await app.barRequests()).at(-1)).toBe(true);
  await app.say({
    _tag: "Heard",
    dictation: 1,
    text: {
      committed: "a long sentence that keeps going well past the width of the bar ",
      tentative: "newest",
    },
  });
  await expect.poll(() => insideOf(text.locator(".tentative"), text)).toBe(true);
  await app.say({ _tag: "Finished", dictation: 1, text: "Done." });
  await expect(text).toHaveText("");
  await expect.poll(async () => (await app.barRequests()).at(-1)).toBe(false);
});

test("the bar hides and clears if the dictation program stops mid-dictation", async ({ page }) => {
  const app = await openBar(page);
  await app.say({ _tag: "Heard", dictation: 1, text: { committed: "Half ", tentative: "way" } });
  await expect.poll(async () => (await app.barRequests()).at(-1)).toBe(true);
  await app.exit();
  await expect(page.getByLabel("Live text")).toHaveText("");
  await expect.poll(async () => (await app.barRequests()).at(-1)).toBe(false);
});
