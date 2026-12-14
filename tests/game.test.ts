import { test } from "node:test";
import assert from "node:assert/strict";
import {
  startGame,
  act,
  availableActions,
  resolveResponses,
} from "../shared/game.js";
import { makeManifest, prepareMaterial } from "../server/fairness.js";
import type { Tile } from "../shared/protocol.js";
const tiles = (s: string, p = "t"): Tile[] =>
  s.split(" ").map((kind, i) => ({ id: p + i, kind }));
function setup(n = 3) {
  const m = makeManifest(
    "test",
    Array.from({ length: n }, (_, i) => "p" + i),
    prepareMaterial(),
    { dealer: 0, base: 2 },
  );
  const g = startGame(m);
  return { m, g };
}
function pass(x: ReturnType<typeof setup>) {
  for (let seat = 0; seat < x.g.hands.length; seat++)
    if (availableActions(x.g, seat).some((o) => o.id === "pass"))
      act(x.g, x.m, seat, { type: "choose", optionId: "pass" });
  resolveResponses(x.g, x.m);
}
test("immutable wall; indicator reserved; initial deal and turn draw from committed positions", () => {
  const x = setup();
  const before = JSON.stringify(x.m);
  assert.equal(x.g.hands[0].length, 17);
  assert.equal(x.g.hands[1].length, 16);
  assert.equal(
    x.g.indicator.position,
    (x.g.cut + 128 - (x.m.luckyDice![0] + x.m.luckyDice![1]) * 2) % 128,
  );
  act(x.g, x.m, 0, { type: "discard", tileId: x.g.hands[0][0].id });
  pass(x);
  assert.equal(x.g.turn, 1);
  assert.equal(x.g.hands[1].length, 17);
  assert.equal(JSON.stringify(x.m), before);
  assert.ok(!x.g.events.some((e) => e.position === x.g.indicator.position));
});
test("pung outranks chow independent of response order, no extra draw after claim", () => {
  const x = setup();
  x.g.wild = "z4";
  x.g.hands[0] = tiles("m2 m1");
  x.g.hands[1] = tiles("m1 m3 p4", "b");
  x.g.hands[2] = tiles("m2 m2 p5", "c");
  act(x.g, x.m, 0, { type: "discard", tileId: "t0" });
  const a = availableActions(x.g, 1).find((o) => o.type === "chow")!,
    b = availableActions(x.g, 2).find((o) => o.type === "pung")!;
  assert.ok(a && b);
  assert.ok(!availableActions(x.g, 2).some((o) => o.type === "chow"));
  const drawn = x.g.events.length;
  act(x.g, x.m, 1, { type: "choose", optionId: a.id });
  act(x.g, x.m, 2, { type: "choose", optionId: b.id });
  resolveResponses(x.g, x.m);
  assert.equal(x.g.turn, 2);
  assert.equal(x.g.melds[2][0].type, "pung");
  assert.equal(x.g.discards.length, 0);
  assert.equal(x.g.events.length, drawn);
  assert.throws(() => act(x.g, x.m, 1, { type: "choose", optionId: a.id }));
});
test("nearest-seat win beats pung and later-seat win regardless arrival", () => {
  const x = setup(4);
  x.g.wild = "p9";
  x.g.hands[0] = tiles("z2 m1");
  const wait = "m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1 z1 z1 z2";
  x.g.hands[1] = tiles(wait, "b");
  x.g.hands[2] = tiles(wait, "c");
  x.g.hands[3] = tiles("z2 z2 p1", "d");
  act(x.g, x.m, 0, { type: "discard", tileId: "t0" });
  act(x.g, x.m, 2, { type: "choose", optionId: "win" });
  act(x.g, x.m, 3, {
    type: "choose",
    optionId: availableActions(x.g, 3).find((o) => o.type === "pung")!.id,
  });
  act(x.g, x.m, 1, { type: "choose", optionId: "win" });
  resolveResponses(x.g, x.m);
  assert.equal(x.g.settlement?.winner, 1);
  assert.equal(x.g.phase, "ended");
  assert.equal(
    x.g.settlement?.rows.reduce((a, r) => a + r.total, 0),
    0,
  );
});
test("concealed kong consumes tail, added kong can be robbed without creating kong score", () => {
  const x = setup();
  x.g.wild = "p9";
  x.g.hands[0] = tiles("m1 m1 m1 m1 p1 p2 p3 s1 s2 s3 z1 z1 z1 z2 z2 m4 m5");
  const kong = availableActions(x.g, 0).find(
    (o) => o.type === "concealedKong",
  )!;
  assert.ok(kong);
  act(x.g, x.m, 0, { type: "choose", optionId: kong.id });
  assert.equal(x.g.events.at(-1)?.type, "replacement");
  assert.equal(x.g.melds[0][0].concealed, true);
  assert.equal(x.g.hands[0].length, 14);
  const y = setup();
  y.g.wild = "p9";
  y.g.melds[0] = [
    { type: "pung", tiles: tiles("z2 z2 z2", "k"), from: 2, concealed: false },
  ];
  y.g.hands[0] = tiles("z2 m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1");
  y.g.hands[1] = tiles("m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1 z1 z1 z2", "b");
  const add = availableActions(y.g, 0).find((o) => o.type === "addedKong")!;
  act(y.g, y.m, 0, { type: "choose", optionId: add.id });
  assert.equal(y.g.pending?.kind, "robKong");
  act(y.g, y.m, 1, { type: "choose", optionId: "win" });
  if (availableActions(y.g, 2).some((o) => o.id === "pass"))
    act(y.g, y.m, 2, { type: "choose", optionId: "pass" });
  resolveResponses(y.g, y.m);
  assert.equal(y.g.settlement?.winner, 1);
  assert.equal(y.g.melds[0][0].type, "pung");
  assert.equal(y.g.settlement?.rows[0].kong, 0);
});
test("ordinary full round ends at eight; fixed positions never repeat", () => {
  const x = setup();
  let limit = 300;
  while (x.g.phase !== "ended" && limit--) {
    if (x.g.phase === "response") pass(x);
    else
      act(x.g, x.m, x.g.turn, {
        type: "discard",
        tileId: x.g.hands[x.g.turn][0].id,
      });
  }
  assert.ok(limit > 0);
  assert.equal(x.g.events.length, 120);
  assert.equal(x.g.settlement?.winner, null);
  assert.equal(new Set(x.g.events.map((e) => e.position)).size, 120);
});

test("terminal audit replays claims and tail draws and rejects tampering", async () => {
  const { verifyAudit } = await import("../shared/audit.js");
  const { hashManifest } = await import("../server/fairness.js");
  const x = setup();
  while (x.g.phase !== "ended") {
    if (x.g.phase === "response") pass(x);
    else {
      const kong = availableActions(x.g, x.g.turn).find(
        (o) => o.type === "concealedKong",
      );
      act(
        x.g,
        x.m,
        x.g.turn,
        kong
          ? { type: "choose", optionId: kong.id }
          : { type: "discard", tileId: x.g.hands[x.g.turn][0].id },
      );
    }
  }
  const a = {
    status: "exhausted" as const,
    manifest: x.m,
    commitment: hashManifest(x.m),
    cut: x.g.cut,
    events: x.g.events,
    actions: x.g.actions,
  };
  const receipt = { roundId: x.m.roundId, commitment: a.commitment };
  assert.equal((await verifyAudit(a, receipt)).valid, true);
  const bad = structuredClone(a);
  bad.events[70].seat = (bad.events[70].seat + 1) % 3;
  assert.equal((await verifyAudit(bad, receipt)).valid, false);
  const changed = structuredClone(a);
  changed.manifest.luckyDice![0] = (changed.manifest.luckyDice![0] % 6) + 1;
  assert.equal((await verifyAudit(changed, receipt)).valid, false);
});

test("meld choices preserve choice between a wild and its white substitute", () => {
  const x = setup();
  x.g.wild = "m2";
  x.g.hands[0] = tiles("m1 p3");
  x.g.hands[1] = tiles("m2 z7 m3", "b");
  act(x.g, x.m, 0, { type: "discard", tileId: "t0" });
  const chows = availableActions(x.g, 1).filter((o) => o.type === "chow");
  assert.equal(chows.length, 2);
  assert.ok(
    chows.some((o) => o.kinds.includes("z7") && !o.kinds.includes("m2")),
  );
  const y = setup();
  y.g.wild = "m2";
  y.g.hands[0] = tiles("m2 p3");
  y.g.hands[1] = tiles("m2 m2 z7 z7 z7 m3", "b");
  act(y.g, y.m, 0, { type: "discard", tileId: "t0" });
  assert.equal(
    availableActions(y.g, 1).filter((o) => o.type === "pung").length,
    3,
  );
  assert.equal(
    availableActions(y.g, 1).filter((o) => o.type === "kong").length,
    3,
  );
  const z = setup();
  z.g.wild = "m2";
  z.g.hands[0] = tiles("m2 m2 z7 z7 z7 z7");
  assert.equal(
    availableActions(z.g, 0).filter((o) => o.type === "concealedKong").length,
    3,
  );
  z.g.melds[0] = [
    { type: "pung", tiles: tiles("m2 m2 z7", "k"), from: 1, concealed: false },
  ];
  assert.equal(
    availableActions(z.g, 0).filter((o) => o.type === "addedKong").length,
    2,
  );
});
test("audit binds shown indicator position, tile and displayed wild, including continuity", async () => {
  const { observeReceipt } = await import("../shared/receipts.js");
  const { verifyAudit } = await import("../shared/audit.js");
  const { hashManifest } = await import("../server/fairness.js");
  const x = setup();
  const s: any = {
    roundId: x.m.roundId,
    commitment: hashManifest(x.m),
    players: x.m.seats.map((id, seat) => ({ id, seat })),
    myId: "p0",
    hand: [],
    publicTiles: [],
    remaining: 128 - x.g.events.length,
    dice: x.m.dice,
    cut: x.g.cut,
    game: {
      melds: [],
      luckyDice: x.m.luckyDice,
      indicator: x.g.indicator,
      wild: x.g.wild,
    },
  };
  const receipt = observeReceipt(null, s)!;
  const bad = structuredClone(s);
  bad.game.indicator.tile = x.m.wall.find(
    (t) => t.kind !== x.g.wild && !x.g.events.some((e) => e.tileId === t.id),
  )!;
  bad.game.wild = bad.game.indicator.tile.kind;
  const forged = observeReceipt(null, bad)!;
  const audit = {
    status: "abandoned" as const,
    manifest: x.m,
    commitment: s.commitment,
    cut: x.g.cut,
    events: x.g.events,
    actions: x.g.actions,
  };
  assert.equal((await verifyAudit(audit, forged)).valid, false);
  assert.throws(() => observeReceipt(receipt, bad));
  const pos = structuredClone(s);
  pos.game.indicator.position = (pos.game.indicator.position + 1) % 128;
  assert.equal(
    (await verifyAudit(audit, observeReceipt(null, pos))).valid,
    false,
  );
  const name = structuredClone(s);
  name.game.wild = "invalid";
  assert.equal(
    (await verifyAudit(audit, observeReceipt(null, name))).valid,
    false,
  );
});
