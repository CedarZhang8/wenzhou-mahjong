import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveTiles, PUBLIC_BOUNDS } from "../server/physics.js";
test("dragged tile pushes neighboring tile and all tiles stay within table bounds", () => {
  const tiles = [
    { id: "a", x: 0, z: 0, angle: 0.25 },
    { id: "b", x: 0.1, z: 0.1, angle: 0 },
    { id: "c", x: 20, z: 20, angle: 0 },
  ];
  resolveTiles(tiles, PUBLIC_BOUNDS, 0.86, 1.18, "a");
  assert.equal(tiles[0].x, 0);
  assert.ok(Math.hypot(tiles[1].x, tiles[1].z) > 0.7);
  for (const t of tiles) {
    assert.ok(Math.abs(t.x) <= 5.8);
    assert.ok(Math.abs(t.z) <= 4.5);
  }
});
test("coincident tiles at a maximum corner separate inward without crossing boundaries", () => {
  for (const [bounds, height] of [
    [{ minX: -8.2, maxX: 8.2, minZ: 6.1, maxZ: 8.1 }, 0.48],
    [PUBLIC_BOUNDS, 1.18],
  ] as const) {
    const tiles = [
      { id: "pinned", x: bounds.maxX, z: bounds.maxZ, angle: 0 },
      { id: "free", x: bounds.maxX, z: bounds.maxZ, angle: 0 },
    ];
    resolveTiles(tiles, bounds, 0.86, height, "pinned");
    assert.ok(
      Math.abs(tiles[1].x - tiles[0].x) >= 0.85 ||
        Math.abs(tiles[1].z - tiles[0].z) >= height - 0.01,
    );
  }
});
