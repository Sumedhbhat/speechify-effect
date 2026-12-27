const digitalSilence = -90;
const loudestRoom = -34;
const aboveRoom = 7;
const quietestVoice = -50;
const softVoiceRange = 12;
const fullVoiceRange = 20;
const piecesCompared = 50;
const pauseShare = 0.04;

const decibels = (samples: Float32Array) => {
  const energy = samples.reduce((sum, sample) => sum + sample * sample, 0);
  return energy === 0 ? -Infinity : 10 * Math.log10(energy / samples.length);
};

const roomIn = (recent: ReadonlyArray<number>) => {
  const quietestFirst = recent.toSorted((a, b) => a - b);
  const pause = quietestFirst[Math.max(1, Math.floor(recent.length * pauseShare))];
  return Math.min(loudestRoom, pause ?? loudestRoom);
};

export const voiceMeter = () => {
  const recent: Array<number> = [];
  return (samples: Float32Array) => {
    const loudness = decibels(samples);
    if (loudness < digitalSilence) return 0;
    recent.push(loudness);
    if (recent.length > piecesCompared) recent.shift();
    const threshold = Math.max(quietestVoice, roomIn(recent) + aboveRoom);
    const reach = Math.max(softVoiceRange, Math.max(...recent) - threshold);
    const share = Math.max(0, loudness - threshold) / Math.min(fullVoiceRange, reach);
    return Math.round(Math.min(1, share) * 100) / 100;
  };
};
