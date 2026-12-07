import { randomInt, randomBytes, randomUUID, createHash } from "node:crypto";
import {
  canonicalManifest,
  TILE_KINDS,
  wallCut,
  type Tile,
  type Manifest,
  type DrawEvent,
} from "../shared/protocol.js";
export type Material = {
  indices: number[];
  ids: string[];
  dice: [number, number];
  salt: string;
  luckyDice?: [number, number];
};
export function prepareMaterial(): Material {
  const count = TILE_KINDS.length * 4;
  return {
    indices: Array.from({ length: count - 1 }, (_, i) =>
      randomInt(0, count - i),
    ),
    ids: Array.from({ length: count }, () => randomUUID()),
    dice: [randomInt(1, 7), randomInt(1, 7)],
    luckyDice: [randomInt(1, 7), randomInt(1, 7)],
    salt: randomBytes(32).toString("hex"),
  };
}
export function buildWall(m: Material): Tile[] {
  const wall = TILE_KINDS.flatMap((kind) =>
    Array.from({ length: 4 }, () => ({ id: "", kind })),
  ).map((t, i) => ({ ...t, id: m.ids[i] }));
  if (
    m.indices.length !== wall.length - 1 ||
    new Set(m.ids).size !== wall.length
  )
    throw Error("随机材料不完整");
  for (let i = wall.length - 1, k = 0; i > 0; i--, k++) {
    const j = m.indices[k];
    if (!Number.isInteger(j) || j < 0 || j > i) throw Error("随机索引越界");
    [wall[i], wall[j]] = [wall[j], wall[i]];
  }
  return wall;
}
export function makeManifest(
  roundId: string,
  seats: string[],
  m: Material,
  game?: { dealer: number; base: number },
): Manifest {
  return {
    version: game ? 2 : 1,
    roundId,
    rules: game ? "wenzhou-128-v2" : "foundation-128-v1",
    seats: [...seats],
    dealerSeat: game?.dealer ?? 0,
    ...(game ? { luckyDice: m.luckyDice ?? m.dice, base: game.base } : {}),
    wall: buildWall(m),
    dice: [...m.dice],
    salt: m.salt,
  };
}
export function hashManifest(m: Manifest) {
  return createHash("sha256").update(canonicalManifest(m)).digest("hex");
}
export const cutOffset = wallCut;
export function deal(wall: Tile[], cut: number, n: number) {
  const hands: Tile[][] = Array.from({ length: n }, () => []);
  const events: DrawEvent[] = [];
  const take = (seat: number) => {
    const position = (cut + events.length) % wall.length;
    const tile = wall[position];
    hands[seat].push({ ...tile });
    events.push({
      seq: events.length,
      position,
      tileId: tile.id,
      seat,
      type: "deal",
    });
  };
  for (let round = 0; round < 4; round++)
    for (let seat = 0; seat < n; seat++) for (let j = 0; j < 4; j++) take(seat);
  take(0);
  return { hands, events };
}
