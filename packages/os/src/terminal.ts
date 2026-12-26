import { type Event, Feedback, type Transcript } from "@speechify/core";
import { Effect, Layer } from "effect";

const dim = "\x1b[2m";
const reset = "\x1b[0m";
const clearLine = "\r\x1b[2K";

const lastChars = (text: string, count: number) => (count <= 0 ? "" : text.slice(-count));

const live = ({ committed, tentative }: Transcript) => {
  const width = (process.stdout.columns ?? 80) - 1;
  const tail = lastChars(tentative, width);
  return `${lastChars(committed, width - tail.length)}${dim}${tail}${reset}`;
};

const show = (event: Event) => {
  switch (event._tag) {
    case "Ready":
      return console.log("Hold Right Shift and speak. Ctrl+C to quit.");
    case "Heard":
      return process.stdout.write(`${clearLine}${live(event.text)}`);
    case "Finished":
      return console.log(`${clearLine}${event.text}`);
    case "Cancelled":
      return process.stdout.write(clearLine);
    case "Failed":
      return console.error(`${clearLine}speechify: ${event.error.message}`);
  }
};

export const TerminalLive = Layer.succeed(Feedback, {
  report: (event: Event) => Effect.sync(() => show(event)),
});
