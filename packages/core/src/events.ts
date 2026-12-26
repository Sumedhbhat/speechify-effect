import type { DictationError } from "./errors.ts";
import type { Transcript } from "./transcript.ts";

export type Event =
  | { readonly _tag: "Ready" }
  | { readonly _tag: "Heard"; readonly text: Transcript }
  | { readonly _tag: "Finished"; readonly text: string }
  | { readonly _tag: "Cancelled" }
  | { readonly _tag: "Failed"; readonly error: DictationError };
