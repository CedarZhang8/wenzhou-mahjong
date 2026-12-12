import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WALL_SCALE,
  WALL_Z,
  wallStackX,
  NEAR_RACK,
  tableRow,
  reorderHand,
  rowLayout,
} from "../shared/hand-row.js";
import { resolveTiles, PUBLIC_BOUNDS } from "../server/physics.js";
type Box = { x: number; z: number; w: number; h: number };
const intersects = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.001 &&
  Math.abs(a.z - b.z) < (a.h + b.h) / 2 - 0.001;
function boxes(count: number, sizes: number[], seat = 0) {
  const r = tableRow(count, sizes);
  return [
    ...r.hand.map((x) => ({
      x,
      z: seat === 0 ? NEAR_RACK : 8,
      w: 0.85,
      h: seat === 0 ? Math.hypot(1.14, 0.48) : 0.48,
    })),
    ...r.melds.flatMap((xs) =>
      xs.map((x) => ({ x, z: 8, w: 0.85 * 0.69, h: 1.16 * 0.69 })),
    ),
  ].map((b) => {
    for (let i = 0; i < seat; i++) b = { x: -b.z, z: b.x, w: b.h, h: b.w };
    return b;
  });
}
test("up to five chow/pung/kong groups share one row without touching the wall or adjacent players", () => {
  const wall: Box[] = [];
  for (let side = 0; side < 4; side++)
    for (let i = 0; i < 16; i++) {
      let b = {
        x: wallStackX(i),
        z: WALL_Z,
        w: 0.85 * WALL_SCALE,
        h: 1.14 * WALL_SCALE,
      };
      for (let j = 0; j < side; j++) b = { x: -b.z, z: b.x, w: b.h, h: b.w };
      assert.ok(
        wall.every((other) => !intersects(other, b)),
        "adjacent wall stacks overlap",
      );
      wall.push(b);
    }
  for (let m = 0; m <= 5; m++)
    for (let mask = 0; mask < 2 ** m; mask++) {
      const sizes = Array.from({ length: m }, (_, i) =>
        mask & (1 << i) ? 4 : 3,
      );
      for (const extra of [0, 1]) {
        const own = boxes(16 - 3 * m + extra, sizes),
          neighbors = [...boxes(16 + (1 - extra), [], 1), ...boxes(16, [], 3)];
        for (const [i, b] of own.entries()) {
          assert.ok(
            own.every((other, j) => i === j || !intersects(b, other)),
            "hand/meld overlap",
          );
          assert.ok(
            wall.every((w) => !intersects(b, w)),
            "wall overlap",
          );
          assert.ok(
            neighbors.every((n) => !intersects(b, n)),
            "adjacent player overlap",
          );
          assert.ok(Math.abs(b.x) + b.w / 2 < 8.1);
        }
      }
    }
});
test("row reorder uses the shifted hand slots and preserves printed-face order", () => {
  const hand = Array.from({ length: 14 }, (_, i) => ({
    id: String(i),
    kind: i % 2 ? "m1" : "p9",
    x: 0,
    z: 0,
    angle: 0,
  }));
  rowLayout(hand, [3]);
  const target = hand[5].x;
  reorderHand(hand, "0", target, [3]);
  assert.equal(hand[5].id, "0");
  assert.deepEqual(
    hand.map((t) => t.id),
    ["1", "2", "3", "4", "5", "0", "6", "7", "8", "9", "10", "11", "12", "13"],
  );
});
test("discard collisions preserve the exact dropped pose while moving neighboring tiles", () => {
  const tile = { id: "drop", x: 1.27, z: -0.91, angle: 0.3 },
    tiles = [{ id: "old", x: 1.27, z: -0.91, angle: 0 }, { ...tile }];
  resolveTiles(tiles, PUBLIC_BOUNDS, 0.86, 1.18, "drop");
  assert.equal(tiles[1].x, tile.x);
  assert.equal(tiles[1].z, tile.z);
  assert.notEqual(tiles[0].x, tiles[1].x);
});
