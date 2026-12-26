import { Context, Effect, Layer } from "effect";
import { removeFillers } from "./fillers.ts";
import { collapseRepeats } from "./repeats.ts";
import { tidy } from "./tidy.ts";

export type TextStage = (text: string) => Effect.Effect<string>;

export const rule =
  (apply: (text: string) => string): TextStage =>
  (text) =>
    Effect.sync(() => apply(text));

export const ruleStages: ReadonlyArray<TextStage> = [
  rule(removeFillers),
  rule(collapseRepeats),
  rule(tidy),
];

export class TextPipeline extends Context.Service<
  TextPipeline,
  {
    readonly clean: (text: string) => Effect.Effect<string>;
  }
>()("@speechify/core/TextPipeline") {
  static from = (stages: ReadonlyArray<TextStage>) =>
    Layer.succeed(TextPipeline, {
      clean: (text) =>
        Effect.reduce(
          stages,
          () => text,
          (current, stage) => stage(current),
        ),
    });

  static rules = TextPipeline.from(ruleStages);
}
