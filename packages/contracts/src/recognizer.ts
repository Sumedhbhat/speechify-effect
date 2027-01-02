import { Context, type Effect, Schema, type Scope } from "effect";
import type { Transcript } from "@speechify/protocol";

export class RecognizerError extends Schema.TaggedError<RecognizerError>()("RecognizerError", {
  message: Schema.String,
}) {}

export const sampleRate = 16_000;

export interface Streaming {
  readonly feed: (audio: Float32Array) => Effect.Effect<Transcript, RecognizerError>;
  readonly finish: Effect.Effect<Transcript, RecognizerError>;
}

export interface Reserved {
  readonly stream: Effect.Effect<Streaming, RecognizerError, Scope.Scope>;
  readonly transcribe: (
    audio: Float32Array,
    words: ReadonlyArray<string>,
  ) => Effect.Effect<string, RecognizerError>;
}

export class Recognizer extends Context.Service<
  Recognizer,
  {
    readonly reserve: Effect.Effect<Reserved, never, Scope.Scope>;
  }
>()("@speechify/contracts/Recognizer") {}
