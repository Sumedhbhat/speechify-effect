import {
  type Command,
  CommandLine,
  type Event,
  type Key,
  type Message,
  MessageLine,
  type Permission,
  Recognizer,
} from "@speechify/core";
import { LibraryIn } from "@speechify/os/library";
import { serve } from "../../../apps/sidecar/src/serve.ts";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Queue,
  Schema,
  Scope,
  Sink,
  Stdio,
  Stream,
} from "effect";
import { type Clip, samples } from "./clips.ts";
import { seededData } from "./data.ts";
import {
  type Break,
  makeMachine,
  type MachineOptions,
  type Sound,
  sharedRecognizer,
} from "./machine.ts";

const decodeLine = Schema.decodeUnknownSync(MessageLine);
const encodeLine = Schema.encodeSync(CommandLine);
const apart = 1_000;
const quick = 100;
const deadline = "2 minutes";
const deadlineMillis = 120_000;

export interface AppOptions extends MachineOptions {
  readonly data?: string;
  readonly seed?: string;
}

const recognizer = () => Layer.effect(Recognizer, sharedRecognizer);

const unfinishedIn = (data: string) =>
  import("@speechify/os/unfinished").then(
    ({ UnfinishedIn }) => UnfinishedIn(data),
    () => Layer.empty,
  );

const audioOf = (spoken: Clip | Float32Array) =>
  spoken instanceof Float32Array ? spoken : samples(spoken);

type Listener = (line: string) => void;

const linesInto = (receive: (line: string) => void) => {
  let partial = "";
  return Sink.forEach((chunk: string | Uint8Array) =>
    Effect.sync(() => {
      const text = partial + (typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk));
      const lines = text.split("\n");
      partial = lines.pop() ?? "";
      lines.forEach(receive);
    }),
  );
};

const perform = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.timeout(effect, deadline));

export const startApp = async (options: AppOptions = {}) => {
  const data = options.data ?? seededData(options.seed);
  const scope = await Effect.runPromise(Scope.make());
  const machine = await Effect.runPromise(Scope.provide(makeMachine(options), scope));
  const stdin = await Effect.runPromise(Queue.unbounded<string, Cause.Done>());
  const events = await Effect.runPromise(Queue.unbounded<Event>());
  const messages: Array<Message> = [];
  const listeners = new Set<Listener>();
  const exited = await Effect.runPromise(Deferred.make<void>());

  const receive = (line: string) => {
    const message = decodeLine(line);
    messages.push(message);
    if (message._tag === "Numbered") Queue.offerUnsafe(events, message.event);
    if (message._tag === "Numbered" && message.event._tag === "Heard") machine.heardOnce();
    listeners.forEach((listener) => listener(line));
  };

  const stdio = Stdio.layerTest({
    stdin: Stream.fromQueue(stdin).pipe(Stream.encodeText),
    stdout: () => linesInto(receive),
  });
  const program = serve(machine.layer, recognizer).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(stdio, LibraryIn(data), machine.permissions, await unfinishedIn(data)),
    ),
    Effect.ensuring(Deferred.succeed(exited, undefined)),
  );
  const fiber = Effect.runFork(Effect.orDie(program));
  const exitedEarly = Effect.runPromise(Deferred.await(exited));

  const nextEvent = Queue.take(events).pipe(
    Effect.flatMap((event) =>
      event._tag === "Failed" ? Effect.die(new Error(event.message)) : Effect.succeed(event),
    ),
  );

  const waitFor = <Tag extends Event["_tag"]>(tag: Tag) =>
    perform(
      nextEvent.pipe(
        Effect.repeat({ until: (event) => event._tag === tag }),
        Effect.map((event) => event as Extract<Event, { _tag: Tag }>),
      ),
    );

  const ending = () =>
    perform(
      nextEvent.pipe(
        Effect.repeat({
          until: (event) => event._tag === "Finished" || event._tag === "Cancelled",
        }),
        Effect.map((event) => event._tag),
      ),
    );

  const failure = () =>
    perform(
      Queue.take(events).pipe(
        Effect.repeat({ until: (event) => event._tag === "Failed" }),
        Effect.map((event) => (event._tag === "Failed" ? event.message : "")),
      ),
    );

  const sendLine = (line: string) =>
    Effect.runPromise(Queue.offer(stdin, `${line}\n`).pipe(Effect.asVoid));
  const send = (command: Command) => sendLine(encodeLine(command));

  const answerTo = (id: string) => {
    const find = () => messages.find((message) => "id" in message && message.id === id);
    const stops: Array<() => void> = [];
    const answered = new Promise<Message>((resolve) => {
      const listener: Listener = () => {
        const found = find();
        if (found !== undefined) resolve(found);
      };
      listeners.add(listener);
      stops.push(() => listeners.delete(listener));
      listener("");
    });
    const gaveUp = new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer to ${id}`)), deadlineMillis);
      stops.push(() => clearTimeout(timer));
      void exitedEarly.then(() => reject(new Error(`the sidecar exited before answering ${id}`)));
    });
    return Promise.race([answered, gaveUp]).finally(() => stops.forEach((stop) => stop()));
  };

  const key = (phase: "down" | "up", which: Key, after: number) =>
    perform(machine.key(phase, which, after));

  const tapKey = async (which: Key = "RightShift", after = apart) => {
    await key("down", which, after);
    await key("up", which, quick);
  };

  const hold = async (spoken: Clip | Float32Array, which: Key = "RightShift", heldFor = apart) => {
    const played = await perform(machine.play(audioOf(spoken)));
    await key("down", which, apart);
    await perform(Deferred.await(played));
    const heard = await perform(Queue.clear(events));
    await key("up", which, heldFor);
    return heard;
  };

  const press = async (
    spoken: Clip | Float32Array,
    which: Key = "RightShift",
    sound: Sound = {},
  ) => {
    const played = await perform(machine.play(audioOf(spoken), sound));
    await key("down", which, apart);
    return {
      played: Effect.runPromise(Deferred.await(played)),
      release: () => key("up", which, apart),
    };
  };

  let closing: Promise<void> | undefined;
  const shutDown = async () => {
    await Effect.runPromise(Queue.end(stdin));
    const ended = await perform(Fiber.await(fiber));
    await Effect.runPromise(Scope.close(scope, Exit.void));
    if (Exit.isFailure(ended) && !Cause.hasInterruptsOnly(ended.cause))
      throw new Error(`the sidecar failed: ${Cause.pretty(ended.cause)}`);
  };
  const close = () => (closing ??= shutDown());

  return {
    data,
    messages,
    send,
    sendLine,
    ask: async (command: Command) => {
      const answered = answerTo(command.id);
      await send(command);
      return answered;
    },
    onLine: (listener: Listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    exited: exitedEarly,
    waitFor,
    ending,
    failure,
    eventsSoFar: () => perform(Queue.clear(events)),
    hold,
    tap: async (which: Key = "RightShift") => {
      await perform(machine.play(new Float32Array()));
      await tapKey(which);
    },
    tapKey,
    doubleTap: async (clip: Clip, which: Key) => {
      await perform(machine.play(new Float32Array()));
      await tapKey(which);
      const played = await perform(machine.play(samples(clip)));
      await tapKey(which, quick);
      await perform(Deferred.await(played));
    },
    tapThenHold: async (clip: Clip, which: Key) => {
      await perform(machine.play(new Float32Array()));
      await tapKey(which);
      const played = await perform(machine.play(samples(clip)));
      await key("down", which, quick);
      await perform(Deferred.await(played));
      await key("up", which, apart);
    },
    press,
    pressAndHold: async (
      spoken: Clip | Float32Array,
      which: Key = "RightShift",
      sound: Sound = {},
    ) => {
      const { played, release } = await press(spoken, which, sound);
      await played;
      return release;
    },
    failMicrophone: (message: string, permission?: Permission) =>
      perform(machine.failMicrophone(message, permission)),
    failPastes: (message: string | undefined) => perform(machine.failPastes(message)),
    holdPastes: () => perform(machine.holdPastes),
    nextPaste: () => perform(machine.nextPaste),
    pastesSoFar: () => perform(machine.pastesSoFar),
    closedWithKeyDown: () => perform(machine.closedWithKeyDown),
    finishDownload: () => perform(machine.finishDownload),
    allow: (permission: Permission) => perform(machine.setAllowed(permission, true)),
    revoke: (permission: Permission) => perform(machine.setAllowed(permission, false)),
    breakKeys: (how: Break | undefined) => perform(machine.breakKeys(how)),
    breakChecks: (message: string) => perform(machine.breakChecks(message)),
    repairChecks: () => perform(machine.repairChecks),
    asked: () => perform(machine.asked),
    close,
  };
};

export type App = Awaited<ReturnType<typeof startApp>>;
