import { Schema } from "effect";

export const Timing = Schema.Struct({
  recognitionMs: Schema.Number,
  cleanupMs: Schema.Number,
  polishMs: Schema.Number,
  pasteMs: Schema.Number,
  totalMs: Schema.Number,
});
export type Timing = typeof Timing.Type;
