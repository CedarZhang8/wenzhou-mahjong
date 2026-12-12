import { test } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createApp } from "../server/app.js";
async function client(url: string) {
  const ws = new WebSocket(url);
  const messages: any[] = [];
  ws.on("message", (d) => messages.push(JSON.parse(d.toString())));
  await new Promise<void>((resolve) => ws.on("open", () => resolve()));
  return {
    ws,
    messages,
    send(msg: any) {
      const snapshot = messages
        .filter((m) => m.type === "snapshot")
        .at(-1)?.snapshot;
      const context = ["create", "join", "resume"].includes(msg.type)
        ? {}
        : {
            roundId: snapshot?.roundId ?? null,
            ...(msg.type === "discard"
              ? { turnIndex: snapshot.turnIndex }
              : {}),
          };
      ws.send(
        JSON.stringify({ requestId: crypto.randomUUID(), ...context, ...msg }),
      );
    },
    async until(fn: (m: any) => boolean) {
      for (let n = 0; n < 150; n++) {
        const m = messages.find(fn);
        if (m) return m;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw Error(
        "Timed out waiting for message: " + JSON.stringify(messages.at(-1)),
      );
    },
  };
}
test("real websocket create/join/private deal/move/reconnect; strict messages and socket replacement", async () => {
  const app = await createApp({
    dbPath: ":memory:",
    port: 0,
    host: "127.0.0.1",
  });
  const url = `ws://127.0.0.1:${app.port}/ws`;
  const clients: Awaited<ReturnType<typeof client>>[] = [];
  try {
    const a = await client(url);
    clients.push(a);
    a.send({ type: "create", name: "甲", capacity: 3, token: "1".repeat(64) });
    const auth = await a.until((m) => m.type === "session");
    for (let i = 2; i <= 3; i++) {
      const c = await client(url);
      clients.push(c);
      c.send({
        type: "join",
        name: `玩家${i}`,
        code: auth.code,
        token: String(i).repeat(64),
      });
      await c.until((m) => m.type === "session");
    }
    clients.forEach((c) => c.send({ type: "ready" }));
    await a.until(
      (m) => m.type === "snapshot" && m.snapshot.phase === "seating",
    );
    clients.forEach((c) => c.send({ type: "seatRoll" }));
    const committed = await a.until(
      (m) => m.type === "snapshot" && m.snapshot.phase === "committed",
    );
    clients.forEach((c) =>
      c.send({ type: "ackCommit", commitment: committed.snapshot.commitment }),
    );
    await a.until((m) => m.type === "snapshot" && m.snapshot.ackCount === 3);
    const dealerId = committed.snapshot.players.find(
      (p: any) => p.seat === 0,
    ).id;
    const dealer = clients.find((c) =>
      c.messages.some((m) => m.type === "session" && m.playerId === dealerId),
    )!;
    dealer.send({ type: "openWall" });
    const views = await Promise.all(
      clients.map((c) =>
        c.until((m) => m.type === "snapshot" && m.snapshot.phase === "playing"),
      ),
    );
    const hand0 = views[0].snapshot.hand[0];
    assert.ok(!JSON.stringify(views[1]).includes(hand0.id));
    a.send({ type: "moveHand", tileId: hand0.id, x: 2, z: 8, angle: 0.2 });
    const reordered = await a.until(
      (m) =>
        m.type === "snapshot" &&
        m.snapshot.version > views[0].snapshot.version &&
        m.snapshot.hand.findIndex((t: any) => t.id === hand0.id) > 0,
    );
    a.send({ type: "moveHand", tileId: hand0.id, x: Infinity, z: 8, angle: 0 });
    await a.until((m) => m.type === "error");
    const newer = await client(url);
    clients.push(newer);
    newer.send({ type: "resume", token: "1".repeat(64) });
    await newer.until((m) => m.type === "session");
    const restored = await newer.until((m) => m.type === "snapshot");
    assert.equal(
      restored.snapshot.hand.find((t: any) => t.id === hand0.id).z,
      8,
    );
    assert.deepEqual(restored.snapshot.hand, reordered.snapshot.hand);
    for (const peer of clients.slice(1, 3)) {
      assert.ok(
        !peer.messages.some(
          (m) => m.snapshot?.version === reordered.snapshot.version,
        ),
        "private order should not trigger other players' snapshots",
      );
    }
    assert.equal(restored.snapshot.commitment, committed.snapshot.commitment);
  } finally {
    clients.forEach((c) => c.ws.terminate());
    await app.close();
  }
});
