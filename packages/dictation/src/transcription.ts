import { Cause, Clock, Effect, Queue } from "effect";
import type { PlatformError, Transcript } from "@speechify/protocol";
import { isSilent, pause, quietest } from "./quiet.ts";
import { type Reserved, sampleRate, type Streaming } from "@speechify/contracts";

const fullText = ({ committed, tentative }: Transcript) => (committed + tentative).trim();

const second = sampleRate;
const behind = 4 * second;
const segment = 90 * second;
const piece = 10 * second;
const hold = 2 * second;
const longestPiece = piece + hold;
const rewriteSearch = 8 * second;
const search = 4 * second;
const shortestPiece = second / 10;
const keepingUp = 10;
const nothingLive: Transcript = { committed: "", tentative: "" };

export type Heard = Queue.Dequeue<Float32Array, PlatformError | Cause.Done>;
export type Report = (live: Transcript) => Effect.Effect<void>;

type Offline = (audio: Float32Array) => ReturnType<Reserved["transcribe"]>;

// "unwritten" means the speech is over and what is waiting still has to be written down.
type Ending = "rotated" | "rewound" | "behind" | "keptUp" | "ended" | "unwritten";

const lengthOf = (parts: ReadonlyArray<Float32Array>) =>
  parts.reduce((length, part) => length + part.length, 0);

const joined = (parts: ReadonlyArray<Float32Array>) => {
  if (parts.length === 1) return parts[0]!;
  const whole = new Float32Array(lengthOf(parts));
  parts.reduce((at, part) => (whole.set(part, at), at + part.length), 0);
  return whole;
};

// The model only listens for the user's words when it runs offline. With `rewrites`, a stream is
// just the live preview: its audio is kept and written down again in pieces that know the words.
const writing = (transcribeOffline: Offline, report: Report, rewrites = false) => {
  let said = "";
  let pending: Array<Float32Array> = [];
  let waiting = 0;
  let previewed: Array<Float32Array> = [];
  let replaying = 0;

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

  const collect = (chunks: ReadonlyArray<Float32Array>) => {
    pending.push(...chunks);
    waiting += lengthOf(chunks);
  };

  const untilEnded = Effect.catchIf(Cause.isDone, () => Effect.succeed(true));

  const hear = (heard: Heard) =>
    Queue.takeAll(heard).pipe(
      Effect.map((chunks) => {
        collect(chunks);
        return false;
      }),
      untilEnded,
    );

  const hearWithoutWaiting = (heard: Heard) =>
    Effect.gen(function* () {
      let next = Queue.takeUnsafe(heard);
      for (; next !== undefined; next = Queue.takeUnsafe(heard)) collect([yield* next]);
      return false;
    }).pipe(untilEnded);

  const feedWaiting = (stream: Streaming) =>
    Effect.gen(function* () {
      const chunks = pending;
      pending = [];
      waiting = 0;
      replaying = 0;
      if (rewrites) previewed.push(...chunks);
      for (const chunk of chunks) yield* report(withSaid(yield* stream.feed(chunk)));
      return lengthOf(chunks);
    });

  const rewind = () => {
    waiting += lengthOf(previewed);
    pending = [...previewed, ...pending];
    previewed = [];
  };

  const finishAt = (stream: Streaming, cut: number) =>
    Effect.gen(function* () {
      const audio = take(cut);
      if (audio.length > 0) yield* stream.feed(audio);
      add(fullText(yield* stream.finish));
      yield* report(withSaid(nothingLive));
    });

  const finishAtPause = (stream: Streaming) => finishAt(stream, quietest(front(search)));

  const finishStream = (stream: Streaming) =>
    Effect.gen(function* () {
      if (rewrites) {
        rewind();
        return "unwritten" as const;
      }
      if (waiting > behind) {
        yield* finishAtPause(stream);
        return "unwritten" as const;
      }
      yield* feedWaiting(stream);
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
        if (rewrites && fed >= longestPiece) {
          rewind();
          return "rewound" as const;
        }
        if (fed >= segment && waiting >= hold) {
          const held = front(behind);
          const cut = pause(held) ?? (waiting >= behind ? quietest(held) : undefined);
          if (cut !== undefined) {
            yield* finishAt(streaming, cut);
            return "rotated" as const;
          }
        }
        if (waiting > behind + replaying) {
          if (rewrites) rewind();
          else yield* finishAtPause(streaming);
          return "behind" as const;
        }
        if (fed < segment && waiting > 0) fed += yield* feedWaiting(streaming);
        if (yield* hear(heard)) return yield* finishStream(streaming);
      }
    }).pipe(Effect.scoped);

  // A rewrite replaces text the stream had right, so it looks further back for a real pause
  // instead of cutting inside a sentence.
  const [reach, within] = rewrites ? [longestPiece, rewriteSearch] : [piece, search];
  const pieceEnd = () => reach - within + quietest(front(reach).subarray(reach - within));

  const transcribePiece = (cut: number) =>
    Effect.gen(function* () {
      const began = yield* Clock.currentTimeMillis;
      const audio = take(cut);
      if (audio.length >= shortestPiece && !isSilent(audio)) add(yield* transcribeOffline(audio));
      return (yield* Clock.currentTimeMillis) - began;
    });

  const nextPiece = () => (waiting <= longestPiece ? waiting : pieceEnd());

  // The next stream hears what is left after the cut again, so that isn't falling behind. When the
  // speech ended meanwhile there is nothing left to preview.
  const rewritePiece = (heard: Heard) =>
    Effect.gen(function* () {
      yield* transcribePiece(pieceEnd());
      replaying = waiting;
      return (yield* hearWithoutWaiting(heard)) ? ("unwritten" as const) : ("rewound" as const);
    });

  const transcribeRest = Effect.gen(function* () {
    for (let cut = nextPiece(); cut > 0; cut = nextPiece()) yield* transcribePiece(cut);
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
        if (ended) return "unwritten" as const;
      }
    });

  return {
    said: () => said,
    stream,
    catchUp,
    rewritePiece,
    transcribeRest,
    start: (audio: Float32Array) => {
      pending = [audio];
      waiting = audio.length;
    },
  };
};

export const transcribe = (
  reserved: Reserved,
  heard: Heard,
  report: Report,
  words: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const offline: Offline = (audio) => reserved.transcribe(audio, words);
    const work = writing(offline, report, words.length > 0);
    let ending: Ending = "keptUp";
    while (true) {
      ending =
        ending === "behind"
          ? yield* work.catchUp(heard)
          : yield* work.stream(heard, reserved.stream);
      if (ending === "behind") yield* Effect.logInfo("the speech model fell behind; catching up");
      if (ending === "rewound") ending = yield* work.rewritePiece(heard);
      if (ending === "unwritten") yield* work.transcribeRest;
      if (ending === "ended" || ending === "unwritten") return work.said();
    }
  });

export const transcribeRecording = (transcribeOffline: Offline, audio: Float32Array) =>
  Effect.gen(function* () {
    const work = writing(transcribeOffline, () => Effect.void);
    work.start(audio);
    yield* work.transcribeRest;
    return work.said();
  });
