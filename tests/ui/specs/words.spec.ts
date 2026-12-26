import { expect, test } from "@playwright/test";
import { openApp } from "./app.ts";

test("words can be added and removed, and quick saves all land across pages", async ({ page }) => {
  const app = await openApp(page, {
    replayed: [{ _tag: "VocabularyChanged", terms: [] }, { _tag: "Ready" }],
  });
  const add = async (written: string, heard: string) => {
    await page.getByRole("textbox", { name: "Write it as" }).fill(written);
    await page.getByRole("textbox", { name: "Often heard as" }).fill(heard);
    await page.getByRole("button", { name: "Add" }).click();
  };
  await page.getByRole("button", { name: "Words" }).click();
  await add("Priya", "pria, pre ya");
  await add("Kubernetes", "");
  await page.getByRole("button", { name: "Status" }).click();
  await page.getByRole("button", { name: "Words" }).click();
  await add("priya", "pree");
  const list = page.getByRole("list", { name: "Your words" });
  await expect(list.getByRole("listitem")).toContainText([
    "Kubernetes",
    "priyaheard as pria, pre ya, pree",
  ]);
  await expect.poll(app.vocabulary).toEqual([
    { written: "Kubernetes", heard: [] },
    { written: "priya", heard: ["pria", "pre ya", "pree"] },
  ]);
  await page.getByRole("button", { name: "Remove Kubernetes" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
});

test("the word form waits until the list has arrived", async ({ page }) => {
  await openApp(page, { replayed: [{ _tag: "Ready" }] });
  await page.getByRole("button", { name: "Words" }).click();
  await expect(page.getByRole("button", { name: "Add" })).toBeDisabled();
});

test("a word that could not be saved stays in the form", async ({ page }) => {
  await openApp(page, { replayed: [{ _tag: "VocabularyChanged", terms: [] }, { _tag: "Ready" }] });
  await page.getByRole("button", { name: "Words" }).click();
  await page.getByRole("textbox", { name: "Write it as" }).fill("Refused");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("alert")).toHaveText("Could not save: disk full");
  await expect(page.getByRole("textbox", { name: "Write it as" })).toHaveValue("Refused");
});
