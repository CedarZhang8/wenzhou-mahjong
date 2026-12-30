// Generate a legal, throwaway replay for visual testing. No production
// server, database, stored credentials, fixed wall or custom shuffle.
import { RoomService } from "../../server/rooms.ts";
import { Store } from "../../server/store.ts";
import fs from "node:fs";
import crypto from "node:crypto";
import { dirname } from "node:path";
const store = new Store(":memory:"),
  service = new RoomService(store);
const key = () => crypto.randomBytes(32).toString("hex");
const first = service.create("阿远", 4, key(), "wenzhou");
const all = [
  first,
  ...["明辉", "沐春", "小周"].map((n) =>
    service.join(service.view(first).code, n, key()),
  ),
];
const view = (p) => service.view(p);
const cmd = (p, type, data = {}) =>
  service.command(p, {
    type,
    roundId: view(p).roundId,
    requestId: crypto.randomUUID(),
    ...data,
  });
all.forEach((p, i) => service.attach(p, "test" + i));
all.forEach((p) => cmd(p, "ready"));
all.forEach((p) => cmd(p, "seatRoll"));
all.forEach((p) => cmd(p, "ackCommit", { commitment: view(p).commitment }));
const seats = view(first)
  .players.slice()
  .sort((a, b) => a.seat - b.seat)
  .map((v) => all.find((p) => p.playerId === v.id));
let shots = { ready: view(seats[0]) };
cmd(seats[0], "openWall");
shots.open = view(seats[0]);
const coords = [
  [1.8, 2.7, 0.06],
  [-3.3, -0.7, -1.86],
  [-1.73, -2, 3.25],
  [2.32, -0.51, 1.56],
  [-0.4, 1.52, 0.04],
  [-2.9, 0.5, -1.52],
  [0.64, -2.01, 2.87],
  [2.74, 1.15, 1.6],
  [-1.68, 2.61, -0.24],
  [-2.7, -1.77, -1.51],
  [1.63, -1.46, 3],
  [2.96, -1.58, 1.46],
  [0.6, 0.7, 0.1],
  [-1.1, 0.1, -1.21],
  [0.14, -0.31, 3],
  [1.7, 0.5, 1.64],
  [0.16, 3.7, 0.25],
  [-2.6, 1.74, -1.81],
  [-0.92, -2.65, 2.91],
  [3.7, -0.12, 1.76],
  [-1.2, 1.3, 0.4],
  [-3.9, 2.1, -1.46],
  [2.6, -3, 3.3],
  [3.33, 2, 1.55],
  [-0.75, 2.86, 0.14],
  [-4.4, 0.83, 1.26],
  [-0.5, -3.9, 3.3],
  [4.78, 1.29, 1.29],
];
for (let j = 0; j < coords.length; j++) {
  const [x, z, angle] = coords[j],
    p = seats[j % 4],
    s = view(p);
  const tileId = s.hand[(j * 3 + 1) % s.hand.length].id;
  cmd(p, "discard", { tileId, x, z, angle, turnIndex: s.turnIndex });
  shots["play" + j] = view(seats[0]);
  for (const q of seats) {
    const g = view(q).game;
    if (g.phase === "response" && g.options.length)
      cmd(q, "choose", { revision: g.revision, optionId: "pass" });
  }
  shots["after" + j] = view(seats[0]);
}
// Continue playing off the very same wall. Try to capture a publicly legal
// claim without fixing the deal, peeking ahead, or altering the earlier shots.
for (let j = 0; j < 20 && !shots.taken; j++) {
  const before = view(seats[0]);
  if (before.phase !== "playing") break;
  const who = seats.find((p) => p.playerId === before.turnId);
  const s = view(who);
  const tileId = s.hand[(3 * j + 7) % s.hand.length].id;
  const x = ((j % 7) - 3) * 1.28,
    z = (j % 2 ? 1 : -1) * (3.13 + 0.22 * (j % 4));
  cmd(who, "discard", {
    tileId,
    x,
    z,
    angle: 0.19 * j,
    turnIndex: s.turnIndex,
  });
  const offer = view(seats[0]);
  let choosing = false;
  for (const p of seats) {
    const g = view(p).game;
    if (g.phase !== "response" || !g.options.length) continue;
    const option =
      !choosing &&
      g.options.find((o) => o.type === "pung" || o.type === "chow");
    cmd(p, "choose", { revision: g.revision, optionId: option?.id || "pass" });
    if (option) choosing = true;
  }
  if (choosing) {
    shots.beforeClaim = before;
    shots.offer = offer;
    shots.taken = view(seats[0]);
  }
}
if (!shots.taken)
  console.warn("No claim arose in this replay; the other clips are available.");
const out = process.env.REPLAY || "artifacts/capture/replay.json";
fs.mkdirSync(dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(shots));
console.log([
  shots.open.phase,
  shots.after23.publicTiles.length,
  shots.after23.hand.length,
]);
store.close();
