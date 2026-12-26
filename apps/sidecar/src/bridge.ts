import {
  type Command,
  type Event,
  historyShown,
  Library,
  type Message,
  MessageLine,
  nothingRemembered,
  remember,
  type SettingsChanges,
  snapshot,
} from "@speechify/core";
import { Effect, Queue, Ref, Schema, Semaphore, Stdio, Stream } from "effect";

const encodeLine = Schema.encodeSync(MessageLine);
const outgoingCapacity = 1024;

export const makeBridge = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const library = yield* Library;
  const outgoing = yield* Queue.bounded<string>(outgoingCapacity);
  yield* Stream.fromQueue(outgoing).pipe(Stream.run(stdio.stdout()), Effect.forkScoped);

  const remembered = yield* Ref.make(nothingRemembered);
  const inOrder = yield* Semaphore.make(1);
  const send = (message: Message) => Queue.offer(outgoing, `${encodeLine(message)}\n`);

  const report = (event: Event) =>
    Effect.gen(function* () {
      const { seq } = yield* Ref.updateAndGet(remembered, (state) => remember(state, event));
      yield* send({ _tag: "Numbered", seq, event });
    }).pipe(inOrder.withPermits(1));

  const answer = (id: string) => (error?: { readonly message: string }) =>
    send(error ? { _tag: "Answer", id, error: error.message } : { _tag: "Answer", id });

  const changeSettings = (id: string, changes: SettingsChanges) =>
    Effect.gen(function* () {
      const settings = { ...(yield* library.settings), ...changes };
      yield* library.setSettings(settings);
      yield* report({ _tag: "SettingsChanged", settings });
      yield* answer(id)();
    }).pipe(Effect.catch(answer(id)));

  const handle = (command: Command) => {
    switch (command._tag) {
      case "Replay":
        return Ref.get(remembered).pipe(
          Effect.flatMap((state) => send(snapshot(command.id, state))),
          inOrder.withPermits(1),
        );
      case "History":
        return library.history(historyShown).pipe(
          Effect.flatMap((entries) => send({ _tag: "History", id: command.id, entries })),
          Effect.catch(answer(command.id)),
        );
      case "ChangeSettings":
        return changeSettings(command.id, command.changes);
    }
  };

  const announceSettings = Effect.flatMap(library.settings, (settings) =>
    report({ _tag: "SettingsChanged", settings }),
  );

  return { report, handle, announceSettings };
});
