import type { HandTile } from "./protocol.js";
export function rowLayout(hand: HandTile[]) {
  hand.forEach((t, i) => {
    t.x = (i - (hand.length - 1) / 2) * 0.94;
    t.z = 8;
    t.angle = 0;
  });
}
export function reorderHand(hand: HandTile[], id: string, x: number) {
  const index = hand.findIndex((t) => t.id === id);
  if (index < 0) throw Error("这张牌不在手中");
  const target = Math.max(
    0,
    Math.min(hand.length - 1, Math.round(x / 0.94 + (hand.length - 1) / 2)),
  );
  const [tile] = hand.splice(index, 1);
  hand.splice(target, 0, tile);
  rowLayout(hand);
}
