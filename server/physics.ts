import { overlap } from "../shared/tile-overlap.js";
import type { Pose } from "../shared/protocol.js";
export type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };
export const HAND_BOUNDS = { minX: -8.2, maxX: 8.2, minZ: 6.1, maxZ: 8.1 };
export const PUBLIC_BOUNDS = { minX: -5.8, maxX: 5.8, minZ: -4.5, maxZ: 4.5 };
export function constrain(p: Pose, b: Bounds) {
  p.x = Math.max(b.minX, Math.min(b.maxX, p.x));
  p.z = Math.max(b.minZ, Math.min(b.maxZ, p.z));
  p.angle = Math.atan2(Math.sin(p.angle), Math.cos(p.angle));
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
