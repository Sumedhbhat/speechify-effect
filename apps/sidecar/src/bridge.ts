import { UserData } from "@speechify/user-data";
import {
  type Command,
  type Event,
  historyShown,
  type Message,
  MessageLine,
  nothingRemembered,
  remember,
  snapshot,
} from "@speechify/protocol";
import { Permissions } from "@speechify/shortcuts";
import { Effect, Queue, Ref, Schema, Semaphore, Stdio, Stream } from "effect";

const encodeLine = Schema.encodeSync(MessageLine);
const outgoingCapacity = 1024;

export const makeBridge = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const data = yield* UserData;
  const permissions = yield* Permissions;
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

  const changed = <A>(
    id: string,
    save: Effect.Effect<A, { readonly message: string }>,
    event: (value: A) => Event,
  ) =>
    save.pipe(
      Effect.flatMap((value) => report(event(value))),
      Effect.andThen(answer(id)()),
      Effect.catch(answer(id)),
    );

  const handle = (command: Command) => {
    switch (command._tag) {
      case "Replay":
        return Ref.get(remembered).pipe(
          Effect.flatMap((state) => send(snapshot(command.id, state))),
          inOrder.withPermits(1),
        );
      case "History":
        return data.history(historyShown).pipe(
          Effect.flatMap((entries) => send({ _tag: "History", id: command.id, entries })),
          Effect.catch(answer(command.id)),
        );
      case "ChangeSettings":
        return changed(command.id, data.changeSettings(command.changes), (settings) => ({
          _tag: "SettingsChanged",
          settings,
        }));
      case "AddTerm":
        return changed(command.id, data.addTerm(command.term), (terms) => ({
          _tag: "VocabularyChanged",
          terms,
        }));
      case "RemoveTerm":
        return changed(command.id, data.removeTerm(command.written), (terms) => ({
          _tag: "VocabularyChanged",
          terms,
        }));
      case "AskPermission":
        return permissions
          .ask(command.permission)
          .pipe(Effect.andThen(answer(command.id)()), Effect.catch(answer(command.id)));
    }
  };

  const announceData = Effect.gen(function* () {
    yield* report({ _tag: "SettingsChanged", settings: yield* data.settings });
    yield* report({ _tag: "VocabularyChanged", terms: yield* data.vocabulary });
  });

  return { report, handle, announceData };
});
