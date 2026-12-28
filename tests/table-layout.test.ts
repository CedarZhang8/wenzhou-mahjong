import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WALL_SCALE,
  NEAR_RACK,
  tableRow,
  reorderHand,
  rowLayout,
} from "../shared/hand-row.js";
import {
  wallPlacement,
  localRackOffset,
  rackSlotX,
  concealedRack,
  rackTilt,
  rackOffset,
} from "../client/placement.js";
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
  const width = 0.84 * Math.cos(0.078) + 0.48 * Math.sin(0.078) + 0.012;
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

test("concealed slot variation clears walls and neighbours and is stable across draws", () => {
  for (let seat = 0; seat < 4; seat++) {
    for (let m = 0; m < 6; m++) {
      const row = concealedRack(
        tableRow(17 - m * 3, Array(m).fill(3)).hand,
        seat,
      );
      let edge = -Infinity;
      const turns = new Set<number>();
      for (const [i, x] of row.entries()) {
        const id = "other-guest-" + i;
        const pose = rackOffset(id, seat, i);
        assert.deepEqual(pose, rackOffset(id, seat, i));
        assert.ok(
          Math.abs(pose.x) <= 0.006 &&
            Math.abs(pose.z) <= 0.177 &&
            Math.abs(pose.turn) <= 0.078,
        );
        const c = Math.cos(pose.turn),
          s = Math.abs(Math.sin(pose.turn));
        const w = 0.42 * c + 0.24 * s,
          h = 0.24 * c + 0.42 * s;
        assert.ok(x + pose.x - w > edge);
        edge = x + pose.x + w;
        assert.ok(
          NEAR_RACK + pose.z - h > 8.06 && NEAR_RACK + pose.z + h < 9.39,
        );
        turns.add(Math.round(pose.turn * 1000));
      }
      assert.ok(turns.size >= Math.min(4, row.length));
    }
  }
});

test("a naturally spaced local rack stays clear over the entire pitch range", () => {
  // Project a conservative half-diagonal onto the felt at any tilt.
  const depth = Math.hypot(0.57, 0.24);
  const halfWidth = 0.42 + depth * 0.04 + 0.043 / 2;
  const halfDepth = depth + 0.42 * 0.04 + 0.152 / 2;
  const rack = tableRow(17).hand;
  assert.ok(2 * halfWidth < rack[1] - rack[0]);
  for (let i = 0; i < 128; i++) {
    const p = wallPlacement(i);
    const edge =
      p.z + 0.42 * Math.abs(Math.sin(p.angle)) + 0.57 * Math.cos(p.angle);
    assert.ok(NEAR_RACK - halfDepth > edge);
    const pose = localRackOffset("piece" + i);
    assert.deepEqual(pose, localRackOffset("piece" + i));
    assert.ok(
      Math.abs(pose.dx) <= 0.043 / 2 &&
        Math.abs(pose.dz) <= 0.152 / 2 &&
        Math.abs(pose.turn) <= 0.04,
    );
  }
});

test("the extra finger gap stays outside the fixed slots and clear of every meld", () => {
  for (let melds = 0; melds <= 5; melds++) {
    const count = 17 - 3 * melds;
    for (const size of [3, 4]) {
      const groups = Array(melds).fill(size);
      const { hand, melds: open } = tableRow(count, groups);
      const before = tableRow(count - 1, groups).hand;
      const visual = hand.map((x, i) => rackSlotX(x, i, count));
      assert.deepEqual(
        visual.slice(0, -1),
        before.map((x, i) => rackSlotX(x, i, count - 1)),
      );
      const span = 2 * (0.42 + 0.04 * Math.hypot(0.57, 0.24)) + 0.043;
      for (let i = 1; i < count; i++) {
        assert.ok(visual[i] - visual[i - 1] > span);
        assert.ok(Math.abs(visual[i] - hand[i]) < 0.1);
      }
      const tail = visual[count - 1];
      assert.ok(tail - visual[count - 2] > 1.03);
      assert.ok(tail - hand[count - 1] < 0.47);
      assert.ok(tail + span / 2 < (open[0]?.[0] ?? NEAR_RACK - 0.21) - 0.42);
    }
  }
});

test("moving a seated camera never tips the rack in unison", () => {
  for (const variation of [-0.5, 0, 0.5]) {
    assert.equal(rackTilt(25, variation), rackTilt(39, variation));
    assert.ok(rackTilt(80, variation) < -0.9);
    assert.ok(rackTilt(55, variation) < rackTilt(39, variation));
  }
});
