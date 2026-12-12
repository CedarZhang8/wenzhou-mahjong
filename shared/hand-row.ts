import type { HandTile } from "./protocol.js";
// Offsetting each bank gives the wall four clear corners. Keep the logical
// rack at z=8 and allow for the tilted face on the viewer's side only.
export const WALL_SCALE = 0.86,
  WALL_Z = 7.01,
  NEAR_RACK = 8.15;
export const wallStackX = (index: number) => (index - 7.5) * 0.742 - 0.33;
export const rackIndex = (first: number, length: number, x: number) =>
  Math.max(0, Math.min(length - 1, Math.round((x - first) / 0.94)));
/** A player's upright hand and face-up melds share the space outside their wall. */
export function tableRow(count: number, meldSizes: readonly number[] = []) {
  const handWidth = count ? 0.85 + (count - 1) * 0.94 : 0;
  const meldWidths = meldSizes.map((n) => 0.85 * 0.69 + (n - 1) * 0.61);
  const meldWidth =
    meldWidths.reduce((s, n) => s + n, 0) +
    Math.max(0, meldSizes.length - 1) * 0.3;
  const gap = count && meldSizes.length ? 0.35 : 0;
  const left = -(handWidth + meldWidth + gap) / 2;
  let start = left + handWidth + gap;
  return {
    hand: Array.from({ length: count }, (_, i) => left + 0.85 / 2 + i * 0.94),
    melds: meldSizes.map((n, j) => {
      const xs = Array.from(
        { length: n },
        (_, i) => start + (0.85 * 0.69) / 2 + i * 0.61,
      );
      start += meldWidths[j] + 0.3;
      return xs;
    }),
  };
}
export function rowLayout(hand: HandTile[], meldSizes: readonly number[] = []) {
  const slots = tableRow(hand.length, meldSizes).hand;
  hand.forEach((t, i) => {
    t.x = slots[i];
    t.z = 8;
    t.angle = 0;
  });
}
export function reorderHand(
  hand: HandTile[],
  id: string,
  x: number,
  meldSizes: readonly number[] = [],
) {
  const index = hand.findIndex((t) => t.id === id);
  if (index < 0) throw Error("这张牌不在手中");
  const first = tableRow(hand.length, meldSizes).hand[0];
  const target = rackIndex(first, hand.length, x);
  const [tile] = hand.splice(index, 1);
  hand.splice(target, 0, tile);
  rowLayout(hand, meldSizes);
}
