const quietestDecibels = -50;
const audibleRange = 40;
const silence = 1e-6;

const loudness = (samples: Float32Array) =>
  Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / (samples.length || 1));

export const level = (samples: Float32Array) => {
  const decibels = 20 * Math.log10(Math.max(loudness(samples), silence));
  const share = (decibels - quietestDecibels) / audibleRange;
  return Math.round(Math.min(1, Math.max(0, share)) * 100) / 100;
};
