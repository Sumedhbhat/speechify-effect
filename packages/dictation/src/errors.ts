import { Schema } from "effect";

export class RecognizerError extends Schema.TaggedError<RecognizerError>()("RecognizerError", {
  message: Schema.String,
}) {}

export class TextProblem extends Schema.TaggedError<TextProblem>()("TextProblem", {
  message: Schema.String,
}) {}
