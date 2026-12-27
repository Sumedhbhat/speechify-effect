import { type Page } from "@playwright/test";
import { clips } from "@speechify/harness";
import { expect, test } from "./fixtures.ts";

const [clip] = clips;

const noise = (loudness: number) =>
  Float32Array.from({ length: 32_000 }, () => (Math.random() * 2 - 1) * loudness * Math.sqrt(3));

const lines = (page: Page) => page.getByLabel("Microphone level").locator("span");

const tallest = (page: Page) =>
  lines(page).evaluateAll((all) =>
    Math.max(0, ...all.map((line) => line.getBoundingClientRect().height)),
  );

const margins = (page: Page) =>
  page.locator(".pill").evaluate((pill) => {
    const { left, right, top, bottom } = pill.getBoundingClientRect();
    return { left, right: innerWidth - right, top, bottom: innerHeight - bottom };
  });

const asBar = async (page: Page) => {
  await page.setViewportSize({ width: 200, height: 80 });
  return { page, path: "/bar.html", label: "bar" };
};

test("the bar moves with the voice, never shows the words, then hides", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const bar = await openWindow(app, await asBar(page));
  await app.waitFor("Ready");
  await expect(lines(page)).toHaveCount(0);
  const release = await app.pressAndHold(clip!);
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(true);
  await expect.poll(() => tallest(page)).toBeGreaterThan(8);
  await app.waitFor("Heard");
  await expect(page.locator("body")).toHaveText("");
  const { left, right, top, bottom } = await margins(page);
  expect(left).toBe(right);
  expect(top).toBe(bottom);
  expect(Math.min(left, top)).toBeGreaterThanOrEqual(17);
  await release();
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(false);
  await expect(lines(page)).toHaveCount(0);
});

for (const loudness of [0.003, 0.012])
  test(`the bar stays flat through room noise of ${loudness}`, async ({
    page,
    launch,
    openWindow,
  }) => {
    const app = await launch();
    await openWindow(app, await asBar(page));
    await app.waitFor("Ready");
    const release = await app.pressAndHold(noise(loudness));
    await expect(lines(page)).toHaveCount(9);
    const levels = app.messages.flatMap((message) =>
      message._tag === "Numbered" && message.event._tag === "Level" ? [message.event.level] : [],
    );
    expect(levels.length).toBeGreaterThan(5);
    expect(Math.max(...levels)).toBe(0);
    expect(await tallest(page)).toBeLessThan(4);
    await release();
  });

test("the bar hides if the dictation program stops mid-dictation", async ({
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
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(false);
  await expect(lines(page)).toHaveCount(0);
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
