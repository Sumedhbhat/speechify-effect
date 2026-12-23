import { clips } from "@speechify/harness";
import { chmodSync } from "node:fs";
import { expect, test } from "./fixtures.ts";

const [, clip] = clips;

test("words added across pages all land, and the next dictation spells them your way", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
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
  await add("UNDERSTAND", "understand");
  const list = page.getByRole("list", { name: "Your words" });
  await expect(list.getByRole("listitem")).toContainText([
    "Kubernetes",
    "priyaheard as pria, pre ya, pree",
    "UNDERSTANDheard as understand",
  ]);
  await page.getByRole("button", { name: "Remove Kubernetes" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Status" }).click();
  await app.hold(clip!);
  await expect(page.getByLabel("Last dictation")).toContainText("UNDERSTAND");
});

test("a word that could not be saved stays in the form", async ({ page, launch, openWindow }) => {
  test.skip(process.platform === "win32", "folder permissions work differently on Windows");
  const app = await launch();
  await openWindow(app);
  await page.getByRole("button", { name: "Words" }).click();
  chmodSync(app.data, 0o555);
  try {
    await page.getByRole("textbox", { name: "Write it as" }).fill("Priya");
    await page.getByRole("button", { name: "Add" }).click();
    await expect(page.getByRole("alert")).toContainText("Could not save: writing");
    await expect(page.getByRole("textbox", { name: "Write it as" })).toHaveValue("Priya");
  } finally {
    chmodSync(app.data, 0o755);
  }
});
