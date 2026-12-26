import { readFileSync } from "node:fs";

export interface Clip {
  readonly audio: string;
  readonly transcript: string;
}

const fixtures = new URL("../fixtures/", import.meta.url);

export const clips: ReadonlyArray<Clip> = JSON.parse(
  readFileSync(new URL("clips.json", fixtures), "utf8"),
);

export const samples = (clip: Clip): Float32Array => {
  const bytes = readFileSync(new URL(clip.audio, fixtures));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const size = view.getUint32(offset + 4, true);
    if (bytes.toString("ascii", offset, offset + 4) === "data") {
      return Float32Array.from(
        { length: size / 2 },
        (_, i) => view.getInt16(offset + 8 + i * 2, true) / 32_768,
      );
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error(`${clip.audio} has no audio`);
};

export interface Speech {
  readonly audio: Float32Array;
  readonly transcript: string;
}

const gapSeconds = 0.3;
const rate = 16_000;

export const joinedTo = (seconds: number): Speech => {
  const gap = new Float32Array(gapSeconds * rate);
  const parts: Array<Float32Array> = [];
  const said: Array<string> = [];
  let length = 0;
  for (let index = 0; length < seconds * rate; index += 1) {
    const clip = clips[index % clips.length]!;
    const audio = samples(clip);
    parts.push(audio, gap);
    said.push(clip.transcript);
    length += audio.length + gap.length;
  }
  const audio = new Float32Array(length);
  parts.reduce((at, part) => (audio.set(part, at), at + part.length), 0);
  return { audio, transcript: said.join(" ") };
};
