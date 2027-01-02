import { describe, PlatformError } from "@speechify/protocol";
import { Paste } from "@speechify/contracts";
import { Effect, Layer, Option } from "effect";
import { spawn } from "node:child_process";
import { uIOhook, UiohookKey } from "uiohook-napi";
import { needsAccessibility, trusted } from "./accessibility.ts";

type Command = readonly [string, ReadonlyArray<string>];

interface Clipboard {
  readonly read: Command;
  readonly write: Command;
}

const clipboards = {
  darwin: { read: ["pbpaste", []], write: ["pbcopy", []] },
  win32: {
    read: ["powershell", ["-NoProfile", "-Command", "Get-Clipboard -Raw"]],
    write: [
      "powershell",
      ["-NoProfile", "-Command", "Set-Clipboard -Value ([Console]::In.ReadToEnd())"],
    ],
  },
  wayland: { read: ["wl-paste", ["--no-newline"]], write: ["wl-copy", []] },
  x11: {
    read: ["xclip", ["-selection", "clipboard", "-o"]],
    write: ["xclip", ["-selection", "clipboard"]],
  },
} satisfies Record<string, Clipboard>;

const commandTimeout = "2 seconds";
const beforeKeys = "50 millis";
const beforeRestore = "250 millis";

const findClipboard = (): Clipboard | undefined => {
  if (process.platform === "darwin" || process.platform === "win32")
    return clipboards[process.platform];
  if (process.platform !== "linux") return undefined;
  return process.env.WAYLAND_DISPLAY ? clipboards.wayland : clipboards.x11;
};

const execute = (
  [file, args]: Command,
  options: { readonly input?: string; readonly capture: boolean },
) =>
  Effect.callback<string, PlatformError>((resume) => {
    const child = spawn(file, args, {
      stdio: ["pipe", options.capture ? "pipe" : "ignore", "ignore"],
    });
    let output = "";
    child.stdout?.setEncoding("utf8").on("data", (data: string) => (output += data));
    child.on("error", (cause) =>
      resume(Effect.fail(new PlatformError({ message: `${file}: ${describe(cause)}` }))),
    );
    child.on("exit", (code) =>
      resume(
        code === 0
          ? Effect.succeed(output)
          : Effect.fail(new PlatformError({ message: `${file} exited ${code}` })),
      ),
    );
    child.stdin?.end(options.input ?? "");
    return Effect.sync(() => child.kill("SIGKILL"));
  }).pipe(
    Effect.timeoutOrElse({
      duration: commandTimeout,
      orElse: () => Effect.fail(new PlatformError({ message: `${file} timed out` })),
    }),
  );

const read = (clipboard: Clipboard) => execute(clipboard.read, { capture: true });
const write = (clipboard: Clipboard, text: string) =>
  execute(clipboard.write, { input: text, capture: false });

const restore = (clipboard: Clipboard, pasted: string, previous: Option.Option<string>) =>
  Effect.gen(function* () {
    if (Option.isNone(previous)) return;
    const current = yield* read(clipboard);
    if (current === pasted) yield* write(clipboard, previous.value);
  }).pipe(Effect.ignore);

const modifier = process.platform === "darwin" ? UiohookKey.Meta : UiohookKey.Ctrl;

export const PasteLive = Layer.succeed(Paste, {
  paste: (text, stillAllowed) =>
    Effect.gen(function* () {
      const clipboard = findClipboard();
      if (!clipboard)
        return yield* new PlatformError({ message: `no clipboard for ${process.platform}` });
      if (!(yield* trusted))
        return yield* needsAccessibility("paste what you say; this dictation is kept in History");
      const previous = yield* Effect.option(read(clipboard));
      yield* Effect.gen(function* () {
        yield* write(clipboard, text);
        yield* Effect.sleep(beforeKeys);
        if (!(yield* stillAllowed)) return;
        yield* Effect.sync(() => uIOhook.keyTap(UiohookKey.V, [modifier]));
        yield* Effect.sleep(beforeRestore);
      }).pipe(Effect.ensuring(restore(clipboard, text, previous)));
    }),
});
