import { Context, type Stream } from "effect";
import type { RecognizerError } from "./errors.ts";
import type { Transcript } from "./transcript.ts";

export const sampleRate = 16_000;

export class Recognizer extends Context.Service<
  Recognizer,
  {
    readonly model: string;
    readonly transcribe: <E>(
      audio: Stream.Stream<Float32Array, E>,
    ) => Stream.Stream<Transcript, E | RecognizerError>;
  }
>()("@speechify/core/Recognizer") {}
