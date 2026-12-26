import { Microphone, PlatformError, sampleRate } from "@speechify/core";
import { Cause, Effect, Layer, Queue, Stream } from "effect";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";

const bytesPerSample = 4;
const chunkBytes = (sampleRate / 1000) * 160 * bytesPerSample;
const gracefulStop = "1 second";

const macFfmpegLocations = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"];

const macFfmpeg = () => macFfmpegLocations.find((path) => existsSync(path)) ?? "ffmpeg";

const recorders: Partial<Record<NodeJS.Platform, readonly [string, ReadonlyArray<string>]>> = {
  linux: ["arecord", ["-q", "-t", "raw", "-f", "FLOAT_LE", "-r", `${sampleRate}`, "-c", "1"]],
  darwin: [
    macFfmpeg(),
    [
      "-loglevel",
      "error",
      "-f",
      "avfoundation",
      "-i",
      ":0",
      "-ac",
      "1",
      "-ar",
      `${sampleRate}`,
      "-f",
      "f32le",
      "-",
    ],
  ],
};

const toSamples = (bytes: Buffer) => {
  const copy = new Uint8Array(bytes.length - (bytes.length % bytesPerSample));
  copy.set(bytes.subarray(0, copy.length));
  return new Float32Array(copy.buffer);
};

type AudioQueue = Queue.Queue<Float32Array, PlatformError | Cause.Done>;

const pipeInto = (
  recorder: ChildProcess,
  queue: AudioQueue,
  name: string,
  stopping: () => boolean,
) => {
  let pending = Buffer.alloc(0);
  recorder.stdout?.on("data", (data: Buffer) => {
    pending = Buffer.concat([pending, data]);
    if (pending.length < chunkBytes) return;
    Queue.offerUnsafe(queue, toSamples(pending));
    pending = pending.subarray(pending.length - (pending.length % bytesPerSample));
  });
  const failWith = (message: string) =>
    Queue.failCauseUnsafe(queue, Cause.fail(new PlatformError({ message })));
  recorder.on("error", (cause) => failWith(`${name} could not start: ${cause.message}`));
  recorder.on("close", (code, signal) => {
    if (!stopping() && code !== 0)
      return failWith(`${name} stopped unexpectedly (${signal ?? `exit ${code}`})`);
    if (pending.length >= bytesPerSample) Queue.offerUnsafe(queue, toSamples(pending));
    Queue.endUnsafe(queue);
  });
};

const exited = (recorder: ChildProcess) =>
  Effect.callback<void>((resume) => {
    if (recorder.exitCode !== null || recorder.signalCode !== null) return resume(Effect.void);
    recorder.once("close", () => resume(Effect.void));
  });

const stopGracefully = (recorder: ChildProcess) =>
  Effect.sync(() => recorder.kill("SIGINT")).pipe(
    Effect.andThen(exited(recorder)),
    Effect.timeoutOrElse({
      duration: gracefulStop,
      orElse: () => Effect.sync(() => recorder.kill("SIGKILL")),
    }),
  );

export const MicrophoneLive = Layer.succeed(Microphone, {
  open: Effect.gen(function* () {
    const recorder = recorders[process.platform];
    if (!recorder)
      return yield* new PlatformError({ message: `no recorder for ${process.platform}` });
    const [name, args] = recorder;
    const queue: AudioQueue = yield* Queue.unbounded<Float32Array, PlatformError | Cause.Done>();
    let stopping = false;
    const child = yield* Effect.acquireRelease(
      Effect.sync(() => spawn(name, args, { stdio: ["ignore", "pipe", "inherit"] })),
      (spawned) => Effect.sync(() => spawned.kill("SIGKILL")),
    );
    pipeInto(child, queue, name, () => stopping);
    return {
      audio: Stream.fromQueue(queue),
      stop: Effect.sync(() => (stopping = true)).pipe(Effect.andThen(stopGracefully(child))),
    };
  }),
});
