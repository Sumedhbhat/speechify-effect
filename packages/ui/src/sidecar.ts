import {
  type Command,
  CommandLine,
  describe,
  type Event,
  type Message,
  MessageLine,
} from "@speechify/core";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Schema } from "effect";
import type { Exit } from "./status.ts";

export const lineEvent = "sidecar://line";
const exitEvent = "sidecar://exit";
const replayDeadlineMillis = 5_000;

export const decodeLine = Schema.decodeUnknownOption(MessageLine);
export const encodeLine = Schema.encodeSync(CommandLine);

const send = (command: Command) => invoke<void>("send", { line: encodeLine(command) });

const exitSoFar = () => invoke<Exit | null>("sidecar_exit").catch(() => null);

export interface Handlers {
  readonly onEvent: (event: Event) => void;
  readonly onExit: (exit: Exit) => void;
  readonly onFailure: (message: string) => void;
}

const catchUp = (id: string, onEvent: (event: Event) => void, onCaughtUp: () => void) => {
  let after: number | undefined;
  const early: Array<Message> = [];
  const receive = (message: Message): void => {
    if (message._tag === "History" || message._tag === "Answer") return;
    if (message._tag === "Snapshot") {
      if (message.id !== id || after !== undefined) return;
      message.events.forEach(onEvent);
      after = message.seq;
      onCaughtUp();
      early.splice(0).forEach(receive);
    } else if (after === undefined) early.push(message);
    else if (message.seq > after) {
      after = message.seq;
      onEvent(message.event);
    }
  };
  return receive;
};

const decoded = (receive: (message: Message) => void) => (line: string) => {
  const message = decodeLine(line);
  if (message._tag === "Some") receive(message.value);
  else console.warn("speechify: ignoring a line that does not decode", line);
};

export const connect = async ({ onEvent, onExit, onFailure }: Handlers): Promise<UnlistenFn> => {
  const id = crypto.randomUUID();
  const stops: Array<UnlistenFn> = [];
  const disconnect = () => stops.splice(0).forEach((stop) => stop());
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const receive = catchUp(id, onEvent, () => clearTimeout(deadline));
  try {
    stops.push(await listen<string>(lineEvent, ({ payload }) => decoded(receive)(payload)));
    stops.push(
      await listen<Exit | null>(exitEvent, ({ payload }) => {
        clearTimeout(deadline);
        onExit(payload ?? {});
      }),
    );
    const earlier = await exitSoFar();
    if (earlier) onExit(earlier);
    else {
      deadline = setTimeout(() => onFailure("Speechify is not answering."), replayDeadlineMillis);
      await send({ _tag: "Replay", id });
    }
  } catch (cause) {
    clearTimeout(deadline);
    disconnect();
    const earlier = await exitSoFar();
    if (earlier) onExit(earlier);
    else onFailure(`The window could not reach Speechify: ${describe(cause)}`);
  }
  return () => {
    clearTimeout(deadline);
    disconnect();
  };
};
