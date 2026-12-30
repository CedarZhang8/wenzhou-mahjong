// Isolated, deterministic browser acceptance only. Never imported by the application.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../server/store";
import { RoomService } from "../server/rooms";
import { hashManifest } from "../server/fairness";
import { startGame } from "../shared/game";
import { createApp } from "../server/app";
export async function fixture(kind: "claims" | "win" | "discard" | "rob") {
  const path = mkdtempSync(join(tmpdir(), "mj-browser-fixture-")),
    db = join(path, "test.db"),
    store = new Store(db),
    service = new RoomService(store);
  const capacity = kind === "discard" || kind === "rob" ? 4 : 3;
  const tokens = Array.from({ length: capacity }, (_, i) =>
    (i + 11).toString(16).padStart(64, "0"),
  );
  const first = service.create("庄家", capacity, tokens[0], "wenzhou"),
    code = service.view(first).code;
  const sessions = [
    first,
    service.join(code, "下家", tokens[1]),
    service.join(code, "对家", tokens[2]),
  ];
  if (capacity === 4) sessions.push(service.join(code, "上家", tokens[3]));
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
    capacity === 4
      ? [
          "s3 m1 m3 m4 m7 p1 p4 p7 s1 s4 s7 z1 z1 z2 z2 z3 z4",
          "s3 s3 s3 m9 m9 p8 p8 s6 s6 z3 p1 p4 m2 m3 s5 z2",
          "m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 z4 z4 z4 z3 z3",
        ]
      : kind === "win"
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
  const ordered = sessions
    .slice()
    .sort((a, b) => m.seats.indexOf(a.playerId) - m.seats.indexOf(b.playerId));
  const view = (i: number) => app.service.view(ordered[i]);
  const perform = (i: number, action: Record<string, unknown>) =>
    app.service.command(ordered[i], {
      requestId: crypto.randomUUID(),
      roundId: m.roundId,
      ...action,
    } as import("../shared/protocol").Command);
  let claimedId = "";
  if (capacity === 4) {
    ordered.forEach((session, i) => app.service.attach(session, "setup" + i));
    ordered.forEach((_, i) =>
      perform(i, { type: "ackCommit", commitment: r.round.commitment }),
    );
    perform(0, { type: "openWall" });
    const respond = (i: number, optionId: string) =>
      perform(i, {
        type: "choose",
        revision: view(i).game!.revision,
        optionId,
      });
    const passOthers = () =>
      ordered.forEach((_, i) => {
        if (view(i).game?.options.some((o) => o.type === "pass"))
          respond(i, "pass");
      });
    claimedId = view(0).hand[0].id;
    perform(0, {
      type: "discard",
      tileId: claimedId,
      turnIndex: view(0).turnIndex,
      x: 0,
      z: 0,
      angle: 0,
    });
    if (kind === "rob") {
      respond(1, view(1).game!.options.find((o) => o.type === "pung")!.id);
      passOthers();
      const upgrade = view(1).game!.options.find(
        (o) => o.type === "addedKong",
      )!;
      claimedId = upgrade.tileIds[0];
      respond(1, upgrade.id);
    }
    respond(2, "win");
    passOthers();
    ordered.forEach((session, i) => app.service.detach(session, "setup" + i));
  }
  return {
    view,
    claimedId,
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
