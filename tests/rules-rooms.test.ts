import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoomService } from "../server/rooms.js";
import { Store } from "../server/store.js";
import { reorderHand, rowLayout } from "../shared/hand-row.js";
function setup(n: 3 | 4 = 3) {
  let now = 100000;
  const path = mkdtempSync(join(tmpdir(), "mj-rules-"));
  const store = new Store(join(path, "test.db"));
  let service = new RoomService(store, () => now);
  const first = service.create("甲", n, "1".padStart(64, "0"), "wenzhou");
  const sessions = [
    first,
    ...Array.from({ length: n - 1 }, (_, i) =>
      service.join(
        service.view(first).code,
        "友" + i,
        String(i + 2).padStart(64, "0"),
      ),
    ),
  ];
  sessions.forEach((s, i) => service.attach(s, "c" + i));
  const send = (s: any, type: string, data = {}) =>
    service.command(s, {
      type,
      requestId: crypto.randomUUID(),
      roundId: service.view(s).roundId,
      ...(type === "discard" ? { turnIndex: service.view(s).turnIndex } : {}),
      ...(type === "choose"
        ? { revision: service.view(s).game!.revision }
        : {}),
      ...data,
    } as any);
  return {
    get service() {
      return service;
    },
    store,
    sessions,
    send,
    elapse(ms: number) {
      now += ms;
    },
    advance(ms: number) {
      now += ms;
      service.tick();
    },
    restart() {
      service = new RoomService(store, () => now);
    },
    cleanup() {
      store.close();
      rmSync(path, { recursive: true, force: true });
    },
  };
}
function open(x: ReturnType<typeof setup>) {
  x.sessions.forEach((s) => x.send(s, "ready"));
  x.sessions.forEach((s) => x.send(s, "seatRoll"));
  x.sessions.forEach((s) =>
    x.send(s, "ackCommit", { commitment: x.service.view(s).commitment }),
  );
  const dealer = x.sessions.find(
    (s) =>
      x.service.view(s).players.find((p) => p.id === s.playerId)!.seat ===
      x.service.view(s).game!.dealer,
  )!;
  x.send(dealer, "openWall");
  return dealer;
}
test("single row reorders only the dragged tile without sorting faces", () => {
  const hand = ["m9", "m1", "p4", "m2"].map((kind, i) => ({
    kind,
    id: String(i),
    x: 0,
    z: 0,
    angle: 1,
  }));
  rowLayout(hand);
  reorderHand(hand, "0", 0.5);
  assert.deepEqual(
    hand.map((t) => t.id),
    ["1", "2", "0", "3"],
  );
  assert.ok(hand.every((t) => t.z === 8 && t.angle === 0));
});
for (const n of [3, 4] as const)
  test(`${n}-player rules projection, offline response pause and restart retain wall`, () => {
    const x = setup(n);
    try {
      const dealer = open(x);
      const before = x.service.view(dealer);
      assert.ok(before.game?.wild);
      const next = x.sessions.find((s) => s.playerId !== dealer.playerId)!;
      x.service.detach(next, "c" + x.sessions.indexOf(next));
      x.send(dealer, "discard", {
        tileId: before.hand[0].id,
        x: 0,
        z: 0,
        angle: 0,
      });
      const pending = x.service.view(dealer);
      assert.equal(pending.game!.phase, "response");
      assert.equal(pending.paused, true);
      assert.equal(pending.remaining, before.remaining);
      const hidden = x.service.view(next).hand[0];
      assert.ok(!JSON.stringify(pending).includes(hidden.id));
      x.advance(60000);
      assert.equal(x.service.view(dealer).game!.response!.remainingMs, 10000);
      x.restart();
      x.sessions.forEach((s, i) => x.service.attach(s, "b" + i));
      x.advance(10001);
      assert.equal(x.service.view(dealer).game!.phase, "turn");
      assert.equal(x.service.view(dealer).remaining, before.remaining - 1);
      assert.equal(x.service.view(dealer).commitment, before.commitment);
      assert.equal(x.service.view(dealer).game!.revision >= 2, true);
    } finally {
      x.cleanup();
    }
  });
test("full draw settles once, increments base, next round retains total and single-row hand order", () => {
  const x = setup();
  try {
    const dealer = open(x);
    while (x.service.view(dealer).phase === "playing") {
      const state = x.service.view(dealer);
      if (state.game!.phase === "response") {
        for (const s of x.sessions)
          if (x.service.view(s).game!.options.some((o) => o.type === "pass"))
            x.send(s, "choose", { optionId: "pass" });
      } else {
        const s = x.sessions.find((s) => s.playerId === state.turnId)!;
        const view = x.service.view(s);
        x.send(s, "discard", { tileId: view.hand[0].id, x: 0, z: 0, angle: 0 });
      }
    }
    const end = x.service.view(dealer);
    assert.equal(end.remaining, 8);
    assert.ok(end.game!.settlement);
    assert.equal(
      end.game!.totals.reduce((a, b) => a + b, 0),
      0,
    );
    const total = end.game!.totals;
    x.service.attach(dealer, "again");
    assert.deepEqual(x.service.view(dealer).game!.totals, total);
    x.sessions.forEach((s) => x.send(s, "ready"));
    const next = x.service.view(dealer);
    assert.equal(next.game!.base, 4);
    assert.equal(next.game!.dealer, end.game!.dealer);
    assert.deepEqual(next.game!.totals, total);
  } finally {
    x.cleanup();
  }
});

test("simultaneous claims share a window revision; winner and ledger persist exactly once", () => {
  const x = setup();
  try {
    open(x);
    const raw = x.store.loadAll()[0] as any;
    const g = raw.round.game;
    g.wild = "p9";
    g.hands[0] = ["z2", "m1"].map((kind, i) => ({ kind, id: "source" + i }));
    const wait = "m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1 z1 z1 z2".split(" ");
    g.hands[1] = wait.map((kind, i) => ({ kind, id: "b" + i }));
    g.hands[2] = wait.map((kind, i) => ({ kind, id: "c" + i }));
    raw.players.forEach((p: any, i: number) => {
      p.hand = g.hands[i].map((t: any, j: number) => ({
        ...t,
        x: j * 0.94,
        z: 8,
        angle: 0,
      }));
    });
    x.store.save(raw);
    x.restart();
    x.sessions.forEach((s, i) => x.service.attach(s, "r" + i));
    const seats = x.sessions
      .slice()
      .sort(
        (a, b) =>
          x.service.view(a).players.find((p) => p.id === a.playerId)!.seat -
          x.service.view(b).players.find((p) => p.id === b.playerId)!.seat,
      );
    x.send(seats[0], "discard", { tileId: "source0", x: 0, z: 0, angle: 0 });
    const revision = x.service.view(seats[1]).game!.revision;
    x.send(seats[2], "choose", { optionId: "win", revision });
    x.send(seats[1], "choose", { optionId: "win", revision });
    const view = x.service.view(seats[0]);
    assert.equal(view.game!.settlement!.winner, 1);
    assert.equal(view.phase, "exhausted");
    const total = view.game!.totals;
    x.restart();
    assert.deepEqual(x.service.view(seats[0]).game!.totals, total);
    assert.throws(() =>
      x.send(seats[1], "choose", { optionId: "win", revision }),
    );
  } finally {
    x.cleanup();
  }
});
test("failed rules-state save rolls back pending action and no settlement leaks", () => {
  const x = setup();
  try {
    const s = open(x),
      before = x.service.view(s);
    const save = x.store.save.bind(x.store);
    x.store.save = () => {
      throw Error("disk failure");
    };
    assert.throws(() =>
      x.send(s, "discard", { tileId: before.hand[0].id, x: 0, z: 0, angle: 0 }),
    );
    x.store.save = save;
    assert.deepEqual(x.service.view(s), before);
    assert.throws(() =>
      x.service.audit(before.roundId!, "1".padStart(64, "0")),
    );
  } finally {
    x.cleanup();
  }
});

test("legacy free-layout room migrates to a row preserving left-to-right order and wall", () => {
  const x = setup();
  try {
    const s = open(x),
      raw = x.store.loadAll()[0] as any;
    delete raw.handRow;
    const player = raw.players.find((p: any) => p.id === s.playerId);
    player.hand.reverse();
    player.hand.forEach((t: any, i: number) => {
      t.x = i;
      t.z = 7;
      t.angle = 0.3;
    });
    const ids = player.hand.map((t: any) => t.id),
      commitment = raw.round.commitment;
    x.store.save(raw);
    x.restart();
    const restored = x.service.view(s);
    assert.deepEqual(
      restored.hand.map((t) => t.id),
      ids,
    );
    assert.ok(restored.hand.every((t) => t.z === 8 && t.angle === 0));
    assert.equal(restored.commitment, commitment);
  } finally {
    x.cleanup();
  }
});

test("expired response cannot overturn an on-time win before the timer tick", () => {
  const x = setup();
  try {
    open(x);
    const raw = x.store.loadAll()[0] as any,
      g = raw.round.game;
    g.wild = "p9";
    g.hands[0] = ["z2", "m1"].map((kind, i) => ({ kind, id: "source" + i }));
    const wait = "m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1 z1 z1 z2".split(" ");
    g.hands[1] = wait.map((kind, i) => ({ kind, id: "b" + i }));
    g.hands[2] = wait.map((kind, i) => ({ kind, id: "c" + i }));
    raw.players.forEach(
      (p: any, i: number) =>
        (p.hand = g.hands[i].map((t: any, j: number) => ({
          ...t,
          x: j * 0.94,
          z: 8,
          angle: 0,
        }))),
    );
    x.store.save(raw);
    x.restart();
    x.sessions.forEach((s, i) => x.service.attach(s, "r" + i));
    const seats = x.sessions
      .slice()
      .sort(
        (a, b) =>
          x.service.view(a).players.find((p) => p.id === a.playerId)!.seat -
          x.service.view(b).players.find((p) => p.id === b.playerId)!.seat,
      );
    x.send(seats[0], "discard", { tileId: "source0", x: 0, z: 0, angle: 0 });
    x.elapse(5000);
    x.send(seats[2], "choose", { optionId: "win" });
    x.elapse(5001);
    assert.throws(() => x.send(seats[1], "choose", { optionId: "win" }));
    assert.equal(x.service.view(seats[0]).game!.settlement!.winner, 2);
  } finally {
    x.cleanup();
  }
});
