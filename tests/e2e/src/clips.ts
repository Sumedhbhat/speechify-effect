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
