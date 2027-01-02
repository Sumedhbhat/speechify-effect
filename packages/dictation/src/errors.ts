import { Schema } from "effect";

export class TextProblem extends Schema.TaggedError<TextProblem>()("TextProblem", {
  message: Schema.String,
}) {}
