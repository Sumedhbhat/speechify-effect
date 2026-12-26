import { Schema } from "effect";

export class PlatformError extends Schema.TaggedError<PlatformError>()("PlatformError", {
  message: Schema.String,
}) {}

export class RecognizerError extends Schema.TaggedError<RecognizerError>()("RecognizerError", {
  message: Schema.String,
}) {}

export class TextProblem extends Schema.TaggedError<TextProblem>()("TextProblem", {
  message: Schema.String,
}) {}

export type DictationError = PlatformError | RecognizerError;

export const describe = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);
