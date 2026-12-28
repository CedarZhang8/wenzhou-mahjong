import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { layoutUpdate } from "../client/layout-update.js";
import type { TablePosition } from "../client/TableScene.js";

const states: TablePosition[] = JSON.parse(
  readFileSync(
    new URL("../client/preview/positions.json", import.meta.url),
    "utf8",
  ),
);
const table = states.at(-1)!;

test("score, response and connection ticks are not geometry changes", () => {
  const next = structuredClone(table);
  next.paused = !next.paused;
  next.turnId = "someone";
  next.publicTiles[1].vx = 3;
  assert.equal(layoutUpdate(table, next), "unchanged");
  next.publicTiles[5].angle += 0.2;
  assert.equal(layoutUpdate(table, next), "discards");
  next.publicTiles[13].x += 0.3;
  next.publicTiles[17].z -= 0.1;
  assert.equal(layoutUpdate(table, next), "discards");
  next.publicTiles[13].ownerId = "other";
  assert.equal(layoutUpdate(table, next), "rebuild");
});

test("rack order, concealed slots, dice, wall, indicator and melds always reach the model", () => {
  for (let i = 1; i < states.length; i++)
    assert.equal(layoutUpdate(states[i - 1], states[i]), "rebuild");
  const edits: ((s: TablePosition) => void)[] = [
    (s) => {
      s.roomId += "2";
    },
    (s) => {
      s.roundId += "2";
    },
    (s) => {
      s.myId += "2";
    },
    (s) => {
      s.players[1].seat++;
    },
    (s) => {
      s.players[1].handCount--;
    },
    (s) => {
      s.hand.reverse();
    },
    (s) => {
      s.hand[1].x += 0.01;
    },
    (s) => {
      s.hand[1].kind = "hidden";
    },
    (s) => {
      s.wallPositions.reverse();
    },
    (s) => {
      s.dice = [9, 9];
    },
    (s) => {
      s.game!.motions[1].id++;
    },
    (s) => {
      s.game!.indicator = { tile: { id: "a", kind: "m1" }, position: 99 };
    },
    (s) => {
      s.game!.melds.push({
        seat: 1,
        type: "pung",
        concealed: false,
        tiles: [null],
      });
    },
    (s) => {
      s.replay = 5;
    },
  ];
  for (const edit of edits) {
    const next = structuredClone(table);
    edit(next);
    next.publicTiles[1].x += 1;
    assert.equal(layoutUpdate(table, next), "rebuild", String(edit));
  }
});
