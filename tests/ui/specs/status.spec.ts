import { clips, fakeChat } from "@speechify/harness";
import { expect, test } from "./fixtures.ts";

const [clip, second] = clips;

test("the window follows the model from download to ready, then shows live and pasted text", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch({ holdDownload: true });
  await openWindow(app);
  await expect(page.getByRole("heading")).toHaveText("Downloading the speech model");
  await expect(page.getByRole("progressbar", { name: "Download" })).toHaveAttribute("value", "0.5");
  await app.finishDownload();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(page.getByText(/^Speechify \d+\.\d+\.\d+$/)).toBeVisible();
  const release = await app.pressAndHold(clip!);
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).not.toBeEmpty();
  await release();
  const pasted = await app.nextPaste();
  await expect(page.getByLabel("Last dictation")).toHaveText(pasted);
  await expect(page.getByLabel("Live text")).toHaveCount(0);
  await expect(page.getByLabel("Speed")).toHaveText(
    /^Pasted \d+\.\d s after you stopped dictating: recognition \d+ ms, cleanup \d+ ms, paste \d+ ms$/,
  );
});

test("a window opened later shows what already happened, and a failure is an alert", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await app.waitFor("Ready");
  await app.hold(clip!);
  const pasted = await app.nextPaste();
  await openWindow(app);
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await expect(page.getByLabel("Last dictation")).toHaveText(pasted);
  await app.failMicrophone("the microphone is unplugged");
  await app.tapKey();
  await expect(page.getByRole("alert")).toHaveText("the microphone is unplugged");
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
});

test("a failure while starting stops the app, and so does the program exiting", async ({
  page,
  launch,
  openWindow,
}) => {
  const broken = await launch({ keysFail: "cannot read the keyboard" });
  await openWindow(broken);
  await expect(page.getByRole("heading")).toHaveText("Speechify stopped");
  await expect(page.getByRole("alert")).toHaveText("cannot read the keyboard");
  const app = await launch();
  const other = await page.context().newPage();
  await openWindow(app, { page: other });
  await expect(other.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await app.close();
  await expect(other.getByRole("heading")).toHaveText("Speechify stopped");
  await expect(other.getByRole("alert")).toHaveText("The dictation program stopped.");
});

test("polishing shows while the model works, and a refused polish is a notice", async ({
  page,
  launch,
  openWindow,
}) => {
  const answered = Promise.withResolvers<void>();
  const model = await fakeChat(async (said) => {
    await answered.promise;
    return `${said} 42`;
  });
  try {
    const app = await launch();
    await app.ask({
      _tag: "ChangeSettings",
      id: "polish",
      changes: { polish: true, polishUrl: model.url },
    });
    await openWindow(app);
    await app.hold(clip!);
    await expect(page.getByRole("heading")).toHaveText("Polishing");
    answered.resolve();
    await expect(page.getByRole("status")).toContainText("Pasted without polishing: ");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
    await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
  } finally {
    answered.resolve();
    await model.close();
  }
});

test("another window catching up does not reset this one, and each press keeps its own text", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  const releaseFirst = await app.pressAndHold(clip!);
  const live = page.getByLabel("Live text");
  await expect(live).not.toBeEmpty();
  const heard = await live.textContent();
  const other = await page.context().newPage();
  await openWindow(app, { page: other });
  await expect(other.getByLabel("Live text")).toHaveText(heard ?? "");
  await expect(live).toHaveText(heard ?? "");
  await releaseFirst();
  const releaseSecond = await app.pressAndHold(second!);
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await expect(page.getByLabel("Live text")).not.toHaveText(heard ?? "");
  await releaseSecond();
  await app.nextPaste();
  await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
});
