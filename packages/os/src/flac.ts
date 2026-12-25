import { createHash } from "node:crypto";

const blockSize = 4096;
const largestSample = 32767;
const largestRice = 14;
const largestOrder = 4;

const rateCodes: Readonly<Record<number, number>> = {
  8000: 0b0100,
  16000: 0b0101,
  22050: 0b0110,
  24000: 0b0111,
  32000: 0b1000,
  44100: 0b1001,
  48000: 0b1010,
};

const crcTable = (poly: number, width: number) => {
  const top = 1 << (width - 1);
  const mask = (1 << width) - 1;
  return Uint16Array.from({ length: 256 }, (_, byte) => {
    let crc = byte << (width - 8);
    for (let bit = 0; bit < 8; bit++) crc = crc & top ? (crc << 1) ^ poly : crc << 1;
    return crc & mask;
  });
};

const crc8Table = crcTable(0x07, 8);
const crc16Table = crcTable(0x8005, 16);

const crc8 = (bytes: Uint8Array) => {
  let crc = 0;
  for (const byte of bytes) crc = crc8Table[crc ^ byte] ?? 0;
  return crc;
};

const crc16 = (bytes: Uint8Array) => {
  let crc = 0;
  for (const byte of bytes) crc = ((crc << 8) ^ (crc16Table[(crc >> 8) ^ byte] ?? 0)) & 0xffff;
  return crc;
};

const bitWriter = (expected: number) => {
  let bytes = new Uint8Array(Math.max(64, expected));
  let length = 0;
  let held = 0;
  let pending = 0;
  const push = (byte: number) => {
    if (length === bytes.length) {
      const bigger = new Uint8Array(bytes.length * 2);
      bigger.set(bytes);
      bytes = bigger;
    }
    bytes[length++] = byte;
  };
  const put = (value: number, count: number) => {
    pending = (pending << count) | value;
    held += count;
    while (held >= 8) {
      held -= 8;
      push((pending >>> held) & 0xff);
    }
    pending &= (1 << held) - 1;
  };
  const unary = (zeros: number) => {
    let left = zeros;
    for (; left >= 24; left -= 24) put(0, 24);
    put(1, left + 1);
  };
  const align = () => {
    if (held > 0) put(0, 8 - held);
  };
  return {
    put,
    unary,
    align,
    position: () => length,
    since: (start: number) => bytes.subarray(start, length),
  };
};

type Writer = ReturnType<typeof bitWriter>;

const frameNumber = (index: number) => {
  if (index < 0x80) return [index];
  let count = 2;
  while (index >= 2 ** (7 - count + 6 * (count - 1))) count++;
  const tail = Array.from(
    { length: count - 1 },
    (_, at) => 0x80 | (Math.floor(index / 2 ** (6 * (count - 2 - at))) & 0x3f),
  );
  const head = ((0xff << (8 - count)) & 0xff) | Math.floor(index / 2 ** (6 * (count - 1)));
  return [head, ...tail];
};

const differences = (x: Int16Array) => {
  const orders = [Int32Array.from(x)];
  for (let order = 1; order <= Math.min(largestOrder, x.length - 1); order++) {
    const previous = orders[order - 1] ?? new Int32Array();
    const next = new Int32Array(previous.length - 1);
    for (let i = 0; i < next.length; i++) next[i] = (previous[i + 1] ?? 0) - (previous[i] ?? 0);
    orders.push(next);
  }
  return orders;
};

const sizeOf = (residual: Int32Array) => {
  let sum = 0;
  for (const value of residual) sum += Math.abs(value);
  return sum;
};

const zigzag = (value: number) => (value >= 0 ? value * 2 : -value * 2 - 1);

const riceCost = (residual: Int32Array, rice: number) => {
  let bits = residual.length * (rice + 1);
  for (const value of residual) bits += zigzag(value) >> rice;
  return bits;
};

const bestRice = (residual: Int32Array, size: number) => {
  const mean = residual.length === 0 ? 0 : (2 * size) / residual.length;
  const guess = Math.min(largestRice, Math.floor(Math.log2(mean + 1)));
  return [guess - 1, guess, guess + 1]
    .filter((rice) => rice >= 0 && rice <= largestRice)
    .map((rice) => ({ rice, bits: riceCost(residual, rice) }))
    .reduce((best, next) => (next.bits < best.bits ? next : best));
};

const subframe = (out: Writer, x: Int16Array) => {
  const { residual, order, size } = differences(x)
    .map((values, n) => ({ residual: values, order: n, size: sizeOf(values) }))
    .reduce((best, next) => (next.size < best.size ? next : best));
  const { rice, bits } = bestRice(residual, size);
  if (bits + 6 + 16 * order >= 16 * x.length) {
    out.put(0b10, 8);
    for (const sample of x) out.put(sample & 0xffff, 16);
    return;
  }
  out.put((0b001000 | order) << 1, 8);
  for (const sample of x.subarray(0, order)) out.put(sample & 0xffff, 16);
  out.put(0, 6);
  out.put(rice, 4);
  const mask = (1 << rice) - 1;
  for (const value of residual) {
    const folded = zigzag(value);
    out.unary(folded >> rice);
    if (rice > 0) out.put(folded & mask, rice);
  }
};

const frame = (out: Writer, x: Int16Array, index: number, rate: number) => {
  const start = out.position();
  out.put(0b11111111111110, 14);
  out.put(0, 2);
  out.put(0b0111, 4);
  out.put(rateCodes[rate] ?? 0, 4);
  out.put(0b0000_1000, 8);
  for (const byte of frameNumber(index)) out.put(byte, 8);
  out.put(x.length - 1, 16);
  out.put(crc8(out.since(start)), 8);
  subframe(out, x);
  out.align();
  const crc = crc16(out.since(start));
  out.put(crc >> 8, 8);
  out.put(crc & 0xff, 8);
};

const streamInfo = (out: Writer, samples: Int16Array, rate: number) => {
  for (const letter of "fLaC") out.put(letter.charCodeAt(0), 8);
  out.put(0x80, 8);
  out.put(34, 24);
  out.put(blockSize, 16);
  out.put(blockSize, 16);
  out.put(0, 24);
  out.put(0, 24);
  out.put(rate, 20);
  out.put(0, 3);
  out.put(15, 5);
  out.put(Math.floor(samples.length / 2 ** 24), 12);
  out.put(samples.length % 2 ** 24, 24);
  for (const byte of createHash("md5").update(new Uint8Array(samples.buffer)).digest())
    out.put(byte, 8);
};

export const toSamples = (audio: Float32Array) => {
  const samples = new Int16Array(audio.length);
  for (let i = 0; i < audio.length; i++)
    samples[i] = Math.round(Math.min(1, Math.max(-1, audio[i] ?? 0)) * largestSample);
  return samples;
};

export const encodeFlac = (audio: Float32Array, rate: number) => {
  const samples = toSamples(audio);
  const out = bitWriter(samples.length);
  streamInfo(out, samples, rate);
  for (let start = 0, index = 0; start < samples.length; start += blockSize, index++)
    frame(out, samples.subarray(start, start + blockSize), index, rate);
  return out.since(0).slice();
};
