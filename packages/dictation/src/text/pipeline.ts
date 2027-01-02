import { Context, Effect, Layer } from "effect";
import { Chat, type ModelServer } from "@speechify/contracts";
import { TextProblem } from "../errors.ts";
import { polishStage, spans, stageAttribute } from "../tracing.ts";
import { systemPrompt } from "./polish/prompt.ts";
import { vet } from "./polish/vetting.ts";
import { removeFillers } from "./rules/fillers.ts";
import { collapseRepeats } from "./rules/repeats.ts";
import { tidy } from "./rules/tidy.ts";
import { spellingsOf } from "./terms.ts";
import type { Term } from "@speechify/protocol";
import { type Kept, splitToken } from "@speechify/words";
import { respell } from "./vocabulary.ts";

export interface TextChoices {
  readonly cleanup: boolean;
  readonly terms: ReadonlyArray<Term>;
  readonly polish?: ModelServer;
}

export interface Cleaned {
  readonly text: string;
  readonly problems: ReadonlyArray<string>;
}

export type TextStage = (text: string, choices: TextChoices) => Effect.Effect<string, TextProblem>;

export const rule =
  (apply: (text: string, kept: Kept) => string): TextStage =>
  (text, { terms }) =>
    Effect.sync(() => apply(text, spellingsOf(terms)));

export interface NamedStage {
  readonly name: string;
  readonly run: TextStage;
}

export const ruleStages: ReadonlyArray<NamedStage> = [
  { name: "fillers", run: rule(removeFillers) },
  { name: "repeats", run: rule(collapseRepeats) },
  { name: "tidy", run: rule(tidy) },
];

const respelling: NamedStage = {
  name: "vocabulary",
  run: (text, { terms }) => Effect.sync(() => respell(terms)(text)),
};

const coresMatching = (text: string, core: string) =>
  text
    .split(/\s+/u)
    .map((word) => splitToken(word).core)
    .filter((each) => each !== "" && each.toLowerCase() === core);

const restoreSpellings = (said: string, answer: string, spellings: ReadonlyArray<string>) =>
  spellings
    .filter((spelling) => !/\s/u.test(spelling))
    .reduce((text, spelling) => {
      const core = splitToken(spelling).core.toLowerCase();
      const spoken = coresMatching(said, core);
      if (spoken.length === 0 || coresMatching(text, core).length !== spoken.length) return text;
      let next = 0;
      return text
        .split(/(\s+)/u)
        .map((piece) => {
          const word = splitToken(piece).core;
          return word !== "" && word.toLowerCase() === core
            ? piece.replace(word, spoken[next++] ?? word)
            : piece;
        })
        .join("");
    }, answer);

const polishing =
  (chat: Chat["Service"]): TextStage =>
  (text, { polish, terms }) => {
    if (polish === undefined || text.trim() === "") return Effect.succeed(text);
    const spellings = terms.map((term) => term.written);
    return chat.ask(polish, systemPrompt(spellings), `<transcript>\n${text}\n</transcript>`).pipe(
      Effect.mapError((error) => new TextProblem({ message: error.message })),
      Effect.flatMap((answer) => {
        const vetted = vet(text, answer, spellings);
        return "reason" in vetted
          ? Effect.fail(
              new TextProblem({ message: `the language model's answer ${vetted.reason}` }),
            )
          : Effect.succeed(restoreSpellings(text, vetted.text, spellings));
      }),
    );
  };

const stagesFor = (
  rules: ReadonlyArray<NamedStage>,
  polish: NamedStage,
  { cleanup, terms, polish: server }: TextChoices,
) => [
  ...(terms.length > 0 ? [respelling] : []),
  ...(cleanup ? rules : []),
  ...(server === undefined ? [] : [polish]),
];

const applyStage = (choices: TextChoices) => (cleaned: Cleaned, stage: NamedStage) =>
  stage.run(cleaned.text, choices).pipe(
    Effect.withSpan(spans.stage, { attributes: { [stageAttribute]: stage.name } }),
    Effect.map((text): Cleaned => ({ ...cleaned, text })),
    Effect.catch((problem) =>
      Effect.succeed({ ...cleaned, problems: [...cleaned.problems, problem.message] }),
    ),
  );

export class TextPipeline extends Context.Service<
  TextPipeline,
  {
    readonly clean: (text: string, choices: TextChoices) => Effect.Effect<Cleaned>;
  }
>()("@speechify/dictation/TextPipeline") {
  static from = (rules: ReadonlyArray<NamedStage>) =>
    Layer.effect(
      TextPipeline,
      Effect.gen(function* () {
        const polish: NamedStage = { name: polishStage, run: polishing(yield* Chat) };
        return {
          clean: (text: string, choices: TextChoices) =>
            Effect.reduce(
              stagesFor(rules, polish, choices),
              (): Cleaned => ({ text, problems: [] }),
              applyStage(choices),
            ),
        };
      }),
    );

  static layer = TextPipeline.from(ruleStages);
}
