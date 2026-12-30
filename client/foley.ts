// One mono PCM bank. Offsets and lengths are milliseconds, with 20 ms of
// guard silence between cuts. Keep these in sync with art/table-foley.wav.
export const cuts = {
  pick: [0, 185, 0.41],
  tap: [205, 165, 0.35],
  rack: [390, 190, 0.46],
  settle: [600, 235, 0.5],
  drop: [855, 305, 0.8],
  place: [1180, 320, 0.74],
  meld: [1520, 450, 0.86],
  cast: [1990, 875, 0.76],
  push: [2885, 1140, 0.73],
  brush: [4045, 397, 0.42],
} as const;
export type Cue = keyof typeof cuts;

export function perspective(side: number) {
  return {
    pan: side === 1 ? -0.46 : side === 3 ? 0.46 : 0,
    level: side === 2 ? 0.62 : side === 0 ? 1 : 0.78,
  };
}

// Local takes have tactile, slightly different weights. No shuffling or
// simulation state is consulted by the sound engine.
export function take(name: Cue, index: number) {
  if (name === "drop" && index % 2) return "place";
  return name;
}
