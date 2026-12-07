import type { GameAction, GameView } from "./game.js";
import { z } from "zod";
export type Capacity = 3 | 4;
export type Tile = { id: string; kind: string };
export type Pose = { x: number; z: number; angle: number };
export type HandTile = Tile & Pose;
export type PublicTile = HandTile & { ownerId: string; vx: number; vz: number };
export type DrawEvent = {
  seq: number;
  position: number;
  tileId: string;
  seat: number;
  type: "deal" | "draw" | "replacement";
};
export type Manifest = {
  version: 1 | 2;
  roundId: string;
  rules: "foundation-128-v1" | "wenzhou-128-v2";
  seats: string[];
  dealerSeat: number;
  luckyDice?: [number, number];
  base?: number;
  wall: Tile[];
  dice: [number, number];
  salt: string;
};
export type Audit = {
  status: "exhausted" | "abandoned" | "won";
  actions?: { seat: number; action: GameAction }[];
  manifest: Manifest;
  commitment: string;
  cut: number;
  events: DrawEvent[];
  reason?: string;
};
export type Phase =
  "lobby" | "seating" | "preparing" | "committed" | "playing" | "exhausted";
export type PlayerView = {
  id: string;
  name: string;
  seat: number;
  online: boolean;
  ready: boolean;
  handCount: number;
  rolls: [number, number][];
};
export type Snapshot = {
  code: string;
  roomId: string;
  capacity: Capacity;
  phase: Phase;
  version: number;
  myId: string;
  hostId: string;
  players: PlayerView[];
  hand: HandTile[];
  publicTiles: PublicTile[];
  commitment: string | null;
  ackCount: number;
  roundId: string | null;
  dice: [number, number] | null;
  cut: number | null;
  wallPositions: number[];
  remaining: number;
  turnId: string | null;
  turnIndex: number;
  paused: boolean;
  allOfflineSince: number | null;
  roundNumber: number;
  audit: Audit | null;
  game?: GameView;
};
const requestId = z.string().min(1).max(80);
const base = { requestId, roundId: z.string().max(80).nullable() };
const tileId = z.string().min(1).max(80);
const coord = z.number().finite().min(-12).max(12);
const angle = z
  .number()
  .finite()
  .min(-Math.PI * 4)
  .max(Math.PI * 4);
const pose = { tileId, x: coord, z: coord, angle };
export const commandSchema = z.discriminatedUnion("type", [
  z
    .object({
      ...base,
      type: z.literal("choose"),
      revision: z.number().int().nonnegative(),
      optionId: z.string().max(400),
    })
    .strict(),
  z.object({ ...base, type: z.literal("ready") }).strict(),
  z.object({ ...base, type: z.literal("seatRoll") }).strict(),
  z
    .object({
      ...base,
      type: z.literal("ackCommit"),
      commitment: z.string().length(64),
    })
    .strict(),
  z.object({ ...base, type: z.literal("openWall") }).strict(),
  z.object({ ...base, type: z.literal("moveHand"), ...pose }).strict(),
  z
    .object({
      ...base,
      type: z.literal("discard"),
      turnIndex: z.number().int().nonnegative(),
      ...pose,
    })
    .strict(),
  z.object({ ...base, type: z.literal("movePublic"), ...pose }).strict(),
]);
export type Command = z.infer<typeof commandSchema>;
export const authSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("create"),
      requestId,
      token: z.string().regex(/^[0-9a-f]{64}$/),
      name: z.string().trim().min(1).max(14),
      capacity: z.union([z.literal(3), z.literal(4)]),
      mode: z.enum(["foundation", "wenzhou"]).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("join"),
      requestId,
      token: z.string().regex(/^[0-9a-f]{64}$/),
      name: z.string().trim().min(1).max(14),
      code: z.string().regex(/^\d{6}$/),
    })
    .strict(),
  z
    .object({
      type: z.literal("resume"),
      requestId,
      token: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
]);
export type Auth = z.infer<typeof authSchema>;
export type ServerMessage =
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "session"; code: string; playerId: string }
  | { type: "ack"; requestId: string }
  | {
      type: "error";
      message: string;
      requestId?: string;
      fatal?: boolean;
      code?: "RESUME_REJECTED";
    }
  | { type: "expired" };
export const TILE_KINDS = [
  ...["m", "p", "s"].flatMap((s) =>
    Array.from({ length: 9 }, (_, i) => `${s}${i + 1}`),
  ),
  "z1",
  "z2",
  "z3",
  "z4",
  "z7",
];
export function canonicalManifest(m: Manifest) {
  return JSON.stringify({
    version: m.version,
    roundId: m.roundId,
    rules: m.rules,
    seats: m.seats,
    dealerSeat: m.dealerSeat,
    wall: m.wall.map((t) => ({ id: t.id, kind: t.kind })),
    dice: m.dice,
    salt: m.salt,
    ...(m.version === 2 ? { luckyDice: m.luckyDice, base: m.base } : {}),
  });
}
export function wallCut(dice: readonly number[], seat: number, count: number) {
  const total = dice[0] + dice[1];
  return (((seat + total - 1) % 4) * (count / 4) + total * 2) % count;
}
