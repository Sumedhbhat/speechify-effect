import { Context, Effect, Layer } from "effect";
import { PlatformError } from "@speechify/protocol";

export interface ModelServer {
  readonly url: string;
  readonly model: string;
}

export class Chat extends Context.Service<
  Chat,
  {
    readonly ask: (
      server: ModelServer,
      system: string,
      user: string,
    ) => Effect.Effect<string, PlatformError>;
    readonly warm: (server: ModelServer) => Effect.Effect<void, PlatformError>;
  }
>()("@speechify/contracts/Chat") {
  static unavailable = Layer.succeed(Chat, {
    ask: () => Effect.fail(new PlatformError({ message: "no language model is set up" })),
    warm: () => Effect.void,
  });
}
