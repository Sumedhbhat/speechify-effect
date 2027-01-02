import { sampleRate } from "@speechify/contracts";

const frame = sampleRate / 100;
const smoothing = 10;
const pauseShare = 0.05;
const silent = 1 / 256;

const quietestWindow = (audio: Float32Array) => {
  const frames = Math.floor(audio.length / frame);
  const energy = Array.from({ length: frames }, (_, index) =>
    audio
      .subarray(index * frame, (index + 1) * frame)
      .reduce((sum, sample) => sum + sample * sample, 0),
  );
  const windows = energy
    .slice(0, Math.max(0, frames - smoothing + 1))
    .map((_, start) => energy.slice(start, start + smoothing).reduce((sum, part) => sum + part, 0));
  if (windows.length === 0) return undefined;
  const quietest = windows.reduce((best, window, at) => (window < windows[best]! ? at : best), 0);
  const mean = windows.reduce((sum, window) => sum + window, 0) / windows.length;
  return {
    at: (quietest + smoothing / 2) * frame,
    isPause: windows[quietest]! <= mean * pauseShare,
  };
};

export const pause = (audio: Float32Array) => {
  const found = quietestWindow(audio);
  return found?.isPause ? found.at : undefined;
};

export const quietest = (audio: Float32Array) => quietestWindow(audio)?.at ?? audio.length;

export const isSilent = (audio: Float32Array) => audio.every((sample) => Math.abs(sample) < silent);
