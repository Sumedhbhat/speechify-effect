import { Context, type Effect } from "effect";
import type { PlatformError } from "@speechify/protocol";

export interface ModelFile {
  readonly file: string;
  readonly url: string;
  readonly sha256: string;
}

export type Progress = (received: number, total: number) => Effect.Effect<void>;

export class Models extends Context.Service<
  Models,
  {
    readonly ensure: (model: ModelFile, progress: Progress) => Effect.Effect<string, PlatformError>;
  }
>()("@speechify/contracts/Models") {}
