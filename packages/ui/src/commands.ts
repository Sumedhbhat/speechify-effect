import type {
  Command,
  Entry,
  Message,
  Permission,
  SettingsChanges,
  Term,
} from "@speechify/protocol";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { decodeLine, encodeLine, lineEvent } from "./sidecar.ts";

const answerDeadlineMillis = 5_000;

const noop = () => undefined;

type Reply<A> = (
  message: Message,
) => { readonly value: A } | { readonly error: string } | undefined;

const ask = <A>(command: (id: string) => Command, reply: Reply<A>, what: string) =>
  new Promise<A>((resolve, reject) => {
    const id = crypto.randomUUID();
    let stop: () => void = noop;
    const finish = (settle: () => void) => {
      clearTimeout(deadline);
      stop();
      settle();
    };
    const deadline = setTimeout(
      () => finish(() => reject(new Error(`Speechify did not answer: ${what}.`))),
      answerDeadlineMillis,
    );
    const receive = (line: string) => {
      const message = decodeLine(line);
      if (message._tag !== "Some" || !("id" in message.value) || message.value.id !== id) return;
      const answer = reply(message.value);
      if (answer === undefined) return;
      finish(() => ("error" in answer ? reject(new Error(answer.error)) : resolve(answer.value)));
    };
    listen<string>(lineEvent, ({ payload }) => receive(payload))
      .then((unlisten) => {
        stop = unlisten;
        return invoke("send", { line: encodeLine(command(id)) });
      })
      .catch((cause: unknown) => finish(() => reject(cause)));
  });

const failure = (message: Message) =>
  message._tag === "Answer" && message.error !== undefined ? { error: message.error } : undefined;

export const loadHistory = () =>
  ask<ReadonlyArray<Entry>>(
    (id) => ({ _tag: "History", id }),
    (message) => (message._tag === "History" ? { value: message.entries } : failure(message)),
    "the history",
  );

const answered = (message: Message) =>
  message._tag === "Answer" ? (failure(message) ?? { value: undefined }) : undefined;

export const changeSettings = (changes: SettingsChanges) =>
  ask<void>((id) => ({ _tag: "ChangeSettings", id, changes }), answered, "saving settings");

export const addTerm = (term: Term) =>
  ask<void>((id) => ({ _tag: "AddTerm", id, term }), answered, "saving the word");

export const removeTerm = (written: string) =>
  ask<void>((id) => ({ _tag: "RemoveTerm", id, written }), answered, "removing the word");

export const askPermission = (permission: Permission) =>
  ask<void>((id) => ({ _tag: "AskPermission", id, permission }), answered, "asking macOS");
