import type { Pose } from "../shared/protocol.js";
export type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };
export const HAND_BOUNDS = { minX: -8.2, maxX: 8.2, minZ: 6.1, maxZ: 8.1 };
export const PUBLIC_BOUNDS = { minX: -5.8, maxX: 5.8, minZ: -4.5, maxZ: 4.5 };
export function constrain(p: Pose, b: Bounds) {
  p.x = Math.max(b.minX, Math.min(b.maxX, p.x));
  p.z = Math.max(b.minZ, Math.min(b.maxZ, p.z));
  p.angle = Math.atan2(Math.sin(p.angle), Math.cos(p.angle));
}
function overlap(a: Pose, b: Pose, w: number, h: number) {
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
export function resolveTiles<T extends Pose & { id: string }>(
  tiles: T[],
  bounds: Bounds,
  width = 0.84,
  height = 1.16,
  pinned?: string,
) {
  for (let pass = 0; pass < 10; pass++) {
    for (const t of tiles) constrain(t, bounds);
    for (let i = 0; i < tiles.length; i++)
      for (let j = i + 1; j < tiles.length; j++) {
        const a = tiles[i],
          b = tiles[j],
          v = overlap(a, b, width, height);
        if (!v) continue;
        const am = a.id === pinned ? 0 : b.id === pinned ? 1 : 0.5,
          bm = 1 - am;
        a.x -= v.x * am * 1.01;
        a.z -= v.z * am * 1.01;
        b.x += v.x * bm * 1.01;
        b.z += v.z * bm * 1.01;
      }
  }
  tiles.forEach((t) => constrain(t, bounds));
  // Boundary projection may undo a separating impulse. Place unresolved bodies
  // at the nearest free bounded pose, preserving the actively held tile.
  const settled: T[] = [];
  for (const tile of [...tiles].sort(
    (a, b) => Number(b.id === pinned) - Number(a.id === pinned),
  )) {
    if (settled.some((t) => overlap(tile, t, width, height))) {
      let best: { x: number; z: number; distance: number } | null = null;
      for (let x = bounds.minX; x <= bounds.maxX; x += 0.2)
        for (let z = bounds.minZ; z <= bounds.maxZ; z += 0.2) {
          const distance = (x - tile.x) ** 2 + (z - tile.z) ** 2;
          if (best && distance >= best.distance) continue;
          const candidate = { ...tile, x, z };
          if (settled.every((t) => !overlap(candidate, t, width, height)))
            best = { x, z, distance };
        }
      if (best) {
        tile.x = best.x;
        tile.z = best.z;
      }
    }
    settled.push(tile);
  }
}
