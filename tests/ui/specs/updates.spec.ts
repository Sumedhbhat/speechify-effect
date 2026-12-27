import { fakeUpdater } from "@speechify/harness/updates";
import { expect, test } from "./fixtures.ts";

const release = (version: string, day: number, branch?: string) => ({
  name: `Speechify Effect ${version}${branch ? " — Preview of " + branch : ""}`,
  tag_name: "v" + version,
  draft: false,
  prerelease: version.includes("-"),
  published_at: `2026-12-${day}T00:00:00Z`,
  assets: [{ name: "update.json" }],
});

const current = release("0.2.0-preview.30", 20, "fix/shortcuts");
const older = release("0.2.0-preview.9", 10, "audio/stream");
const nightly = release("0.2.0-nightly.24", 18);
const stable = release("0.1.1", 15);

test("only a chosen preview installs, including an older one on another page", async ({
  launch,
  openWindow,
  page,
}) => {
  const feed = fakeUpdater([
    [current, { ...older, draft: true }, { ...older, assets: [] }, ...Array(97).fill(nightly)],
    [stable, older],
  ]);
  const app = await launch({ holdDownload: true });
  await openWindow(app, { updater: feed.service, installed: "0.2.0-preview.30" });
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Update channel")).toHaveValue("Preview");
  await expect(page.getByText("Installed 0.2.0-preview.30 (Preview)")).toBeVisible();
  expect(feed.pages).toEqual([]);
  await page.getByRole("button", { name: "Browse previews" }).click();
  await expect(page.getByRole("radio")).toHaveCount(1);
  await expect(page.getByRole("radio", { name: /fix\/shortcuts/ })).toBeDisabled();
  await page.getByRole("button", { name: "Load older previews" }).click();
  await expect(page.getByRole("radio")).toHaveCount(2);
  await page.getByRole("radio", { name: /audio\/stream.*0\.2\.0-preview\.9.*2026-12-10/ }).check();
  expect(feed.pages).toEqual([1, 2]);
  expect(feed.installs).toEqual([]);
  await page.getByRole("button", { name: "Download 0.2.0-preview.9" }).click();
  await page.getByRole("button", { name: "Status" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  const install = page.getByRole("button", { name: "Install 0.2.0-preview.9 and restart" });
  await expect(install).toBeEnabled();
  expect(feed.downloads).toEqual(["0.2.0-preview.9"]);
  expect(feed.installs).toEqual([]);
  await install.click();
  await expect(page.getByRole("status")).toHaveText("Restarting…");
  expect(feed.installs).toEqual(["0.2.0-preview.9"]);
});

test("loading older previews keeps a downloaded preview ready to install", async ({
  launch,
  openWindow,
  page,
}) => {
  const other = release("0.2.0-preview.28", 19, "ui/window");
  const feed = fakeUpdater([[current, other, ...Array(98).fill(nightly)], [older]]);
  const app = await launch({ holdDownload: true });
  await openWindow(app, { updater: feed.service, installed: "0.2.0-preview.30" });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Browse previews" }).click();
  await page.getByRole("radio", { name: /ui\/window/ }).check();
  await page.getByRole("button", { name: "Download 0.2.0-preview.28" }).click();
  const install = page.getByRole("button", { name: "Install 0.2.0-preview.28 and restart" });
  await expect(install).toBeEnabled();
  await page.getByRole("button", { name: "Load older previews" }).click();
  await expect(page.getByRole("radio")).toHaveCount(3);
  await expect(page.getByRole("radio", { name: /ui\/window/ })).toBeChecked();
  await install.click();
  await expect(page.getByRole("status")).toHaveText("Restarting…");
  expect(feed.installs).toEqual(["0.2.0-preview.28"]);
});

test("switching from an installed preview to Nightly offers the latest nightly, even an older one", async ({
  launch,
  openWindow,
  page,
}) => {
  const feed = fakeUpdater([[current, nightly, release("0.2.0-nightly.7", 11)]]);
  const app = await launch({ holdDownload: true });
  await openWindow(app, { updater: feed.service, installed: "0.2.0-preview.30" });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Update channel").selectOption("Nightly");
  await expect(page.getByRole("radio")).toHaveCount(1);
  await expect(page.getByRole("radio", { name: /0\.2\.0-nightly\.24/ })).toBeChecked();
  expect(feed.downloads).toEqual([]);
  await page.getByRole("button", { name: "Download 0.2.0-nightly.24" }).click();
  await page.getByRole("button", { name: "Install 0.2.0-nightly.24 and restart" }).click();
  await expect(page.getByRole("status")).toHaveText("Restarting…");
  expect(feed.pages).toEqual([1]);
  expect(feed.downloads).toEqual(["0.2.0-nightly.24"]);
  expect(feed.installs).toEqual(["0.2.0-nightly.24"]);
});

test("switching to a channel without signed releases says so and names what is installed", async ({
  launch,
  openWindow,
  page,
}) => {
  const feed = fakeUpdater([[current, { ...nightly, assets: [] }]]);
  const app = await launch({ holdDownload: true });
  await openWindow(app, { updater: feed.service, installed: "0.2.0-preview.30" });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Update channel").selectOption("Nightly");
  await expect(
    page.getByText(
      "No signed nightly releases are available yet. You still have 0.2.0-preview.30 (Preview).",
    ),
  ).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Download|Install/ })).toHaveCount(0);
});

test("Stable uses latest and switching to Nightly survives a restart without installing", async ({
  launch,
  openWindow,
  page,
}) => {
  const feed = fakeUpdater(
    [Array(100).fill(current), [older, release("0.2.0-nightly.7", 11), nightly]],
    [stable],
  );
  const app = await launch({ holdDownload: true });
  await openWindow(app, { updater: feed.service });
  await page.getByRole("button", { name: "Settings" }).click();
  const check = page.getByRole("button", { name: "Check for updates" });
  await check.click();
  await page.getByRole("radio", { name: /0\.1\.1/ }).check();
  await page.getByLabel("Update channel").selectOption("Nightly");
  await expect(page.getByLabel("Update channel")).toHaveValue("Nightly");
  await expect(page.getByRole("radio", { name: /nightly\.24/ })).toBeChecked();
  await expect(page.getByRole("button", { name: /Install/ })).toHaveCount(0);
  expect(feed.pages).toEqual([null, 1, 2]);
  await app.close();
  const later = await page.context().newPage();
  await openWindow(await launch({ data: app.data, holdDownload: true }), {
    page: later,
    updater: feed.service,
  });
  await later.getByRole("button", { name: "Settings" }).click();
  await expect(later.getByLabel("Update channel")).toHaveValue("Nightly");
  expect(feed.pages).toEqual([null, 1, 2]);
  await later.getByRole("button", { name: "Check for updates" }).click();
  await expect(later.getByRole("radio")).toHaveCount(1);
  await expect(later.getByRole("radio", { name: /nightly\.24/ })).toBeVisible();
  expect(feed.pages).toEqual([null, 1, 2, 1, 2]);
  expect(feed.installs).toEqual([]);
});

test("a failed check and a failed install keep the reason and allow a retry", async ({
  launch,
  openWindow,
  page,
}) => {
  const feed = fakeUpdater(
    [[older]],
    new Error("GitHub rate limit"),
    "Administrator access denied",
  );
  await openWindow(await launch({ holdDownload: true }), { updater: feed.service });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Check for updates" }).click();
  await expect(page.getByRole("alert")).toContainText("GitHub rate limit");
  await page.getByLabel("Update channel").selectOption("Preview");
  await page.getByRole("button", { name: "Browse previews" }).click();
  await page.getByRole("radio", { name: /audio\/stream/ }).check();
  const download = page.getByRole("button", { name: /Download 0.2.0/ });
  await download.click();
  await page.getByRole("button", { name: /Install 0.2.0/ }).click();
  await expect(page.getByRole("alert")).toContainText("Administrator access denied");
  await expect(download).toBeEnabled();
  expect(feed.installs).toEqual([]);
  await page.getByLabel("Update channel").selectOption("Stable");
  await expect(page.getByRole("alert")).toContainText("GitHub rate limit");
  await expect(page.getByLabel("Update channel")).toHaveValue("Stable");
  await expect(download).toHaveCount(0);
});

test("an unreadable answer from GitHub is reported after switching channel", async ({
  launch,
  openWindow,
  page,
}) => {
  const feed = fakeUpdater([[{ tag_name: "v0.2.0-nightly.24" }]]);
  await openWindow(await launch({ holdDownload: true }), { updater: feed.service });
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Update channel").selectOption("Nightly");
  await expect(page.getByRole("alert")).toContainText("Could not check for updates.");
  await expect(page.getByLabel("Update channel")).toBeEnabled();
  await expect(page.getByLabel("Update channel")).toHaveValue("Nightly");
});

test("a local build names itself where macOS lists it, and offers no updates", async ({
  launch,
  openWindow,
  page,
}) => {
  const app = await launch({ without: ["Accessibility"] });
  await openWindow(app, { name: "Speechify Effect Local" });
  await expect(page.getByRole("dialog")).toContainText("Turn on Speechify Effect Local in");
  await app.allow("Accessibility");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Polish")).toBeVisible();
  await expect(page.getByText("Update channel")).toHaveCount(0);
});

test("an app that cannot learn its own name offers no updates", async ({
  launch,
  openWindow,
  page,
}) => {
  await openWindow(await launch(), { name: "" });
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByLabel("Polish")).toBeVisible();
  await expect(page.getByText("Update channel")).toHaveCount(0);
});
