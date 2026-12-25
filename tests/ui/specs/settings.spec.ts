import { clips, fakeChat } from "@speechify/harness";
import { expect, test } from "./fixtures.ts";

const [clip] = clips;

test("each change is saved at once, and quick changes survive a restart", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await page.getByRole("button", { name: "Settings" }).click();
  const cleanup = page.getByRole("checkbox", { name: /Clean up text/ });
  const bar = page.getByRole("checkbox", { name: /Show the bar/ });
  const recordings = page.getByRole("checkbox", { name: /Keep recordings/ });
  const learned = page.getByRole("checkbox", { name: /Use learned words/ });
  await expect(cleanup).toBeChecked();
  await expect(recordings).toBeChecked();
  await expect(learned).not.toBeChecked();
  await cleanup.click();
  await bar.click();
  await recordings.click();
  await learned.click();
  await expect(cleanup).not.toBeChecked();
  await expect(bar).not.toBeChecked();
  await expect(recordings).not.toBeChecked();
  await expect(learned).toBeChecked();
  await app.close();
  const restarted = await launch({ data: app.data });
  const later = await page.context().newPage();
  await openWindow(restarted, { page: later });
  await later.getByRole("button", { name: "Settings" }).click();
  await expect(later.getByRole("checkbox", { name: /Clean up text/ })).not.toBeChecked();
  await expect(later.getByRole("checkbox", { name: /Show the bar/ })).not.toBeChecked();
  await expect(later.getByRole("checkbox", { name: /Keep recordings/ })).not.toBeChecked();
  await expect(later.getByRole("checkbox", { name: /Use learned words/ })).toBeChecked();
});

test("the chosen key is named on the status page and a double tap of it dictates", async ({
  page,
  launch,
  openWindow,
}) => {
  const app = await launch();
  await openWindow(app);
  await expect(page.getByRole("heading")).toHaveText("Hold Right Shift and speak");
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("combobox", { name: "Dictation key" }).selectOption("Right Alt");
  const handsFree = page.getByRole("checkbox", { name: /Hands-free/ });
  await handsFree.click();
  await expect(handsFree).toBeChecked();
  await page.getByRole("button", { name: "Status" }).click();
  await expect(page.getByRole("heading")).toHaveText("Hold Right Alt and speak, or tap it twice");
  await app.doubleTap(clip!, "RightAlt");
  await expect(page.getByRole("heading")).toHaveText("Listening");
  await app.tapKey("RightAlt", 100);
  await expect(page.getByLabel("Last dictation")).toHaveText(await app.nextPaste());
});

test("a language model switched on in Settings polishes the next dictation", async ({
  page,
  launch,
  openWindow,
}) => {
  const model = await fakeChat((said) => said.toUpperCase());
  try {
    const app = await launch();
    await openWindow(app);
    await page.getByRole("button", { name: "Settings" }).click();
    const polish = page.getByRole("checkbox", { name: /Polish with a language model/ });
    await polish.click();
    await expect(polish).toBeChecked();
    const server = page.getByRole("textbox", { name: "Polishing server" });
    await server.fill(model.url);
    await server.press("Enter");
    const name = page.getByRole("textbox", { name: "Polishing model" });
    await name.fill("qwen3:4b");
    await name.blur();
    await page.getByRole("button", { name: "Status" }).click();
    await expect
      .poll(() =>
        app.messages.some(
          (message) =>
            message._tag === "Numbered" &&
            message.event._tag === "SettingsChanged" &&
            message.event.settings.polishModel === "qwen3:4b",
        ),
      )
      .toBe(true);
    await app.hold(clip!);
    const pasted = await app.nextPaste();
    expect(pasted).toBe(pasted.toUpperCase());
    await expect(page.getByLabel("Last dictation")).toHaveText(pasted);
    expect(model.chats().map((chat) => chat.body.model)).toEqual(["qwen3:4b"]);
  } finally {
    await model.close();
  }
});
