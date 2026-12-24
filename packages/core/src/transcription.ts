import { Cause, Clock, Effect, Queue } from "effect";
import type { PlatformError } from "./errors.ts";
import { isSilent, pause, quietest } from "./quiet.ts";
import { type Reserved, sampleRate, type Streaming } from "./recognizer.ts";
import { fullText, type Transcript } from "./transcript.ts";

const second = sampleRate;
const behind = 4 * second;
const segment = 90 * second;
const piece = 10 * second;
const hold = 2 * second;
const search = 4 * second;
const shortestPiece = second / 10;
const keepingUp = 10;
const shortAtRelease = 5 * second;
const nothingLive: Transcript = { committed: "", tentative: "" };

export type Heard = Queue.Dequeue<Float32Array, PlatformError | Cause.Done>;
export type Report = (live: Transcript) => Effect.Effect<void>;

type Ending = "rotated" | "behind" | "keptUp" | "ended" | "endedBehind" | "endedShort";

const joined = (parts: ReadonlyArray<Float32Array>) => {
  if (parts.length === 1) return parts[0]!;
  const whole = new Float32Array(parts.reduce((length, part) => length + part.length, 0));
  parts.reduce((at, part) => (whole.set(part, at), at + part.length), 0);
  return whole;
};

const writing = (transcribeOffline: Reserved["transcribe"], report: Report) => {
  let said = "";
  let pending: Array<Float32Array> = [];
  let waiting = 0;
  let spoken: Array<Float32Array> | undefined = [];
  let spokenLength = 0;

  const add = (text: string) => {
    const trimmed = text.trim();
    if (trimmed !== "") said = said === "" ? trimmed : `${said} ${trimmed}`;
  };

  const withSaid = (live: Transcript): Transcript => {
    if (said === "") return live;
    const committed = live.committed.trim();
    if (committed !== "") return { committed: `${said} ${committed}`, tentative: live.tentative };
    const tentative = live.tentative.trim();
    return { committed: said, tentative: tentative === "" ? "" : ` ${tentative}` };
  };

  const front = (count: number) => {
    pending = [joined(pending)];
    return pending[0]!.subarray(0, Math.min(count, waiting));
  };

  const take = (count: number) => {
    const taken = front(count);
    pending = taken.length < waiting ? [pending[0]!.subarray(taken.length)] : [];
    waiting -= taken.length;
    return taken;
  };

  const hear = (heard: Heard) =>
    Queue.takeAll(heard).pipe(
      Effect.map((chunks) => {
        pending.push(...chunks);
        waiting += chunks.reduce((length, chunk) => length + chunk.length, 0);
        return false;
      }),
      Effect.catchIf(Cause.isDone, () => Effect.succeed(true)),
    );

  const isShort = () => spoken !== undefined && spokenLength + waiting <= shortAtRelease;

  const feedWaiting = (stream: Streaming, ended: () => boolean) =>
    Effect.gen(function* () {
      let fed = 0;
      while (!(ended() && isShort())) {
        const chunk = pending.shift();
        if (chunk === undefined) break;
        waiting -= chunk.length;
        fed += chunk.length;
        spokenLength += chunk.length;
        if (spokenLength <= shortAtRelease) spoken?.push(chunk);
        else spoken = undefined;
        yield* report(withSaid(yield* stream.feed(chunk)));
      }
      return fed;
    });

  const finishAt = (stream: Streaming, cut: number) =>
    Effect.gen(function* () {
      spoken = undefined;
      const audio = take(cut);
      if (audio.length > 0) yield* stream.feed(audio);
      add(fullText(yield* stream.finish));
      yield* report(withSaid(nothingLive));
    });

  const finishAtPause = (stream: Streaming) => finishAt(stream, quietest(front(search)));

  const finishStream = (stream: Streaming) =>
    Effect.gen(function* () {
      if (waiting > behind) {
        yield* finishAtPause(stream);
        return "endedBehind" as const;
      }
      if (spoken !== undefined && isShort()) {
        pending = [...spoken, ...pending];
        waiting += spokenLength;
        return "endedShort" as const;
      }
      yield* feedWaiting(stream, () => false);
      const final = yield* stream.finish;
      yield* report(withSaid(final));
      add(fullText(final));
      return "ended" as const;
    });

  const stream = (heard: Heard, open: Reserved["stream"]) =>
    Effect.gen(function* () {
      const streaming = yield* open;
      let fed = 0;
      while (true) {
        if (fed >= segment && waiting >= hold) {
          const held = front(behind);
          const cut = pause(held) ?? (waiting >= behind ? quietest(held) : undefined);
          if (cut !== undefined) {
            yield* finishAt(streaming, cut);
            return "rotated" as const;
          }
        }
        if (waiting > behind) {
          yield* finishAtPause(streaming);
          return "behind" as const;
        }
        if (fed < segment && waiting > 0)
          fed += yield* feedWaiting(streaming, () => heard.state._tag !== "Open");
        if (yield* hear(heard)) return yield* finishStream(streaming);
      }
    }).pipe(Effect.scoped);

  const pieceEnd = () => piece - search + quietest(front(piece).subarray(piece - search));

  const transcribePiece = (cut: number) =>
    Effect.gen(function* () {
      const began = yield* Clock.currentTimeMillis;
      const audio = take(cut);
      if (audio.length >= shortestPiece && !isSilent(audio)) add(yield* transcribeOffline(audio));
      return (yield* Clock.currentTimeMillis) - began;
    });

  const nextPiece = () => (waiting <= piece + hold ? waiting : pieceEnd());

  const transcribeRest = Effect.gen(function* () {
    for (let cut = nextPiece(); cut > 0; cut = nextPiece()) yield* transcribePiece(cut);
  });

  const transcribeAll = Effect.gen(function* () {
    const audio = take(waiting);
    if (audio.length > 0) add(yield* transcribeOffline(audio));
    yield* report(withSaid(nothingLive));
  });

  const catchUp = (heard: Heard) =>
    Effect.gen(function* () {
      let fast = false;
      while (true) {
        for (let cut = waiting >= piece ? pieceEnd() : 0; cut > 0;) {
          const took = yield* transcribePiece(cut);
          yield* report(withSaid(nothingLive));
          fast = took * keepingUp < (cut / second) * 1_000;
          cut = waiting >= piece ? pieceEnd() : 0;
        }
        const ended = yield* hear(heard);
        if (fast && !ended && waiting < behind) return "keptUp" as const;
        fast = false;
        if (ended) return "endedBehind" as const;
      }
    });

  return {
    said: () => said,
    stream,
    catchUp,
    transcribeRest,
    transcribeAll,
    start: (audio: Float32Array) => {
      pending = [audio];
      waiting = audio.length;
    },
  };
};

export const transcribe = (reserved: Reserved, heard: Heard, report: Report) =>
  Effect.gen(function* () {
    const work = writing(reserved.transcribe, report);
    let ending: Ending = "keptUp";
    while (true) {
      ending =
        ending === "behind"
          ? yield* work.catchUp(heard)
          : yield* work.stream(heard, reserved.stream);
      if (ending === "behind") yield* Effect.logInfo("the speech model fell behind; catching up");
      if (ending === "endedBehind") yield* work.transcribeRest;
      if (ending === "endedShort") yield* work.transcribeAll;
      if (ending !== "rotated" && ending !== "behind" && ending !== "keptUp") return work.said();
    }
  });

export const transcribeRecording = (
  transcribeOffline: Reserved["transcribe"],
  audio: Float32Array,
) =>
  Effect.gen(function* () {
    const work = writing(transcribeOffline, () => Effect.void);
    work.start(audio);
    yield* work.transcribeRest;
    return work.said();
  });
