import {
  addTerm,
  changeSettings,
  changeVocabulary,
  type Command,
  type Event,
  historyShown,
  Library,
  type Message,
  MessageLine,
  nothingRemembered,
  Permissions,
  remember,
  removeTerm,
  type SettingsChanges,
  snapshot,
  type Term,
} from "@speechify/core";
import { Effect, Queue, Ref, Schema, Semaphore, Stdio, Stream } from "effect";

const encodeLine = Schema.encodeSync(MessageLine);
const outgoingCapacity = 1024;

export const makeBridge = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const library = yield* Library;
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

  const withLibrary = Effect.provideService(Library, library);

  const editSettings = (id: string, changes: SettingsChanges) =>
    Effect.gen(function* () {
      const settings = yield* changeSettings(changes);
      yield* report({ _tag: "SettingsChanged", settings });
      yield* answer(id)();
    }).pipe(withLibrary, Effect.catch(answer(id)));

  const editVocabulary = (
    id: string,
    change: (terms: ReadonlyArray<Term>) => ReadonlyArray<Term>,
  ) =>
    Effect.gen(function* () {
      const terms = yield* changeVocabulary(change);
      yield* report({ _tag: "VocabularyChanged", terms });
      yield* answer(id)();
    }).pipe(withLibrary, Effect.catch(answer(id)));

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
        return editSettings(command.id, command.changes);
      case "AddTerm":
        return editVocabulary(command.id, (terms) => addTerm(terms, command.term));
      case "RemoveTerm":
        return editVocabulary(command.id, (terms) => removeTerm(terms, command.written));
      case "AskPermission":
        return permissions
          .ask(command.permission)
          .pipe(Effect.andThen(answer(command.id)()), Effect.catch(answer(command.id)));
    }
  };

  const announceLibrary = Effect.gen(function* () {
    yield* report({ _tag: "SettingsChanged", settings: yield* library.settings });
    yield* report({ _tag: "VocabularyChanged", terms: yield* library.vocabulary });
  });

  return { report, handle, announceLibrary };
});
