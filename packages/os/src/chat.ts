import {
  Chat,
  type ModelServer,
  refusalFor,
  serverAddress,
  shownAddress,
  speaksOpenAi,
} from "@speechify/dictation/chat";
import { describe, PlatformError } from "@speechify/protocol";
import { Effect, Layer, Ref } from "effect";

const timeoutMillis = 15_000;

const explain = (where: string, cause: unknown) =>
  cause instanceof DOMException && cause.name === "TimeoutError"
    ? `the language model at ${where} took longer than ${timeoutMillis / 1000} seconds`
    : `couldn't reach the language model at ${where}: ${describe(cause)}`;

const request = async (where: string, path: string, body: unknown, interrupted: AbortSignal) => {
  const signal = AbortSignal.any([interrupted, AbortSignal.timeout(timeoutMillis)]);
  const response = await fetch(`${where}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`answered ${response.status}`);
  return text;
};

const post = (server: ModelServer, path: string, body: unknown) => {
  const refused = refusalFor(server);
  if (refused !== undefined) return Effect.fail(new PlatformError({ message: refused }));
  const where = serverAddress(server);
  return Effect.tryPromise({
    try: (interrupted) => request(where, path, body, interrupted),
    catch: (cause) =>
      new PlatformError({
        message:
          cause instanceof Error && cause.message.startsWith("answered")
            ? `the language model at ${shownAddress(server)} ${cause.message}`
            : explain(shownAddress(server), cause),
      }),
  }).pipe(
    Effect.flatMap((text) =>
      Effect.try({
        try: () => JSON.parse(text) as unknown,
        catch: () =>
          new PlatformError({
            message: `the language model at ${shownAddress(server)} didn't answer in JSON`,
          }),
      }),
    ),
  );
};

interface Reply {
  readonly choices?: ReadonlyArray<{
    readonly message?: { readonly content?: unknown };
    readonly finish_reason?: unknown;
  }>;
  readonly message?: { readonly content?: unknown };
  readonly done_reason?: unknown;
}

const contentOf = (answer: unknown, openAi: boolean) => {
  const reply = (typeof answer === "object" && answer !== null ? answer : {}) as Reply;
  const first = Array.isArray(reply.choices) ? reply.choices[0] : undefined;
  const finish = openAi ? first?.finish_reason : reply.done_reason;
  if (finish === "length") {
    return Effect.fail(new PlatformError({ message: "the language model's answer was cut short" }));
  }
  const content = openAi ? first?.message?.content : reply.message?.content;
  return typeof content === "string"
    ? Effect.succeed(content)
    : Effect.fail(new PlatformError({ message: "the language model's answer had no text" }));
};

const key = (server: ModelServer) => `${serverAddress(server)} ${server.model}`;

export const ChatLive = Layer.effect(
  Chat,
  Effect.gen(function* () {
    const warming = yield* Ref.make<ReadonlySet<string>>(new Set());
    const startWarming = (server: ModelServer) =>
      Ref.modify(warming, (now): [boolean, ReadonlySet<string>] =>
        now.has(key(server)) ? [false, now] : [true, new Set([...now, key(server)])],
      );
    const doneWarming = (server: ModelServer) =>
      Ref.update(warming, (now) => new Set([...now].filter((each) => each !== key(server))));
    return {
      ask: (server: ModelServer, system: string, user: string) => {
        const messages = [
          { role: "system", content: system },
          { role: "user", content: user },
        ];
        const openAi = speaksOpenAi(server);
        const asked = openAi
          ? post(server, "/chat/completions", {
              model: server.model,
              messages,
              temperature: 0,
              stream: false,
            })
          : post(server, "/api/chat", {
              model: server.model,
              messages,
              stream: false,
              options: { temperature: 0 },
            });
        return asked.pipe(Effect.flatMap((answer) => contentOf(answer, openAi)));
      },
      warm: (server: ModelServer) =>
        speaksOpenAi(server)
          ? Effect.void
          : Effect.flatMap(startWarming(server), (started) =>
              started
                ? post(server, "/api/generate", { model: server.model }).pipe(
                    Effect.asVoid,
                    Effect.ensuring(doneWarming(server)),
                  )
                : Effect.void,
            ),
    };
  }),
);
