import { expect, type Page, test } from "@playwright/test";
import type { Entry } from "@speechify/core";
import { openApp } from "./app.ts";

const noon = new Date(2026, 11, 15, 12, 0, 0);
const minutesAgo = (minutes: number) => noon.getTime() - minutes * 60_000;

const history: Array<Entry> = [
  { text: "Send the report to Priya.", at: minutesAgo(1), words: 5 },
  { text: "Book a table for six.", at: minutesAgo(5), words: 5 },
  { text: "Remind me to call the bank tomorrow morning.", at: minutesAgo(9), words: 8 },
  { text: "Yesterday's note.", at: minutesAgo(24 * 60), words: 2 },
];

const tileRows = async (page: Page) => {
  const tops = await page
    .getByRole("list", { name: "Totals" })
    .getByRole("listitem")
    .evaluateAll((tiles) => tiles.map((tile) => Math.round(tile.getBoundingClientRect().top)));
  const counts = new Map<number, number>();
  for (const top of tops) counts.set(top, (counts.get(top) ?? 0) + 1);
  return [...counts.values()];
};

const openHistory = async (page: Page, width: number) => {
  await page.clock.setFixedTime(noon);
  await page.setViewportSize({ width, height: 800 });
  await openApp(page, { replayed: [{ _tag: "Ready" }], history });
  await page.getByRole("button", { name: "History" }).click();
};

test("history lists dictations newest first with totals", async ({ page }) => {
  await openHistory(page, 1200);
  const items = page.getByRole("list", { name: "Dictations" }).getByRole("listitem");
  await expect(items).toHaveCount(4);
  await expect(items.first()).toContainText("Send the report to Priya.");
  const totals = page.getByRole("list", { name: "Totals" });
  await expect(totals.getByRole("listitem").filter({ hasText: "Words today" })).toContainText("18");
  await expect(totals.getByRole("listitem").filter({ hasText: "Longest" })).toContainText("8");
  await expect(totals.getByRole("listitem").filter({ hasText: /^\d+Dictations$/ })).toContainText(
    "4",
  );
});

for (const [width, rows] of [
  [1200, [6]],
  [700, [3, 3]],
  [400, [2, 2, 2]],
] as const) {
  test(`the six totals sit in even rows at ${width}px`, async ({ page }) => {
    await openHistory(page, width);
    await expect.poll(() => tileRows(page)).toEqual(rows);
  });
}
