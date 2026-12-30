import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Vector3 } from "three";
import { Movements } from "../client/movements";
import { cuts, perspective } from "../client/foley";
import {
  discardTurn,
  stillEligible,
  projectedHand,
  type TurnState,
  type RackStep,
  decisionKey,
  turnKey,
  needsResponse,
} from "../client/play-intent";
import { reorderHand, rowLayout } from "../shared/hand-row";
import type { Snapshot } from "../shared/protocol";

const turn: TurnState = {
  phase: "playing",
  myId: "seat",
  turnId: "seat",
  turnIndex: 27,
  paused: false,
  game: { phase: "turn" },
};
test("a drag must start and end on the same eligible turn", () => {
  const pickup = discardTurn(turn, false);
  assert.equal(pickup, 27);
  for (const other of [
    { ...turn, paused: true },
    { ...turn, pendingAction: true },
    { ...turn, turnId: "opponent" },
    { ...turn, game: { phase: "response" } },
    { ...turn, phase: "exhausted" as const },
    null,
  ]) {
    assert.equal(stillEligible(pickup, other, false), false);
    assert.equal(stillEligible(discardTurn(other, false), turn, false), false);
  }
  assert.equal(stillEligible(pickup, { ...turn, turnIndex: 29 }, false), false);
  assert.equal(stillEligible(pickup, turn, true), false);
  assert.equal(stillEligible(discardTurn(turn, true), turn, false), false);
  assert.equal(stillEligible(pickup, turn, false), true);
  assert.equal(discardTurn({ ...turn, turnIndex: 0 }, false), 0);
});
test("queued arrow steps agree with the physical row across a delayed acknowledgement", () => {
  const hand = Array.from({ length: 17 }, (_, i) => ({
    id: "t" + i,
    kind: "m1",
    x: 0,
    z: 8,
    angle: 0,
  }));
  rowLayout(hand);
  const steps: RackStep[] = [
    { id: "t4", to: 5 },
    { id: "t4", to: 6 },
    { id: "t4", to: 7 },
    { id: "t15", to: 3 },
  ];
  const final = projectedHand(hand, steps).map((t) => t.id);
  assert.equal(projectedHand(hand, steps.slice(0, 3))[7].id, "t4");
  assert.equal(hand[4].id, "t4");
  while (steps.length) {
    const step = steps[0];
    reorderHand(hand, step.id, hand[step.to].x);
    // Snapshot arrives before ack. Reapplying its target is idempotent.
    assert.deepEqual(
      projectedHand(hand, steps).map((t) => t.id),
      final,
    );
    steps.shift();
    assert.deepEqual(
      projectedHand(hand, steps).map((t) => t.id),
      final,
    );
  }
});
test("the same response never becomes a new prompt on a timer, pause or auto-pass", () => {
  const s = {
    ...turn,
    roomId: "room",
    roundId: "hand",
    game: {
      phase: "response",
      revision: 35,
      options: [{ id: "pass" }],
      response: { tile: { id: "south" }, remainingMs: 9200, answered: false },
    },
  } as Snapshot;
  const token = turnKey(s);
  assert.ok(token && needsResponse(s));
  s.game!.response!.remainingMs = 1800;
  s.paused = true;
  s.turnIndex++;
  assert.equal(turnKey(s), token);
  s.game!.response!.answered = true;
  assert.equal(turnKey(s), null);
  assert.equal(decisionKey(s), token);
  s.game!.revision++;
  assert.notEqual(decisionKey(s), token);
});
test("each sound cut is audible PCM with guard silence and independent table sides", () => {
  const wav = readFileSync(
    new URL("../client/art/table-foley.wav", import.meta.url),
  );
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt16LE(34), 16);
  let edge = 44;
  for (const [offset, duration, level] of Object.values(cuts)) {
    const from = 44 + 48 * offset;
    assert.ok(from >= edge && level <= 1);
    assert.ok(wav.subarray(edge, from).every((b) => b === 0));
    edge = from + duration * 48;
    assert.ok(edge <= wav.length);
    let peak = 0;
    for (let i = from; i < edge; i += 2)
      peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
    assert.ok(peak > 10000 && peak < 30500);
  }
  assert.ok(
    perspective(1).pan < 0 &&
      perspective(3).pan > 0 &&
      perspective(2).level < perspective(0).level,
  );
});
test("grip and landing follow rendered motion once, including cancellation and queue compression", () => {
  const log: string[] = [];
  const moves = new Movements({ hide() {}, hold() {} } as any, (name, side) =>
    log.push(side + ":" + name),
  );
  const op = {
    target: "t",
    side: 1,
    from: new Vector3(-8.62, 0.57, 3),
    to: new Vector3(-2, 0.24, 1),
    startTilt: 0,
    endTilt: -Math.PI / 2,
    startYaw: -Math.PI / 2,
    endYaw: 0,
    draw: false,
  };
  const ms = moves.enqueue(op, 0);
  moves.advance(0.28 * ms);
  moves.advance(0.31 * ms);
  assert.deepEqual(log, ["1:pick"]);
  moves.cancel("t", 0.34 * ms);
  moves.advance(ms);
  assert.deepEqual(log, ["1:pick"]);
  log.length = 0;
  moves.enqueue(op, ms);
  moves.enqueue({ ...op, target: "t2", draw: true, side: 2 }, ms);
  moves.enqueue({ ...op, target: "t3", side: 3, claim: true, draw: true }, ms);
  for (let t = 0; t < 2300; t += 17) moves.advance(ms + t);
  assert.deepEqual(log, [
    "1:pick",
    "1:drop",
    "2:pick",
    "2:settle",
    "3:brush",
    "3:meld",
  ]);
});
