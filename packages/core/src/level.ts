const nearSilence = 1e-6;
const loudestRoom = -42;
const aboveRoom = 12;
const quietestVoice = -48;
const voiceRange = 22;
const piecesCompared = 50;

const decibels = (samples: Float32Array) => {
  const energy = samples.reduce((sum, sample) => sum + sample * sample, 0);
  return 20 * Math.log10(Math.max(Math.sqrt(energy / (samples.length || 1)), nearSilence));
};

export const voiceMeter = () => {
  const recent: Array<number> = [];
  return (samples: Float32Array) => {
    const loudness = decibels(samples);
    recent.push(loudness);
    if (recent.length > piecesCompared) recent.shift();
    const room = Math.min(loudestRoom, ...recent);
    const threshold = Math.max(quietestVoice, room + aboveRoom);
    const share = Math.min(1, Math.max(0, (loudness - threshold) / voiceRange));
    return Math.round(share * 100) / 100;
  };
};
