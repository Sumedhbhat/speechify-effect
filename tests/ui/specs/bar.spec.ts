import { type Page } from "@playwright/test";
import { type App, clips, samples } from "@speechify/harness";
import { expect, test } from "./fixtures.ts";

const [clip, clipWithPauses] = clips;

const noise = (loudness: number) =>
  Float32Array.from({ length: 32_000 }, () => (Math.random() * 2 - 1) * loudness * Math.sqrt(3));

const joined = (...parts: ReadonlyArray<Float32Array>) =>
  Float32Array.from(parts.flatMap((part) => [...part]));

const droppingOut = (audio: Float32Array, from: number, length: number) =>
  audio.fill(0, from, from + length);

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
  const { played, release } = await app.press(clip!);
  await expect.poll(() => tallest(page), { intervals: [50] }).toBeGreaterThan(8);
  expect((await bar.barRequests()).at(-1)).toBe(true);
  await app.waitFor("Heard");
  await expect(page.locator("body")).toHaveText("");
  const { left, right, top, bottom } = await margins(page);
  expect(left).toBe(right);
  expect(top).toBe(bottom);
  expect(Math.min(left, top)).toBeGreaterThanOrEqual(17);
  await played;
  await release();
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(false);
  await expect(lines(page)).toHaveCount(0);
  await app.nextPaste();
});

const heights = (page: Page) =>
  lines(page).evaluateAll((all) => all.map((line) => line.getBoundingClientRect().height));

test("what was said scrolls left, with the newest sound on the right", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app, await asBar(page));
  await app.waitFor("Ready");
  const { played, release } = await app.press(clip!);
  const loudestAt = async () => {
    const all = await heights(page);
    return Math.max(...all) > 8 ? all.indexOf(Math.max(...all)) : -1;
  };
  await expect.poll(loudestAt, { intervals: [20] }).toBeGreaterThan(24);
  const early = await heights(page);
  expect(Math.max(...early.slice(0, 8))).toBeLessThan(4);
  await expect
    .poll(async () => Math.max(...(await heights(page)).slice(0, 8)), { intervals: [50] })
    .toBeGreaterThan(8);
  await played;
  await release();
  await app.nextPaste();
});

const levelsIn = (app: App) =>
  app.messages.flatMap((message) =>
    message._tag === "Numbered" && message.event._tag === "Level" ? [message.event.level] : [],
  );

const rooms = {
  "a quiet room": noise(0.003),
  "a noisy room": noise(0.012),
  "a microphone that starts with silence": joined(new Float32Array(5_120), noise(0.012)),
  "a microphone that drops out once": joined(noise(0.012), new Float32Array(2_560), noise(0.012)),
  "a microphone that drops out between two pieces": droppingOut(noise(0.012), 16_160, 2_880),
};

for (const [room, audio] of Object.entries(rooms))
  test(`the bar stays flat in ${room}`, async ({ page, launch, openWindow }) => {
    const app = await launch();
    await openWindow(app, await asBar(page));
    await app.waitFor("Ready");
    const release = await app.pressAndHold(audio);
    await expect(lines(page)).toHaveCount(33);
    expect(levelsIn(app).length).toBeGreaterThan(5);
    expect(Math.max(...levelsIn(app))).toBe(0);
    expect(await tallest(page)).toBeLessThan(4);
    await release();
    await app.waitFor("Finished");
  });

test("the bar settles soon after a steady noise starts", async ({ launch }) => {
  const app = await launch();
  await app.waitFor("Ready");
  const release = await app.pressAndHold(joined(noise(0.003), noise(0.015)));
  const moved = levelsIn(app).findLastIndex((level) => level > 0);
  expect(levelsIn(app).filter((level) => level > 0).length).toBeLessThanOrEqual(6);
  expect(levelsIn(app).length - moved).toBeGreaterThan(5);
  await release();
  await app.waitFor("Finished");
});

test("the bar moves for a soft voice", async ({ launch }) => {
  const app = await launch();
  await app.waitFor("Ready");
  const release = await app.pressAndHold(samples(clipWithPauses!).map((sample) => sample / 10));
  expect(levelsIn(app).filter((level) => level > 0.2).length).toBeGreaterThan(5);
  await release();
  await app.waitFor("Finished");
});

test("a failed paste of an earlier dictation leaves the bar up for the next", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const bar = await openWindow(app, await asBar(page));
  await app.waitFor("Ready");
  await app.failPastes("The clipboard is busy.");
  await app.hold(clip!);
  const { played, release } = await app.press(clip!);
  expect(await app.failure()).toBe("The clipboard is busy.");
  await played;
  const changes = async () =>
    (await bar.barRequests()).filter((shown, at, all) => shown !== all[at - 1]);
  await expect.poll(changes).toEqual([false, true, false, true]);
  await release();
  await app.failure();
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(false);
});

test("a cancelled tap never shows the bar, and a microphone that stops hides it", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  const bar = await openWindow(app, await asBar(page));
  await app.waitFor("Ready");
  await app.tap();
  await app.waitFor("Cancelled");
  expect(await bar.barRequests()).not.toContain(true);
  await app.press(clip!, "RightShift", { lost: "The microphone was unplugged." });
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(true);
  expect(await app.failure()).toBe("The microphone was unplugged.");
  await expect.poll(async () => (await bar.barRequests()).at(-1)).toBe(false);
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
  await app.waitFor("Finished");
});
