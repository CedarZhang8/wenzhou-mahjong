// Isolated, deterministic browser acceptance only. Never imported by the application.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store";
import { RoomService } from "../server/rooms";
import { hashManifest } from "../server/fairness";
import { startGame } from "../shared/game";
import { createApp } from "../server/app";
export async function fixture(kind: "claims" | "win") {
  const path = mkdtempSync(join(tmpdir(), "mj-browser-fixture-")),
    db = join(path, "test.db"),
    store = new Store(db),
    service = new RoomService(store);
  const tokens = Array.from({ length: 3 }, (_, i) =>
    (i + 11).toString(16).padStart(64, "0"),
  );
  const first = service.create("庄家", 3, tokens[0], "wenzhou"),
    code = service.view(first).code;
  const sessions = [
    first,
    service.join(code, "下家", tokens[1]),
    service.join(code, "对家", tokens[2]),
  ];
  sessions.forEach((s, i) => service.attach(s, "fixture" + i));
  const send = (s: any, type: string) =>
    service.command(s, {
      type,
      requestId: crypto.randomUUID(),
      roundId: service.view(s).roundId,
    } as any);
  sessions.forEach((s) => send(s, "ready"));
  sessions.forEach((s) => send(s, "seatRoll"));
  const r = store.loadAll()[0] as any,
    m = r.round.manifest;
  const desired =
    kind === "win"
      ? ["m1 m1 m2 m2 m3 m3 p1 p1 p2 p2 s1 s1 s2 s2 z1 z1 z4"]
      : [
          "m2 m4 m5 m6 p4 p5 p6 s4 s5 s6 z1 z2 z3 z4 p7 s7 m7",
          "m1 m3 m4 m7 p1 p4 p7 s1 s4 s7 z1 z1 z2 z2 z3 z4",
          "m2 m2 m5 m8 p2 p5 p8 s2 s5 s8 z1 z2 z3 z3 z4 z4",
        ];
  const template = startGame(m),
    reserved = new Set<number>();
  const set = (position: number, kind: string) => {
    const index = m.wall.findIndex(
      (t: any, i: number) => !reserved.has(i) && t.kind === kind,
    );
    if (index < 0) throw Error("invalid test fixture");
    [m.wall[index], m.wall[position]] = [m.wall[position], m.wall[index]];
    reserved.add(position);
  };
  set(template.indicator.position, "p9");
  desired.forEach((hand, seat) =>
    hand
      .split(" ")
      .forEach((k, i) =>
        set(template.events.filter((e) => e.seat === seat)[i].position, k),
      ),
  );
  r.round.commitment = hashManifest(m);
  r.round.acks = [];
  r.players.forEach((p: any) => (p.connection = null));
  r.allOfflineSince = Date.now();
  store.save(r);
  store.close();
  const app = await createApp({ dbPath: db, port: 0, host: "127.0.0.1" });
  return {
    url: `http://127.0.0.1:${app.port}`,
    code,
    tokens: r.players.map(
      (p: any) => tokens[sessions.findIndex((s) => s.playerId === p.id)],
    ) as string[],
    async close() {
      await app.close();
      rmSync(path, { recursive: true, force: true });
    },
  };
}
