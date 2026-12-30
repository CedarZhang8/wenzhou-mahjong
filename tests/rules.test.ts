import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateWin,
  settle,
  nextDealer,
  naturalKind,
} from "../shared/rules.js";
const k = (s: string) => s.split(" ");
const normal = k("m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1 z1 z1 z2 z2");
const ctx = { wild: "p9", selfDraw: false };
test("five melds plus pair: hard, wildcard soft, invalid honors and wrong count", () => {
  assert.equal(evaluateWin(normal, [], ctx)?.multiplier, 2);
  const soft = [...normal];
  soft[0] = "p9";
  assert.equal(evaluateWin(soft, [], ctx)?.multiplier, 1);
  assert.equal(
    evaluateWin(soft, [], { ...ctx, selfDraw: true })?.multiplier,
    2,
  );
  assert.equal(evaluateWin(normal.slice(1), [], ctx), null);
  const invalid = [...normal];
  invalid.splice(12, 3, "z1", "z2", "z3");
  assert.equal(evaluateWin(invalid, [], ctx), null);
});
test("white is natural identity of indicator, not a second wild", () => {
  assert.equal(naturalKind("z7", "m1"), "m1");
  assert.equal(naturalKind("z7", "z7"), "z7");
  const white = [...normal];
  white[0] = "z7";
  assert.equal(
    evaluateWin(white, [], { wild: "m1", selfDraw: false })?.multiplier,
    2,
  );
  white[1] = "z7";
  assert.equal(evaluateWin(white, [], { wild: "m1", selfDraw: false }), null);
});
test("eight pairs permits any seventeenth tile, quads count as two pairs", () => {
  const pairs = k("m1 m1 m1 m1 m2 m2 p3 p3 p4 p4 s5 s5 s6 s6 z1 z1 z4");
  assert.equal(evaluateWin(pairs, [], ctx)?.multiplier, 4);
  pairs[4] = "p9";
  assert.equal(evaluateWin(pairs, [], ctx)?.multiplier, 2);
});
test("pure suit still needs a winning structure; all-pung and three wilds cap at four", () => {
  assert.equal(
    evaluateWin(
      k("m1 m2 m3 m1 m2 m3 m4 m5 m6 m4 m5 m6 m7 m8 m9 m9 m9"),
      [],
      ctx,
    )?.multiplier,
    4,
  );
  assert.equal(
    evaluateWin(
      k("m1 m1 m1 m1 m2 m2 m2 m2 m4 m4 m4 m5 m5 m7 m8 m9 m9"),
      [],
      ctx,
    ),
    null,
  );
  assert.equal(
    evaluateWin(
      k("m1 m1 m1 p2 p2 p2 s3 s3 s3 z1 z1 z1 z2 z2 z2 z3 z3"),
      [],
      ctx,
    )?.multiplier,
    4,
  );
  const three = [...normal];
  three.splice(0, 3, "p9", "p9", "p9");
  assert.equal(evaluateWin(three, [], ctx)?.multiplier, 4);
  const push = k("p9 p9 p9 m1 m4 m7 p1 p4 p7 s1 s4 s7 z1 z2 z3 z4 z7");
  assert.equal(
    evaluateWin(push, [], { ...ctx, selfDraw: true })?.multiplier,
    2,
  );
});
test("running horse cannot win on discard, but self draw succeeds", () => {
  const before = [...normal.slice(0, 15), "p9"];
  const any = [...before, "m8"];
  assert.equal(evaluateWin(any, [], { ...ctx, before }), null);
  assert.equal(
    evaluateWin(any, [], { ...ctx, selfDraw: true, before })?.multiplier,
    2,
  );
});
test("win/kong/wild components settle every pair and sum to zero", () => {
  const s = settle({
    seats: 4,
    dealer: 0,
    base: 2,
    winner: 0,
    multiplier: 4,
    wildCounts: [1, 1, 0, 0],
    kongs: [],
  });
  assert.deepEqual(
    s.rows.map((r) => r.wild),
    [5, 1, -3, -3],
  );
  assert.deepEqual(
    s.rows.map((r) => r.win),
    [24, -8, -8, -8],
  );
  assert.equal(
    s.rows.reduce((a, r) => a + r.total, 0),
    0,
  );
  const three = settle({
    seats: 3,
    dealer: 0,
    base: 2,
    winner: 1,
    multiplier: 2,
    wildCounts: [0, 0, 0],
    kongs: [{ seat: 2, concealed: true }],
  });
  assert.deepEqual(
    three.rows.map((r) => r.win),
    [-4, 6, -2],
  );
  assert.deepEqual(
    three.rows.map((r) => r.kong),
    [-2, -2, 4],
  );
  const draw = settle({
    seats: 3,
    dealer: 0,
    base: 4,
    winner: null,
    multiplier: 0,
    wildCounts: [1, 0, 0],
    kongs: [{ seat: 2, concealed: true }],
  });
  assert.deepEqual(
    draw.rows.map((r) => r.total),
    [2, -1, -1],
  );
});
test("dealer progression on win/draw and three consecutive hands", () => {
  assert.deepEqual(nextDealer(0, 2, 1, 0, 3), {
    dealer: 0,
    base: 4,
    streak: 2,
    rotated: false,
  });
  assert.deepEqual(nextDealer(0, 4, 2, null, 3), {
    dealer: 0,
    base: 6,
    streak: 3,
    rotated: false,
  });
  assert.deepEqual(nextDealer(0, 6, 3, 0, 3), {
    dealer: 1,
    base: 2,
    streak: 1,
    rotated: true,
  });
  assert.equal(nextDealer(2, 2, 1, 0, 3).dealer, 0);
});
