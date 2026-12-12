import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WALL_SCALE,
  NEAR_RACK,
  tableRow,
  reorderHand,
  rowLayout,
} from "../shared/hand-row.js";
import { wallPlacement, concealedRack, rackTilt } from "../client/placement.js";
import { overlap } from "../shared/tile-overlap.js";
import { resolveTiles, PUBLIC_BOUNDS } from "../server/physics.js";
type Box = { x: number; z: number; w: number; h: number };
const intersects = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.001 &&
  Math.abs(a.z - b.z) < (a.h + b.h) / 2 - 0.001;
function boxes(count: number, sizes: number[], seat = 0) {
  const r = tableRow(count, sizes);
  r.melds.forEach((xs, i) => {
    if (sizes[i] === 4)
      assert.equal(xs[3], xs[1], "upper kong tile should rest on the middle");
  });
  return [
    ...r.hand.map((x) => ({
      x,
      z: NEAR_RACK,
      w: 0.85,
      h: seat === 0 ? Math.hypot(1.14, 0.48) : 0.48,
    })),
    ...r.melds.flatMap((xs) =>
      xs.slice(0, 3).map((x) => ({ x, z: NEAR_RACK, w: 0.85, h: 1.16 })),
    ),
  ].map((b) => {
    for (let i = 0; i < seat; i++) b = { x: -b.z, z: b.x, w: b.h, h: b.w };
    return b;
  });
}
test("up to five chow/pung/kong groups share one row without touching the wall or adjacent players", () => {
  const wall: Box[] = [];
  for (let i = 0; i < 128; i++) {
    const p = wallPlacement(i);
    const c = Math.abs(Math.cos(p.angle)),
      s = Math.abs(Math.sin(p.angle));
    let box = {
      x: p.x,
      z: p.z,
      w: (0.84 * c + 1.14 * s) * WALL_SCALE,
      h: (1.14 * c + 0.84 * s) * WALL_SCALE,
    };
    for (let j = 0; j < Math.floor(i / 32); j++)
      box = { x: -box.z, z: box.x, w: box.h, h: box.w };
    wall.push(box);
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

test("each physical wall layer has support and clears adjacent tiles, the public area and racks", () => {
  const layers = [[], []] as { x: number; z: number; angle: number }[][];
  const within = (p: number, min: number, max: number) =>
    assert.ok(p >= min && p <= max, String(p) + " outside " + min + ".." + max);
  for (let i = 0; i < 128; i++) {
    const p = wallPlacement(i);
    const edge = 0.42 * Math.abs(Math.sin(p.angle)) + 0.57 * Math.cos(p.angle);
    within(p.z - edge, 5.8 + Math.hypot(0.42, 0.57), 6.9);
    within(p.z + edge, 7.4, NEAR_RACK - Math.hypot(0.57, 0.24) - 0.04);
    if (i % 2) {
      const upper = wallPlacement(i - 1);
      within(Math.hypot(p.x - upper.x, p.z - upper.z), 0, 0.21);
    }
    const side = Math.floor(i / 32);
    let { x, z } = p;
    for (let j = 0; j < side; j++) [x, z] = [-z, x];
    const placed = { x, z, angle: p.angle + (side * Math.PI) / 2 };
    const layer = layers[i % 2];
    for (const other of layer)
      assert.equal(overlap(other, placed, 0.84, 1.14), null);
    layer.push(placed);
  }
});

test("the concealed rack keeps a free draw slot and clears its neighbours even with small turns", () => {
  const width = 0.84 * Math.cos(0.052) + 0.48 * Math.sin(0.052) + 0.022;
  for (let seat = 0; seat < 4; seat++)
    for (let groups = 0; groups <= 5; groups++) {
      const sizes = Array.from({ length: groups }, () => 3);
      const slots = tableRow(17 - 3 * groups, sizes).hand;
      const row = concealedRack(slots, seat);
      assert.equal(row[0], slots[0]);
      assert.equal(row.at(-1), slots.at(-1));
      for (let i = 1; i < row.length; i++)
        assert.ok(row[i] - row[i - 1] > width);
    }
});

test("moving a seated camera never tips the rack in unison", () => {
  for (const variation of [-0.5, 0, 0.5]) {
    assert.equal(rackTilt(25, variation), rackTilt(39, variation));
    assert.ok(rackTilt(80, variation) < -0.9);
    assert.ok(rackTilt(55, variation) < rackTilt(39, variation));
  }
});
