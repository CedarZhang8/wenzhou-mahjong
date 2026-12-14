// Strip an in-memory capture to the state visible to the one camera.
// No player identities, logins, room codes, wall secrets or local storage.
import { readFileSync, writeFileSync } from "node:fs";
import type { Snapshot } from "../../shared/protocol.ts";
import type { TablePosition } from "../../client/TableScene.ts";

const shots: Record<string, Snapshot> = JSON.parse(
  readFileSync(process.env.REPLAY ?? "artifacts/capture/replay.json", "utf8"),
);
const frames = [
  shots.after24,
  shots.after25,
  shots.play26,
  shots.after26,
  shots.after27,
];
const positions: TablePosition[] = [];
const ids = new Map<string, string>();
function alias(id: string) {
  if (!ids.has(id)) ids.set(id, "p" + ids.size);
  return ids.get(id)!;
}
const tile = <T extends { id: string }>(t: T) => ({ ...t, id: alias(t.id) });
let last = 0;
for (const s of frames) {
  const game = s.game!;
  const motions = game.motions.filter((m) => m.id > last);
  if (!motions.length && positions.length) continue;
  last = motions.at(-1)!.id;
  if (s.phase !== "playing" || !game.indicator || game.melds.length)
    throw Error("Expected a running unclaimed sample");
  positions.push({
    roomId: "preview",
    roundId: "sample",
    phase: s.phase,
    myId: alias(s.myId),
    paused: false,
    turnId: null,
    players: s.players.map(({ id, seat, handCount }) => ({
      id: alias(id),
      seat,
      handCount,
    })),
    hand: s.hand.map(tile),
    publicTiles: s.publicTiles.map((t) => ({
      ...tile(t),
      ownerId: alias(t.ownerId),
    })),
    wallPositions: s.wallPositions,
    dice: null,
    cut: null,
    game: {
      phase: game.phase,
      dealer: game.dealer,
      indicator: {
        position: game.indicator.position,
        tile: tile(game.indicator.tile),
      },
      motions: positions.length
        ? motions.map((m) => (m.tile ? { ...m, tile: tile(m.tile) } : m))
        : [],
      melds: [],
    },
  });
}
writeFileSync(
  "client/preview/positions.json",
  JSON.stringify(positions) + "\n",
);
console.log(
  positions.map((p) => [
    p.hand.length,
    p.publicTiles.length,
    p.game?.motions.length,
  ]),
);
