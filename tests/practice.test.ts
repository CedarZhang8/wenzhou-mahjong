import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Practice } from "../client/preview/practice.js";
import { overlap } from "../shared/tile-overlap.js";
import type { TablePosition } from "../client/TableScene.js";

const last: TablePosition = JSON.parse(
  readFileSync(
    new URL("../client/preview/positions.json", import.meta.url),
    "utf8",
  ),
).at(-1);

test("one practice throw can be retrieved without losing the manual arrangement or mutating the replay", () => {
  const original = structuredClone(last);
  const trial = new Practice(last);
  const tile = last.hand[6];
  const command = {
    type: "moveHand",
    tileId: tile.id,
    x: last.hand[2].x,
    z: 8,
    angle: 0,
  };
  assert.equal(trial.move(command), true);
  const ordered = trial.position.hand;
  assert.equal(ordered[2].id, tile.id);
  const at = last.publicTiles[0];
  assert.equal(
    trial.move({ ...command, type: "discard", x: at.x, z: at.z, angle: 1.21 }),
    true,
  );
  assert.equal(trial.position.hand.length, 16);
  assert.equal(trial.position.players[0].handCount, 16);
  assert.equal(trial.position.turnId, null);
  assert.equal(
    trial.move({ ...command, type: "discard", tileId: ordered[0].id }),
    false,
  );
  const tiles = trial.position.publicTiles;
  const drop = tiles.at(-1)!;
  assert.equal(drop.id, tile.id);
  assert.equal(drop.x, at.x);
  assert.equal(drop.z, at.z);
  for (const t of tiles.slice(0, -1))
    assert.equal(overlap(t, drop, 0.84, 1.14), null);
  assert.equal(
    trial.move({
      ...command,
      type: "movePublic",
      tileId: tiles.find((t) => t.ownerId !== last.myId)!.id,
    }),
    false,
  );
  assert.equal(
    trial.move({ ...command, type: "movePublic", x: 0, z: 0 }),
    true,
  );
  assert.ok(trial.canReturn);
  assert.equal(trial.takeBack(), true);
  assert.equal(trial.takeBack(), false);
  assert.deepEqual(trial.position.hand, ordered);
  assert.equal(trial.position.turnId, last.myId);
  assert.deepEqual(last, original);
});
