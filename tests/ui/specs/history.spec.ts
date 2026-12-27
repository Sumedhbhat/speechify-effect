import type { Page } from "@playwright/test";
import { clips } from "@speechify/harness";
import { expect, test } from "./fixtures.ts";

const noon = new Date(Date.UTC(2026, 11, 15, 12));

test.use({ timezoneId: "UTC" });

const tileRows = async (page: Page) => {
  const tops = await page
    .getByRole("list", { name: "Totals" })
    .getByRole("listitem")
    .evaluateAll((tiles) => tiles.map((tile) => Math.round(tile.getBoundingClientRect().top)));
  const counts = new Map<number, number>();
  for (const top of tops) counts.set(top, (counts.get(top) ?? 0) + 1);
  return [...counts.values()];
};

test("history lists the saved dictations newest first with totals", async ({
  page,
  launch,
  openWindow,
}) => {
  await page.clock.setFixedTime(noon);
  await page.setViewportSize({ width: 1200, height: 800 });
  await openWindow(await launch({ seed: "week" }));
  await expect(page.getByRole("button", { name: "History" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("heading")).toHaveText("History");
  const items = page.getByRole("list", { name: "Dictations" }).getByRole("listitem");
  await expect(items).toHaveCount(4);
  await expect(items.first()).toContainText("Send the report to Priya.");
  const totals = page.getByRole("list", { name: "Totals" });
  await expect(totals.getByRole("listitem").filter({ hasText: "Words today" })).toContainText("18");
  await expect(totals.getByRole("listitem").filter({ hasText: "Longest" })).toContainText("8");
  await expect(totals.getByRole("listitem").filter({ hasText: /^\d+Dictations$/ })).toContainText(
    "4",
  );
  for (const [width, rows] of [
    [1200, [6]],
    [700, [3, 3]],
    [400, [2, 2, 2]],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => tileRows(page), `rows at ${width}px`).toEqual(rows);
  }
});

test("the same text dictated twice shows up twice in history", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  const items = page.getByRole("list", { name: "Dictations" }).getByRole("listitem");
  const pasted: Array<string> = [];
  for (const count of [1, 2]) {
    await app.hold(clips[0]!);
    pasted.push(await app.nextPaste());
    await expect(items).toHaveCount(count);
  }
  expect(pasted[1]).toBe(pasted[0]);
  await expect(items.first()).toContainText(pasted[0]!);
});
