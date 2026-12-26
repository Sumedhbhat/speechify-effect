import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

export interface Request {
  readonly path: string;
  readonly body: {
    readonly model?: string;
    readonly messages?: ReadonlyArray<{ readonly role: string; readonly content: string }>;
  };
}

const readBody = async (request: IncomingMessage) => {
  const chunks: Array<Buffer> = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
};

type Reply = (path: string, said: string) => unknown;

const answering =
  (answer: (said: string) => string | Promise<string>): Reply =>
  async (path, said) =>
    path.endsWith("/completions")
      ? { choices: [{ message: { content: await answer(said) } }] }
      : path.endsWith("/api/chat")
        ? { message: { content: await answer(said) } }
        : {};

export const fakeChat = (answer: (said: string) => string | Promise<string>) =>
  serving(answering(answer));

export const fakeReplying = (body: unknown) => serving(() => body);

const serving = async (reply: Reply) => {
  const requests: Array<Request> = [];
  const server = createServer(async (request, response) => {
    const body = JSON.parse((await readBody(request)) || "{}") as Request["body"];
    const path = request.url ?? "";
    requests.push({ path, body });
    const said = (body.messages?.[1]?.content ?? "")
      .replace("<transcript>\n", "")
      .replace("\n</transcript>", "");
    const answer = await reply(path, said);
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    chats: () => requests.filter((request) => /\/(chat|completions)$/.test(request.path)),
    close: () =>
      new Promise<void>((closed) => {
        server.closeAllConnections();
        server.close(() => closed());
      }),
  };
};
