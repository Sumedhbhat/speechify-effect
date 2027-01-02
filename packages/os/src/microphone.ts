import { describe, PlatformError } from "@speechify/protocol";
import { Microphone } from "./services.ts";
import { sampleRate } from "@speechify/dictation/recognizer";
import { DecibriError, Microphone as Capture } from "decibri";
import { Cause, Effect, Layer, Queue, Stream } from "effect";
import { privacyPage } from "./mac.ts";

const chunkSamples = sampleRate / 10;
const lastWords = "40 millis";
const enoughToJudge = sampleRate / 2;

const permissionPages: Partial<Record<NodeJS.Platform, string>> = {
  darwin: privacyPage("Microphone"),
  win32: "Settings > Privacy & security > Microphone, including access for desktop apps",
};

const permissionPage = permissionPages[process.platform] ?? "the system's sound settings";
const accessDenied = /0x80070005|access is denied/i;

const silent = `The microphone recorded only silence. Check that it is not muted and that Speechify is allowed in ${permissionPage}.`;

const settingsButton = process.platform === "darwin" ? { permission: "Microphone" as const } : {};

const permissionError = (message: string) => new PlatformError({ message, ...settingsButton });

const denied = `Speechify may not use the microphone. Allow it in ${permissionPage}.`;

const explain = (cause: unknown) => {
  const reason = describe(cause);
  const code = cause instanceof DecibriError ? cause.code : undefined;
  if (code === "NO_MICROPHONE_FOUND")
    return "No microphone was found. Connect one and check the system's sound settings.";
  if (code === "DEVICE_ENUMERATION_FAILED")
    return `No microphone could be reached. Check that one is connected and that sound works on this computer. (${reason})`;
  if (code === "DEVICE_FAILED") return `The microphone stopped working: ${reason}`;
  return `The microphone could not be opened: ${reason}`;
};

const toError = (cause: unknown) => {
  const code = cause instanceof DecibriError ? cause.code : undefined;
  if (code === "PERMISSION_DENIED" || accessDenied.test(describe(cause)))
    return permissionError(denied);
  return new PlatformError({ message: explain(cause) });
};

type AudioQueue = Queue.Queue<Float32Array, PlatformError | Cause.Done>;

const pipeInto = (capture: Capture, queue: AudioQueue) => {
  let received = 0;
  let sound = false;
  const fail = (error: PlatformError) => Queue.failCauseUnsafe(queue, Cause.fail(error));
  capture.on("data", (bytes: Buffer) => {
    const samples = new Float32Array(new Uint8Array(bytes).buffer);
    received += samples.length;
    sound ||= samples.some((sample) => sample !== 0);
    Queue.offerUnsafe(queue, samples);
  });
  capture.on("error", (cause) => fail(toError(cause)));
  capture.on("end", () => {
    if (!sound && received >= enoughToJudge) return fail(permissionError(silent));
    Queue.endUnsafe(queue);
  });
};

const startCapture = (queue: AudioQueue) =>
  Effect.try({
    try: () => {
      const capture = new Capture({
        sampleRate,
        channels: 1,
        dtype: "float32",
        framesPerBuffer: chunkSamples,
      });
      pipeInto(capture, queue);
      capture.read(0);
      if (capture.errored) throw capture.errored;
      return capture;
    },
    catch: toError,
  });

export const MicrophoneLive = Layer.succeed(Microphone, {
  open: Effect.gen(function* () {
    const queue: AudioQueue = yield* Queue.unbounded<Float32Array, PlatformError | Cause.Done>();
    const capture = yield* Effect.acquireRelease(startCapture(queue), (started) =>
      Effect.sync(() => started.stop()),
    );
    return {
      audio: Stream.fromQueue(queue),
      stop: Effect.sleep(lastWords).pipe(Effect.andThen(Effect.sync(() => capture.stop()))),
    };
  }),
});
