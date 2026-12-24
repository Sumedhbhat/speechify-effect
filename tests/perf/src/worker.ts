import { TextPipeline } from "@speechify/core";
import { type App, chunkCount, clips, fakeChat, samples, startApp } from "@speechify/harness";
import { ChatLive } from "@speechify/os/chat";
import { Effect, Layer, ManagedRuntime } from "effect";
import { between, memory, read, type Reading } from "./counters.ts";
import type { Order, Result } from "./protocol.ts";

const polishPasses = 1;

const reply = (result: Result) =>
  new Promise<void>((sent) => process.send?.(result, undefined, {}, () => sent()));

const heardCounter = (app: App) => {
  let heard = 0;
  const waiting = new Set<() => void>();
  app.onLine((line) => {
    if (!line.includes('"_tag":"Heard"')) return;
    heard += 1;
    waiting.forEach((check) => check());
  });
  return {
    reset: () => void (heard = 0),
    atLeast: (count: number) =>
      new Promise<void>((done) => {
        const check = () => {
          if (heard < count) return;
          waiting.delete(check);
          done();
        };
        waiting.add(check);
        check();
      }),
  };
};

const dictate = async (app: App, heard: ReturnType<typeof heardCounter>, index: number) => {
  const clip = clips[index];
  if (clip === undefined) throw new Error(`there is no clip ${index}`);
  const chunks = chunkCount(samples(clip));
  heard.reset();
  const pressed = read();
  const release = await app.pressAndHold(clip, "RightShift", { pace: "lockstep" });
  await heard.atLeast(chunks);
  const caughtUp = read();
  await release();
  await app.nextPaste();
  const pasted = read();
  await app.waitFor("HistorySaved");
  return { listen: between(pressed, caughtUp), release: between(caughtUp, pasted) };
};

const polisher = async () => {
  const chat = await fakeChat((said) => said);
  const runtime = ManagedRuntime.make(TextPipeline.layer.pipe(Layer.provide(ChatLive)));
  const polish = { url: chat.url, model: "perf" };
  const once = (text: string) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const pipeline = yield* TextPipeline;
        return yield* pipeline.clean(text, { cleanup: true, terms: [], polish });
      }),
    );
  return {
    run: async (): Promise<Reading> => {
      const start = read();
      for (let pass = 0; pass < polishPasses; pass += 1)
        for (const clip of clips) await once(clip.transcript);
      return between(start, read());
    },
    close: async () => {
      await runtime.dispose();
      await chat.close();
    },
  };
};

const app = await startApp();
const heard = heardCounter(app);
await app.waitFor("Loading");
const started = read();
await app.waitFor("Ready");
const loaded = read();

if (process.argv.includes("--cold")) {
  await dictate(app, heard, 0);
  await reply({ start: started, load: between(started, loaded), memory: memory() });
  process.exit(0);
}

await reply({});
const polishing = await polisher();

process.on("message", async (order: Order) => {
  if (order.do === "clip") await reply(await dictate(app, heard, order.index));
  if (order.do === "polish") await reply({ polish: await polishing.run() });
  if (order.do === "quit") {
    await polishing.close();
    await app.close();
    process.exit(0);
  }
});
