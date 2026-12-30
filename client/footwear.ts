// Construct the outsole and its contact patch from the same seat-local pose.
// The two shins don't point straight down together. One heel is tucked
// towards a chair, while the other foot reaches further under the table.
export type Chair = -1 | 0 | 1;
export const floorHeight = -17;
export const shoeRows = [
  // elevation, width, back, front
  [0, 0.89, -1.18, 3.62],
  [0.09, 1.03, -1.32, 3.88],
  [0.32, 1.04, -1.33, 3.93],
  [0.39, 1.0, -1.31, 3.89],
  [0.44, 1.018, -1.34, 3.84],
  [0.63, 1.0, -1.28, 3.72],
  [0.87, 0.963, -1.21, 3.42],
  [1.04, 0.959, -1.15, 2.78],
  [1.28, 0.928, -1.14, 1.92],
  [1.68, 0.893, -1.03, 1.24],
  [2.35, 0.73, -0.83, 0.86],
] as const;
const stances = [
  [
    [-2.58, 8.45, -0.24],
    [3.08, 5.97, 0.07],
  ],
  [
    [-2.69, 7.38, -0.295],
    [2.35, 6.27, 0.172],
  ],
  [
    [-2.43, 6.31, 0.11],
    [2.28, 7.82, -0.086],
  ],
] as const;
export function footing(side: Chair, sign: number) {
  const [x, z, angle] = stances[side + 1][sign < 0 ? 0 : 1];
  const scale = side === 1 ? 0.887 : side === 0 ? 1 : 1.037;
  const c = Math.cos(angle) * scale,
    s = Math.sin(angle) * scale;
  const local = (width: number, depth: number) =>
    [x + c * width + s * depth, z + c * depth - s * width] as const;
  function world(width: number, depth: number) {
    const [u, v] = local(width, depth);
    return side === 0
      ? ([u, v - 15.92] as const)
      : ([side * (14.93 - v), side * u] as const);
  }
  function section(row: number, a: number) {
    const [y, w, back, front] = shoeRows[row];
    // A round heel, broader toe box, inside arch and upturned toe.
    const round = (v: number) => Math.sign(v) * Math.abs(v) ** 0.76;
    const len = 0.5 + 0.5 * round(Math.sin(a));
    const arch = Math.exp(-((len - 0.38) ** 2) / 0.019);
    const dx =
      round(Math.cos(a)) * w * (0.906 + 0.158 * len) + sign * 0.108 * arch;
    const dz = back + (front - back) * len;
    const [u, v] = local(dx, dz);
    const tip = 0.194 * Math.max(0, (dz - 2.3) / 1.63) ** 2;
    return [u, floorHeight + y + tip, v] as const;
  }
  return { x, z, section, world };
}
export function soleContacts() {
  const segments = [];
  for (const side of [-1, 0, 1] as const)
    for (const sign of [-1, 1]) {
      const { world } = footing(side, sign);
      segments.push(...world(0, -0.42), ...world(0, 2.76));
    }
  return new Float32Array(segments);
}
