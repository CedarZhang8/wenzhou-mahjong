import { WALL_Z } from "../shared/hand-row";
import type { Pose } from "../shared/protocol";

// A stable property of a visible surface or a public slot. This never sees
// the contents of a concealed tile or participates in shuffling the wall.
export function grain(id: string) {
  let code = 2166136261;
  for (let i = 0; i < id.length; i++)
    code = Math.imul(code ^ id.charCodeAt(i), 16777619);
  code = Math.imul(code ^ (code >>> 16), 0x7feb352d);
  code = Math.imul(code ^ (code >>> 15), 0x846ca68b);
  return ((code ^ (code >>> 16)) >>> 0) / 4294967296;
}

// A thumb lets go a little outside the row. The gap is a property
// of the extra slot, never of a particular face or of the deal.
export function rackSlotX(x: number, slot: number, count: number) {
  // With no meld, take the spare room from the small seams. Neither
  // corner can extend any closer to the adjacent player's tiles.
  if (count >= 16) return slot === 16 ? x : x - slot * 0.0062;
  return count % 3 === 2 && slot === count - 1 ? x + 0.097 : x;
}

// A compressed seam starts at 0.9338. The loosest draw slot is 1.037.
// Each neighbour can sit at most 0.0215 either way inside its own slot.
export function adjacentSlots(left: number, right: number) {
  const space = right - left;
  return space >= 0.89 && space <= 1.081;
}

// The carry, reach and rest poses share a physical slot. Keep the surface
// tone, small misalignments and grip angle attached to the same piece.
export function localRackOffset(id: string) {
  const patina = grain(id);
  return {
    patina,
    dx: (patina - 0.5) * 0.043,
    dz: (grain(id + "-z") - 0.5) * 0.152,
    turn: Math.sin((grain(id + "-yaw") - 0.5) * Math.PI) * 0.04,
  };
}

// Place a row as if pressed together by hand. First account for the
// physical width projected by each turn. Distribute the remaining space
// among the seams, leaving the four corners of the table clear.
function bank(side: number, layer: number): Pose[] {
  const first = -7.32,
    last = 5.98;
  const row = Array.from({ length: 16 }, (_, i) => {
    const stack = side * 16 + i,
      id = 2 * stack + layer;
    const column = grain("stack" + stack),
      edge = grain("lip" + id);
    const angle = (grain("spin" + id) - 0.5) * 0.096 + (column - 0.5) * 0.042;
    const z =
      WALL_Z +
      0.046 +
      0.098 * (column - 0.5) +
      0.103 * (edge - 0.5) +
      0.006 * Math.sin(i * 0.5);
    const half = 0.42 * Math.cos(angle) + 0.57 * Math.abs(Math.sin(angle));
    const seam =
      0.027 + grain("seam" + stack) ** 5 + 0.39 * grain("line" + id) ** 3;
    return { angle, z, half, seam };
  });
  let available = last - first,
    total = 0;
  for (let i = 1; i < row.length; i++) {
    available -= row[i - 1].half + row[i].half + 0.002;
    total += row[i].seam;
  }
  let x = first;
  return row.map(({ angle, z, half, seam }, i) => {
    if (i > 0) x += row[i - 1].half + half + 0.002 + (seam * available) / total;
    return { x, z, angle };
  });
}
const walls = Array.from({ length: 4 }, (_, side) => [
  bank(side, 0),
  bank(side, 1),
]);
export function wallPlacement(index: number) {
  return walls[Math.floor(index / 32)][index % 2][Math.floor((index % 32) / 2)];
}

// A concealed rack can have little groups and gaps, but their locations
// must reveal nothing about what the other player drew or how they sorted.
// Allocate just the spare space between public slots. Endpoints stay fixed.
export function concealedRack(slots: readonly number[], seat: number) {
  if (slots.length < 3) return slots;
  const count = slots.length - 1;
  const minimum = 0.894;
  const spare = slots[count] - slots[0] - count * minimum;
  if (spare <= 0) return slots;
  const seams = Array.from(
    { length: count },
    (_, i) => 0.087 + grain("gap" + seat + "-" + i) ** 4,
  );
  const sum = seams.reduce((a, b) => a + b, 0);
  const x = [slots[0]];
  for (let i = 1; i < count; i++)
    x.push(x[i - 1] + minimum + (spare * seams[i - 1]) / sum);
  x.push(slots[count]);
  return x;
}

// Variation belongs to a public slot. It does not depend on the
// concealed value or its private position inside the owner's hand.
// Small groups stand a little closer to the rail than their neighbours.
export function rackOffset(id: string, seat: number, slot: number) {
  const group = Math.floor((slot + (seat % 3)) / 3);
  return {
    x: (grain(id) - 0.5) * 0.012,
    z:
      (grain(id + "-z") - 0.5) * 0.217 +
      (grain("group" + seat + "-" + group) - 0.5) * 0.137,
    turn: (grain(id + "-yaw") - 0.5) * 0.156,
  };
}

// In a seated view the same tiles stand on the table while the eye moves.
// Tip them back only at steeper overhead angles to preserve legibility.
export function rackTilt(pitch: number, variation: number) {
  const t = Math.max(0, Math.min(1, (pitch - 39) / 41));
  return (-(9 + 47 * t * t * (3 - 2 * t) + variation * 3.65) * Math.PI) / 180;
}
