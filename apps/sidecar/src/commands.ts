import { CommandLine } from "@speechify/protocol";
import { Effect, Schema, Stdio, Stream } from "effect";

const decodeLine = Schema.decodeUnknownEffect(CommandLine);

const ignoreBadLine = (error: Schema.SchemaError) =>
  Effect.logWarning("ignoring a command that does not decode", error.message).pipe(Effect.as([]));

const stdin = Stream.unwrap(
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    return stdio.stdin;
  }),
);

export const commands = stdin.pipe(
  Stream.decodeText(),
  Stream.splitLines,
  Stream.mapEffect((line) =>
    decodeLine(line).pipe(
      Effect.map((command) => [command]),
      Effect.catch(ignoreBadLine),
    ),
  ),
  Stream.flattenIterable,
);
