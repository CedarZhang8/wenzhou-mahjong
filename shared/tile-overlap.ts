import type { Pose } from "./protocol.js";
// Separating axes for two equally-sized, flat, rotated tiles.
export function overlap(a: Pose, b: Pose, w: number, h: number) {
  const ca = Math.cos(a.angle),
    sa = Math.sin(a.angle),
    cb = Math.cos(b.angle),
    sb = Math.sin(b.angle);
  const aa = [
      [ca, sa],
      [-sa, ca],
    ],
    bb = [
      [cb, sb],
      [-sb, cb],
    ];
  let min = Infinity,
    normal = [0, 0];
  for (const axis of [...aa, ...bb]) {
    const dot = (v: number[]) => Math.abs(axis[0] * v[0] + axis[1] * v[1]);
    const radius =
      ((dot(aa[0]) + dot(bb[0])) * w) / 2 + ((dot(aa[1]) + dot(bb[1])) * h) / 2;
    const dist = (b.x - a.x) * axis[0] + (b.z - a.z) * axis[1];
    const depth = radius - Math.abs(dist);
    if (depth <= 0) return null;
    if (depth < min) {
      min = depth;
      normal = [axis[0] * (dist < 0 ? -1 : 1), axis[1] * (dist < 0 ? -1 : 1)];
    }
  }
  return { x: normal[0] * min, z: normal[1] * min };
}
