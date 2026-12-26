import { Context, Effect, Layer } from "effect";
import { removeFillers } from "./rules/fillers.ts";
import { collapseRepeats } from "./rules/repeats.ts";
import { tidy } from "./rules/tidy.ts";
import { spellingsOf, type Term } from "./terms.ts";
import type { Kept } from "./tokens.ts";
import { respell } from "./vocabulary.ts";

export interface TextChoices {
  readonly cleanup: boolean;
  readonly terms: ReadonlyArray<Term>;
}

export type TextStage = (text: string, choices: TextChoices) => Effect.Effect<string>;

export const rule =
  (apply: (text: string, kept: Kept) => string): TextStage =>
  (text, { terms }) =>
    Effect.sync(() => apply(text, spellingsOf(terms)));

export const ruleStages: ReadonlyArray<TextStage> = [
  rule(removeFillers),
  rule(collapseRepeats),
  rule(tidy),
];

const respelling: TextStage = (text, { terms }) => Effect.sync(() => respell(terms)(text));

const stagesFor = (rules: ReadonlyArray<TextStage>, { cleanup, terms }: TextChoices) => [
  ...(terms.length > 0 ? [respelling] : []),
  ...(cleanup ? rules : []),
];

export class TextPipeline extends Context.Service<
  TextPipeline,
  {
    readonly clean: (text: string, choices: TextChoices) => Effect.Effect<string>;
  }
>()("@speechify/core/TextPipeline") {
  static from = (rules: ReadonlyArray<TextStage>) =>
    Layer.succeed(TextPipeline, {
      clean: (text, choices) =>
        Effect.reduce(
          stagesFor(rules, choices),
          () => text,
          (current, stage) => stage(current, choices),
        ),
    });

  static rules = TextPipeline.from(ruleStages);
}
