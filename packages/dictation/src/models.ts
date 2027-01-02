import { Context, type Effect } from "effect";
import type { PlatformError } from "@speechify/protocol";

export interface ModelFile {
  readonly file: string;
  readonly url: string;
  readonly sha256: string;
}

export const referenceModel: ModelFile = {
  file: "parakeet-unified-en-0.6b-Q8_0.gguf",
  url: "https://huggingface.co/handy-computer/parakeet-unified-en-0.6b-gguf/resolve/843b1b175ace04f5a89d379c79e2518c0d065b25/parakeet-unified-en-0.6b-Q8_0.gguf",
  sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
};

export type Progress = (received: number, total: number) => Effect.Effect<void>;

export class Models extends Context.Service<
  Models,
  {
    readonly ensure: (model: ModelFile, progress: Progress) => Effect.Effect<string, PlatformError>;
  }
>()("@speechify/dictation/Models") {}
