import type { Updater } from "@speechify/updates";
import { test as base, type Page } from "@playwright/test";
import { type App, type AppOptions, startApp } from "@speechify/harness";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shellScript } from "../shell/build.ts";

const { version } = JSON.parse(
  readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
) as { version: string };

const coverageDir = process.env.SPEECHIFY_BROWSER_COVERAGE;

interface Exit {
  readonly status: string;
  readonly lines: ReadonlyArray<string>;
  readonly log: string;
}

interface WindowOptions {
  readonly page?: Page;
  readonly path?: string;
  readonly label?: string;
  readonly holdReplay?: boolean;
  readonly unreachable?: boolean;
  readonly installed?: string;
  readonly name?: string;
  readonly updater?: Updater["Service"];
  readonly exit?: Exit;
  readonly crashedBefore?: Exit;
}

const isSnapshot = (line: string) => (JSON.parse(line) as { _tag: string })._tag === "Snapshot";

const deliverTo = (page: Page, app: App, replay: Hold | undefined, exit: WindowOptions["exit"]) => {
  let delivered = Promise.resolve();
  const deliver = (work: () => Promise<unknown>) => {
    delivered = delivered.then(work).then(
      () => undefined,
      () => undefined,
    );
  };
  const send = (line: string) =>
    deliver(() => page.evaluate((sent) => window.speechifyLine(sent), line));
  const stop = app.onLine((line) => {
    if (replay !== undefined && isSnapshot(line)) replay.hold(() => send(line));
    else send(line);
  });
  void app.exited.then(() => {
    stop();
    deliver(() => page.evaluate((payload) => window.speechifyExit(payload), exit ?? null));
  });
};

interface Hold {
  readonly hold: (deliver: () => void) => void;
  readonly held: Promise<void>;
  readonly release: () => void;
}

const holding = (): Hold => {
  const held = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  return {
    hold: (deliver) => {
      held.resolve();
      void released.promise.then(deliver);
    },
    held: held.promise,
    release: () => released.resolve(),
  };
};

const connect = async (
  page: Page,
  app: App,
  {
    path = "/",
    label = "main",
    holdReplay = false,
    unreachable = false,
    installed = version,
    name = "Speechify Effect",
    updater,
    exit,
    crashedBefore,
  }: WindowOptions,
) => {
  let attached = false;
  if (updater) {
    await page.exposeFunction("speechifyPage", updater.page);
    await page.exposeFunction("speechifyDownload", updater.download);
    await page.exposeFunction("speechifyInstall", updater.install);
  }
  const replay = holdReplay ? holding() : undefined;
  await page.exposeBinding("speechifySend", (_source, line: string) => {
    if (unreachable) throw new Error("Broken pipe");
    if (!attached) deliverTo(page, app, replay, exit ?? crashedBefore);
    attached = true;
    return app.sendLine(line);
  });
  await page.addInitScript((shell) => Object.assign(window, shell), {
    speechifyWindow: label,
    speechifyVersion: installed,
    speechifyName: name,
  });
  await page.addInitScript({ path: shellScript });
  if (crashedBefore)
    await page.addInitScript(
      (exited) => Object.assign(window, { speechifyExited: exited }),
      crashedBefore,
    );
  await page.goto(path);
  await page.locator('main[data-connected="true"]').waitFor();
  return {
    barRequests: () => page.evaluate(() => window.speechifyBarRequests),
    timesShown: () => page.evaluate(() => window.speechifyShown),
    exit: (how: Exit) => page.evaluate((payload) => window.speechifyExit(payload), how),
    settingsOpened: () => page.evaluate(() => window.speechifyOpened),
    replayHeld: () => replay?.held ?? Promise.resolve(),
    releaseReplay: () => replay?.release(),
  };
};

export const test = base.extend<{
  launch: (options?: AppOptions) => Promise<App>;
  openWindow: (app: App, options?: WindowOptions) => Promise<Awaited<ReturnType<typeof connect>>>;
}>({
  launch: async ({}, use) => {
    const apps: Array<App> = [];
    await use(async (options) => {
      const app = await startApp(options);
      apps.push(app);
      return app;
    });
    await Promise.all(apps.map((app) => app.close()));
  },
  openWindow: async ({ page }, use, testInfo) => {
    const covered: Array<Page> = [];
    await use(async (app, options = {}) => {
      const target = options.page ?? page;
      if (coverageDir && !covered.includes(target)) {
        await target.coverage.startJSCoverage({ resetOnNavigation: false });
        covered.push(target);
      }
      return connect(target, app, options);
    });
    if (!coverageDir) return;
    mkdirSync(coverageDir, { recursive: true });
    for (const [index, covering] of covered.entries()) {
      if (covering.isClosed()) continue;
      const origin = new URL(covering.url()).origin;
      const entries = (await covering.coverage.stopJSCoverage()).filter(
        (entry) =>
          entry.url.startsWith(origin + "/") &&
          (entry.url.startsWith(origin + "/src/") ||
            entry.url.includes("/packages/updates/src/")) &&
          !entry.url.endsWith(".css"),
      );
      const name = `${testInfo.testId}-${index}.json`;
      writeFileSync(join(coverageDir, name), JSON.stringify(entries));
    }
  },
});

export { expect } from "@playwright/test";
