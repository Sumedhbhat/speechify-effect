import { expect, type Page } from "@playwright/test";
import type { Entry, Event, Message } from "@speechify/core";
import { fakeTauriScript } from "../fake/build.ts";

interface Options {
  readonly replayed?: Array<Event>;
  readonly replayedUpTo?: number;
  readonly holdReplay?: boolean;
  readonly path?: string;
  readonly windowLabel?: string;
  readonly history?: Array<Entry>;
}

export const openApp = async (
  page: Page,
  {
    replayed = [],
    replayedUpTo,
    holdReplay = false,
    path = "/",
    windowLabel = "main",
    history = [],
  }: Options = {},
) => {
  let seq = replayedUpTo ?? replayed.length;
  await page.addInitScript((fake) => Object.assign(window, fake), {
    speechifySnapshot: { _tag: "Snapshot", id: "", seq, events: replayed },
    speechifyHoldReplay: holdReplay,
    speechifyWindow: windowLabel,
    speechifyHistory: history,
    speechifySavedSettings: [],
    speechifyVocabulary: [],
  });
  await page.addInitScript({ path: fakeTauriScript });
  await page.goto(path);
  await expect(page.getByRole("main")).toHaveAttribute("data-connected", "true");
  const sayAt = (event: Event, at: number) =>
    page.evaluate((message) => window.speechifySay(message), {
      _tag: "Numbered" as const,
      seq: at,
      event,
    });
  return {
    say: (event: Event) => sayAt(event, ++seq),
    sayLate: sayAt,
    sayRaw: (message: Message) => page.evaluate((raw) => window.speechifySay(raw), message),
    releaseReplay: () => page.evaluate(() => window.speechifyReleaseReplay()),
    exit: () => page.evaluate(() => window.speechifyExit()),
    barRequests: () => page.evaluate(() => window.speechifyBarRequests),
    savedSettings: () => page.evaluate(() => window.speechifySavedSettings),
    vocabulary: () => page.evaluate(() => window.speechifyVocabulary),
  };
};
