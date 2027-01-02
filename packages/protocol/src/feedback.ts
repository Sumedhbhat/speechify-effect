import { Context, type Effect } from "effect";
import type { Event } from "./events.ts";

export class Feedback extends Context.Service<
  Feedback,
  {
    readonly report: (event: Event) => Effect.Effect<void>;
  }
>()("@speechify/protocol/Feedback") {}
