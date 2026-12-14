// This order also indexes the eight-column face texture in client/art.
export const TILE_KINDS = [
  ...["m", "p", "s"].flatMap((s) =>
    Array.from({ length: 9 }, (_, i) => `${s}${i + 1}`),
  ),
  "z1",
  "z2",
  "z3",
  "z4",
  "z7",
];
