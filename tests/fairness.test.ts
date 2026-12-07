import { test } from "node:test";
import assert from "node:assert/strict";
import {
  prepareMaterial,
  buildWall,
  makeManifest,
  hashManifest,
  cutOffset,
  deal,
} from "../server/fairness.js";
import { verifyAudit } from "../shared/audit.js";

test("128 distinct physical tiles, four each, no red/green dragons; rebuilding never resamples", () => {
  const m = prepareMaterial();
  const wall = buildWall(m);
  assert.equal(wall.length, 128);
  assert.equal(new Set(wall.map((t) => t.id)).size, 128);
  const counts = new Map();
  wall.forEach((t) => counts.set(t.kind, (counts.get(t.kind) || 0) + 1));
  assert.equal(counts.size, 32);
  assert.ok([...counts.values()].every((n) => n === 4));
  assert.equal(counts.has("z5"), false);
  assert.equal(counts.has("z6"), false);
  assert.deepEqual(buildWall(m), wall);
});
for (const n of [3, 4])
  test(`${n} players deal sequentially from dice cut, dealer17 others16, immutable wall`, () => {
    const m = prepareMaterial();
    const wall = buildWall(m);
    const before = JSON.stringify(wall);
    const cut = cutOffset(m.dice, 0, wall.length);
    const result = deal(wall, cut, n);
    assert.deepEqual(
      result.hands.map((h) => h.length),
      [17, ...Array(n - 1).fill(16)],
    );
    assert.equal(result.events.length, n * 16 + 1);
    result.events.forEach((e, i) =>
      assert.equal(e.tileId, wall[(cut + i) % 128].id),
    );
    assert.equal(JSON.stringify(wall), before);
    assert.equal(
      new Set(result.hands.flat().map((t) => t.id)).size,
      n * 16 + 1,
    );
  });
test("audit binds wall AND dice; changed card, salt, cut or draw event fails", async () => {
  const m = prepareMaterial();
  const manifest = makeManifest("round-test", ["a", "b", "c"], m);
  const hash = hashManifest(manifest);
  const cut = cutOffset(m.dice, 0, 128);
  const result = deal(manifest.wall, cut, 3);
  const audit = {
    manifest,
    commitment: hash,
    cut,
    events: result.events,
    status: "abandoned" as const,
  };
  assert.equal(
    (
      await verifyAudit(audit, {
        roundId: manifest.roundId,
        commitment: hashManifest(manifest),
      })
    ).valid,
    true,
  );
  for (const change of [
    (a: any) => (a.manifest.dice[0] = (a.manifest.dice[0] % 6) + 1),
    (a: any) => (a.manifest.salt += "x"),
    (a: any) => a.cut++,
    (a: any) => (a.events[0].tileId = a.events[1].tileId),
  ]) {
    const copy = structuredClone(audit);
    change(copy);
    assert.equal(
      (await verifyAudit(copy, { roundId: manifest.roundId, commitment: hash }))
        .valid,
      false,
    );
  }
});
test("all dice outcomes produce valid upper-layer cut in a fixed four-sided wall", () => {
  for (let a = 1; a <= 6; a++)
    for (let b = 1; b <= 6; b++)
      for (let seat = 0; seat < 4; seat++) {
        const offset = cutOffset([a, b], seat, 128);
        assert.ok(offset >= 0 && offset < 128);
        assert.equal(offset % 2, 0);
      }
});

test("a terminal practice audit cannot hide draws by truncating its event list", async () => {
  const m = prepareMaterial(),
    manifest = makeManifest("terminal", ["a", "b", "c"], m);
  const cut = cutOffset(m.dice, 0, 128);
  const { events } = deal(manifest.wall, cut, 3);
  const audit = {
    manifest,
    commitment: hashManifest(manifest),
    cut,
    events,
    status: "exhausted" as const,
  };
  assert.equal(
    (
      await verifyAudit(audit, {
        roundId: manifest.roundId,
        commitment: hashManifest(manifest),
      })
    ).valid,
    false,
  );
});
test("an abandoned, never-opened wall can still be audited without exposing it mid-round", async () => {
  const m = prepareMaterial(),
    manifest = makeManifest("abandoned", ["a", "b", "c"], m);
  const cut = cutOffset(m.dice, 0, 128);
  const audit = {
    manifest,
    commitment: hashManifest(manifest),
    cut,
    events: [],
    status: "abandoned" as const,
  };
  assert.equal(
    (
      await verifyAudit(audit, {
        roundId: manifest.roundId,
        commitment: hashManifest(manifest),
      })
    ).valid,
    true,
  );
});
test("an internally valid replacement audit fails against the original pinned receipt", async () => {
  const a = makeManifest("original", ["a", "b", "c"], prepareMaterial()),
    b = makeManifest("replacement", ["a", "b", "c"], prepareMaterial());
  const cut = cutOffset(b.dice, 0, 128);
  const audit = {
    manifest: b,
    commitment: hashManifest(b),
    cut,
    events: deal(b.wall, cut, 3).events,
    status: "abandoned" as const,
  };
  assert.equal(
    (
      await verifyAudit(audit, {
        roundId: a.roundId,
        commitment: hashManifest(a),
      } as any)
    ).valid,
    false,
  );
});
test("audit checks saved observed cards, seats, dice and minimum draw count", async () => {
  const manifest = makeManifest("observed", ["a", "b", "c"], prepareMaterial()),
    commitment = hashManifest(manifest),
    cut = cutOffset(manifest.dice, 0, 128),
    { events, hands } = deal(manifest.wall, cut, 3);
  const audit = {
    manifest,
    commitment,
    cut,
    events,
    status: "abandoned" as const,
  };
  const receipt = {
    roundId: manifest.roundId,
    commitment,
    seats: manifest.seats,
    dice: manifest.dice,
    cut,
    drawn: 49,
    observed: hands[0].map((t) => ({ ...t, ownerId: "a" })),
  };
  assert.equal((await verifyAudit(audit, receipt)).valid, true);
  for (const change of [
    (r: any) => (r.observed[0].kind = "wrong"),
    (r: any) => (r.observed[0].ownerId = "b"),
    (r: any) => r.drawn++,
    (r: any) => r.seats.reverse(),
    (r: any) => r.cut++,
  ]) {
    const bad = structuredClone(receipt);
    change(bad);
    assert.equal((await verifyAudit(audit, bad)).valid, false);
  }
  assert.equal((await verifyAudit(audit, null)).valid, false);
});
