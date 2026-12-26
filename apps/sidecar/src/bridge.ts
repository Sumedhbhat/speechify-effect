import {
  type Command,
  type Event,
  type Message,
  MessageLine,
  nothingRemembered,
  remember,
  snapshot,
} from "@speechify/core";
import { Effect, Queue, Ref, Schema, Semaphore, Stdio, Stream } from "effect";

const encodeLine = Schema.encodeSync(MessageLine);
const outgoingCapacity = 1024;

export const makeBridge = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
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

  const handle = (command: Command) => {
    switch (command._tag) {
      case "Replay":
        return Ref.get(remembered).pipe(
          Effect.flatMap((state) => send(snapshot(command.id, state))),
          inOrder.withPermits(1),
        );
    }
  };

  return { report, handle };
});
