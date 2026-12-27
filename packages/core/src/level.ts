const digitalSilence = -90;
const loudestRoom = -34;
const aboveRoom = 7;
const quietestVoice = -50;
const softVoiceRange = 12;
const fullVoiceRange = 20;
const piecesCompared = 50;
const dipsIgnored = 2;
const steadyPieces = 6;
const steadyWithin = 3;

const decibels = (samples: Float32Array) => {
  const energy = samples.reduce((sum, sample) => sum + sample * sample, 0);
  return energy === 0 ? -Infinity : 10 * Math.log10(energy / samples.length);
};

const roomIn = (recent: ReadonlyArray<number>) => {
  const quietestFirst = recent.toSorted((a, b) => a - b);
  return Math.min(loudestRoom, quietestFirst[dipsIgnored] ?? loudestRoom);
};

const isSteady = (pieces: ReadonlyArray<number>) =>
  pieces.length === steadyPieces && Math.max(...pieces) - Math.min(...pieces) <= steadyWithin;

export const voiceMeter = () => {
  let recent: ReadonlyArray<number> = [];
  return (samples: Float32Array) => {
    const loudness = decibels(samples);
    if (loudness < digitalSilence) return 0;
    recent = [...recent, loudness].slice(-piecesCompared);
    const latest = recent.slice(-steadyPieces);
    if (isSteady(latest)) recent = latest;
    const threshold = Math.max(quietestVoice, roomIn(recent) + aboveRoom);
    const reach = Math.max(softVoiceRange, Math.max(...recent) - threshold);
    const share = Math.max(0, loudness - threshold) / Math.min(fullVoiceRange, reach);
    return Math.round(Math.min(1, share) * 100) / 100;
  };
};
