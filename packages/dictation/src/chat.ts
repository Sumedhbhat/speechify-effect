import { Context, Effect, Layer } from "effect";
import { PlatformError } from "@speechify/protocol";

export interface ModelServer {
  readonly url: string;
  readonly model: string;
}

const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

const withoutTrailingSlashes = (text: string) => {
  let end = text.length;
  while (end > 0 && text[end - 1] === "/") end -= 1;
  return text.slice(0, end);
};

export const serverAddress = (server: ModelServer) => withoutTrailingSlashes(server.url.trim());

export const shownAddress = (server: ModelServer) =>
  serverAddress(server).replace(/\/\/[^/@]*@/u, "//");

export const speaksOpenAi = (server: ModelServer) => serverAddress(server).endsWith("/v1");

export const refusalFor = (server: ModelServer): string | undefined => {
  const url = URL.parse(serverAddress(server));
  if (url === null || !["http:", "https:"].includes(url.protocol)) {
    return `the language model address "${shownAddress(server)}" needs http:// or https://`;
  }
  if (url.username !== "" || url.password !== "") {
    return "the language model address can't hold a user name or password";
  }
  return url.protocol === "http:" && !loopbackHosts.has(url.hostname)
    ? "a language model on another machine needs an https:// address, so dictations aren't sent in the clear"
    : undefined;
};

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
>()("@speechify/dictation/Chat") {
  static unavailable = Layer.succeed(Chat, {
    ask: () => Effect.fail(new PlatformError({ message: "no language model is set up" })),
    warm: () => Effect.void,
  });
}
