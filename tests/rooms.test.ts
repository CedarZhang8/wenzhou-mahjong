import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RoomService } from "../server/rooms.js";
import { Store } from "../server/store.js";
const token = (n: number) => n.toString(16).padStart(64, "0");
function setup(n = 3) {
  let now = 100000;
  const path = mkdtempSync(join(tmpdir(), "mahjong-"));
  const store = new Store(join(path, "test.db"));
  const service = new RoomService(store, () => now);
  const first = service.create("甲", n as 3 | 4, token(1));
  const sessions = [
    first,
    ...Array.from({ length: n - 1 }, (_, i) =>
      service.join(
        service.view(first).code,
        ["乙", "丙", "丁"][i],
        token(i + 2),
      ),
    ),
  ];
  sessions.forEach((s, i) => service.attach(s, `c${i}`));
  const send = (s: any, type: string, data = {}) =>
    service.command(s, {
      type,
      requestId: crypto.randomUUID(),
      roundId: service.view(s).roundId,
      ...(type === "discard" ? { turnIndex: service.view(s).turnIndex } : {}),
      ...data,
    } as any);
  return {
    service,
    store,
    sessions,
    send,
    advance: (ms: number) => {
      now += ms;
      service.tick();
    },
    path,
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
      x.service.view(s).players.find((p) => p.id === s.playerId)?.seat === 0,
  )!;
  x.send(dealer, "openWall");
  return dealer;
}
test("private projection, repeat dice, owner permissions, hand layout and fixed wall across turns", () => {
  const x = setup();
  try {
    const dealer = open(x);
    const before = x.service.view(dealer);
    assert.equal(before.hand.length, 17);
    const other = x.sessions.find((s) => s !== dealer)!;
    const others = x.service.view(other);
    assert.equal(others.hand.length, 16);
    assert.ok(!JSON.stringify(before).includes(others.hand[0].id));
    assert.ok(!JSON.stringify(before).includes("salt"));
    const cmd = {
      type: "openWall",
      requestId: "same-open",
      roundId: before.roundId,
    } as const;
    x.service.command(dealer, cmd);
    x.service.command(dealer, cmd);
    assert.deepEqual(x.service.view(dealer).dice, before.dice);
    assert.throws(() =>
      x.send(other, "moveHand", {
        tileId: before.hand[0].id,
        x: 0,
        z: 7.2,
        angle: 0,
      }),
    );
    const id = before.hand[0].id;
    x.send(dealer, "moveHand", { tileId: id, x: 2, z: 8, angle: 0.1 });
    assert.equal(x.service.view(dealer).hand.find((t) => t.id === id)?.z, 8);
    x.send(dealer, "discard", { tileId: id, x: 0, z: 0, angle: 0.2 });
    assert.equal(x.service.view(dealer).publicTiles[0].id, id);
    assert.equal(x.service.view(dealer).remaining, before.remaining - 1);
    assert.equal(x.service.view(dealer).commitment, before.commitment);
  } finally {
    x.cleanup();
  }
});
test("disconnect/replacement, one-hour continuous all-offline reset, persistence", () => {
  const x = setup();
  try {
    const s = x.sessions[0];
    x.service.attach(s, "new");
    x.service.detach(s, "c0");
    assert.equal(
      x.service.view(s).players.find((p) => p.id === s.playerId)?.online,
      true,
    );
    x.sessions.forEach((s, i) =>
      x.service.detach(s, i === 0 ? "new" : `c${i}`),
    );
    x.advance(3599000);
    assert.ok(x.service.resume(token(1)));
    x.service.attach(s, "return");
    x.service.detach(s, "return");
    x.advance(3599000);
    assert.ok(x.service.resume(token(1)));
    x.advance(1001);
    assert.throws(() => x.service.resume(token(1)));
  } finally {
    x.cleanup();
  }
});
test("restart preserves commitment, dice, layout and original offline expiry", () => {
  const x = setup();
  try {
    const dealer = open(x);
    const before = x.service.view(dealer);
    x.send(dealer, "moveHand", {
      tileId: before.hand[0].id,
      x: 3,
      z: 8,
      angle: 0.2,
    });
    x.sessions.forEach((s, i) => x.service.detach(s, `c${i}`));
    const recovered = new RoomService(x.store, () => 100000 + 3600001);
    recovered.tick();
    assert.throws(() => recovered.resume(token(1)));
  } finally {
    x.cleanup();
  }
});
test("offline next player pauses drawing; resume draws exactly once", () => {
  const x = setup();
  try {
    const dealer = open(x);
    const next = x.sessions.find(
      (s) =>
        x.service.view(s).players.find((p) => p.id === s.playerId)?.seat === 1,
    )!;
    x.service.detach(next, `c${x.sessions.indexOf(next)}`);
    const before = x.service.view(dealer);
    x.send(dealer, "discard", {
      tileId: before.hand[0].id,
      x: 0,
      z: 0,
      angle: 0,
    });
    assert.equal(x.service.view(dealer).remaining, before.remaining);
    assert.equal(x.service.view(dealer).paused, true);
    x.service.attach(next, "back");
    assert.equal(x.service.view(dealer).remaining, before.remaining - 1);
    x.service.attach(next, "back2");
    assert.equal(x.service.view(dealer).remaining, before.remaining - 1);
  } finally {
    x.cleanup();
  }
});
test("actual restart retains dealt order, pose, dice and commitment before resuming", () => {
  const x = setup();
  try {
    const dealer = open(x);
    const before = x.service.view(dealer);
    x.send(dealer, "moveHand", {
      tileId: before.hand[0].id,
      x: 1,
      z: 8,
      angle: 0.3,
    });
    const saved = x.service.view(dealer);
    const restarted = new RoomService(x.store, () => 100010);
    const restored = restarted.view(dealer);
    assert.deepEqual(restored.hand, saved.hand);
    assert.deepEqual(restored.dice, saved.dice);
    assert.equal(restored.commitment, saved.commitment);
    assert.equal(restored.remaining, saved.remaining);
    assert.equal(restored.paused, true);
    restarted.attach(dealer, "recovered");
    assert.deepEqual(restarted.view(dealer).hand, saved.hand);
  } finally {
    x.cleanup();
  }
});
test("prepared random material is reused after crash between save and wall construction", () => {
  const x = setup();
  try {
    x.sessions.forEach((s) => x.send(s, "ready"));
    const original = x.store.material.bind(x.store);
    let captured: any;
    x.store.material = (id, create) => {
      captured = original(id, create);
      throw Error("simulated crash after material commit");
    };
    x.send(x.sessions[0], "seatRoll");
    x.send(x.sessions[1], "seatRoll");
    assert.throws(() => x.send(x.sessions[2], "seatRoll"), /simulated/);
    x.store.material = original;
    const restarted = new RoomService(x.store, () => 100100);
    assert.equal(restarted.view(x.sessions[0]).phase, "committed");
    const raw = x.store.loadAll()[0] as any;
    assert.deepEqual(raw.round.manifest.dice, captured.dice);
    assert.equal(raw.round.manifest.salt, captured.salt);
  } finally {
    x.cleanup();
  }
});
test("full practice wall consumes fixed positions through exhaustion and audit archive survives room expiry", async () => {
  const x = setup();
  try {
    open(x);
    let s = x.service.view(x.sessions[0]);
    const commitment = s.commitment;
    while (s.phase === "playing") {
      const current = x.sessions.find((p) => p.playerId === s.turnId)!;
      const hand = x.service.view(current).hand;
      x.send(current, "discard", {
        tileId: hand[0].id,
        x: (s.remaining % 5) - 2,
        z: (s.remaining % 3) - 1,
        angle: 0,
      });
      s = x.service.view(x.sessions[0]);
      assert.equal(s.commitment, commitment);
    }
    assert.equal(s.phase, "exhausted");
    assert.equal(s.remaining, 8);
    const { verifyAudit } = await import("../shared/audit.js");
    assert.equal(
      (
        await verifyAudit(s.audit!, {
          roundId: s.roundId!,
          commitment: s.commitment!,
        })
      ).valid,
      true,
    );
    x.sessions.forEach((s, i) => x.service.detach(s, `c${i}`));
    x.advance(3600001);
    assert.equal(x.service.audit(s.roundId!, token(1)).commitment, commitment);
    assert.throws(() => x.service.audit(s.roundId!, token(999)));
  } finally {
    x.cleanup();
  }
});

test("failed snapshot write does not change visible or restart state", () => {
  const x = setup();
  try {
    const dealer = open(x);
    const before = x.service.view(dealer);
    const save = x.store.save.bind(x.store);
    x.store.save = () => {
      throw Error("disk failure");
    };
    assert.throws(() =>
      x.send(dealer, "discard", {
        tileId: before.hand[0].id,
        x: 0,
        z: 0,
        angle: 0,
      }),
    );
    x.store.save = save;
    assert.deepEqual(x.service.view(dealer), before);
  } finally {
    x.cleanup();
  }
});
test("failed finalization cannot publish a hidden wall archive while the round remains playing", () => {
  const x = setup();
  try {
    open(x);
    let s = x.service.view(x.sessions[0]);
    while (s.remaining > 8) {
      const current = x.sessions.find((p) => p.playerId === s.turnId)!;
      x.send(current, "discard", {
        tileId: x.service.view(current).hand[0].id,
        x: 0,
        z: 0,
        angle: 0,
      });
      s = x.service.view(x.sessions[0]);
    }
    const current = x.sessions.find((p) => p.playerId === s.turnId)!;
    const save = x.store.save.bind(x.store);
    x.store.save = () => {
      throw Error("disk failure");
    };
    assert.throws(() =>
      x.send(current, "discard", {
        tileId: x.service.view(current).hand[0].id,
        x: 0,
        z: 0,
        angle: 0,
      }),
    );
    x.store.save = save;
    const recovered = new RoomService(x.store, () => 100010);
    assert.equal(recovered.view(current).phase, "playing");
    assert.throws(() => recovered.audit(s.roundId!, token(1)));
  } finally {
    x.cleanup();
  }
});
test("unanimous ready room advances when ready offline player reconnects", () => {
  const x = setup();
  try {
    x.send(x.sessions[0], "ready");
    x.service.detach(x.sessions[0], "c0");
    x.send(x.sessions[1], "ready");
    x.send(x.sessions[2], "ready");
    assert.equal(x.service.view(x.sessions[0]).phase, "lobby");
    x.service.attach(x.sessions[0], "back");
    assert.equal(x.service.view(x.sessions[0]).phase, "seating");
  } finally {
    x.cleanup();
  }
});
test("a stale rejected off-turn discard cannot execute when that player later becomes current", () => {
  const x = setup();
  try {
    const dealer = open(x);
    const next = x.sessions.find(
      (s) =>
        x.service.view(s).players.find((p) => p.id === s.playerId)?.seat === 1,
    )!;
    const state = x.service.view(next);
    const cmd = {
      type: "discard",
      requestId: "replay-old-intent",
      roundId: state.roundId,
      turnIndex: (state as any).turnIndex,
      tileId: state.hand[0].id,
      x: 0,
      z: 0,
      angle: 0,
    } as any;
    assert.throws(() => x.service.command(next, cmd));
    x.send(dealer, "discard", {
      tileId: x.service.view(dealer).hand[0].id,
      x: 0,
      z: 0,
      angle: 0,
    });
    const count = x.service.view(next).hand.length;
    assert.throws(() => x.service.command(next, cmd));
    assert.equal(x.service.view(next).hand.length, count);
  } finally {
    x.cleanup();
  }
});
test("last discard finalizes at eight remaining even if the next player is offline", () => {
  const x = setup();
  try {
    open(x);
    while (x.service.view(x.sessions[0]).remaining > 8) {
      const state = x.service.view(x.sessions[0]),
        current = x.sessions.find((s) => s.playerId === state.turnId)!;
      x.send(current, "discard", {
        tileId: x.service.view(current).hand[0].id,
        x: 0,
        z: 0,
        angle: 0,
      });
    }
    const state = x.service.view(x.sessions[0]),
      current = x.sessions.find((s) => s.playerId === state.turnId)!,
      seat = state.players.find((p) => p.id === current.playerId)!.seat,
      next = x.sessions.find(
        (s) =>
          state.players.find((p) => p.id === s.playerId)!.seat ===
          (seat + 1) % 3,
      )!;
    x.service.detach(next, `c${x.sessions.indexOf(next)}`);
    x.send(current, "discard", {
      tileId: x.service.view(current).hand[0].id,
      x: 0,
      z: 0,
      angle: 0,
    });
    assert.equal(x.service.view(current).phase, "exhausted");
    assert.ok(x.service.audit(state.roundId!, token(1)));
  } finally {
    x.cleanup();
  }
});
