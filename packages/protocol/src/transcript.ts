import { Schema } from "effect";

export const Transcript = Schema.Struct({ committed: Schema.String, tentative: Schema.String });
export type Transcript = typeof Transcript.Type;
