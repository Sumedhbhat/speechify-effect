import { Exit, Option, Schema, Tracer } from "effect";

export const Timing = Schema.Struct({
  recognitionMs: Schema.Number,
  cleanupMs: Schema.Number,
  polishMs: Schema.Number,
  pasteMs: Schema.Number,
  totalMs: Schema.Number,
});
export type Timing = typeof Timing.Type;

export const spans = {
  dictation: "speechify.dictation",
  released: "speechify.released",
  finish: "speechify.finish",
  stage: "speechify.stage",
  paste: "speechify.paste",
} as const;

export const stageAttribute = "speechify.stage";
export const dictationAttribute = "speechify.dictation";
export const polishStage = "polish";

interface Collected {
  readonly timing: { -readonly [Part in keyof Timing]: number };
  delivered: boolean;
}

const millisBetween = (start: bigint, end: bigint) => Number(end - start) / 1_000_000;

const parentOf = (span: Tracer.AnySpan): Tracer.AnySpan | undefined =>
  span._tag === "Span" ? Option.getOrUndefined(span.parent) : undefined;

const dictationOf = (span: Tracer.AnySpan): string | undefined => {
  for (let current = parentOf(span); current !== undefined; current = parentOf(current)) {
    if (current._tag === "Span" && current.name === spans.dictation) return current.spanId;
  }
  return undefined;
};

const addTo = (
  collected: Collected,
  span: Tracer.NativeSpan,
  millis: number,
  exit: Exit.Exit<unknown, unknown>,
) => {
  const { timing } = collected;
  switch (span.name) {
    case spans.released:
      timing.totalMs = millis;
      return;
    case spans.finish:
      timing.recognitionMs += millis;
      return;
    case spans.stage:
      if (span.attributes.get(stageAttribute) === polishStage) timing.polishMs += millis;
      else timing.cleanupMs += millis;
      return;
    case spans.paste:
      timing.pasteMs += millis;
      collected.delivered ||= Exit.isSuccess(exit);
  }
};

export const timingTracer = (
  report: (timing: Timing, dictation: number) => void,
): Tracer.Tracer => {
  const collecting = new Map<string, Collected>();
  const closed = (span: Tracer.NativeSpan, endTime: bigint, exit: Exit.Exit<unknown, unknown>) => {
    if (span.name === spans.dictation) {
      const collected = collecting.get(span.spanId);
      collecting.delete(span.spanId);
      const dictation = span.attributes.get(dictationAttribute);
      if (collected?.delivered && typeof dictation === "number")
        report(collected.timing, dictation);
      return;
    }
    const collected = collecting.get(dictationOf(span) ?? "");
    if (collected) addTo(collected, span, millisBetween(span.startTime, endTime), exit);
  };
  return Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      const end = span.end.bind(span);
      span.end = (endTime, exit) => {
        if (span.status._tag === "Ended") return;
        end(endTime, exit);
        closed(span, endTime, exit);
      };
      if (options.name === spans.dictation) {
        const timing = { recognitionMs: 0, cleanupMs: 0, polishMs: 0, pasteMs: 0, totalMs: 0 };
        collecting.set(span.spanId, { timing, delivered: false });
      }
      return span;
    },
  });
};
