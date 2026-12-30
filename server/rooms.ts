import {
  startGame,
  act,
  availableActions,
  resolveResponses,
  type GameState,
  type GameView,
} from "../shared/game.js";
import { nextDealer } from "../shared/rules.js";
import { rowLayout, reorderHand } from "../shared/hand-row.js";
import { createHash, randomInt, randomUUID } from "node:crypto";
import {
  commandSchema,
  type Audit,
  type Capacity,
  type Command,
  type DrawEvent,
  type HandTile,
  type Manifest,
  type Phase,
  type PublicTile,
  type Snapshot,
} from "../shared/protocol.js";
import {
  prepareMaterial,
  makeManifest,
  hashManifest,
  cutOffset,
  deal,
} from "./fairness.js";
import { Store } from "./store.js";
import { HAND_BOUNDS, PUBLIC_BOUNDS, resolveTiles } from "./physics.js";
export type Session = { roomId: string; playerId: string };
type Player = {
  id: string;
  name: string;
  tokenHash: string;
  seat: number;
  ready: boolean;
  connection: string | null;
  leaseUntil: number;
  rolls: [number, number][];
  hand: HandTile[];
};
type Round = {
  game?: GameState;
  responseClock?: { remainingMs: number; lastAt: number };
  scored?: boolean;
  id: string;
  manifest: Manifest | null;
  commitment: string | null;
  acks: string[];
  opened: boolean;
  cut: number;
  head: number;
  events: DrawEvent[];
};
type Room = {
  handRow?: true;
  rules?: {
    dealer: number;
    base: number;
    streak: number;
    rotations: number;
    totals: number[];
    matchEnded: boolean;
  };
  id: string;
  code: string;
  capacity: Capacity;
  hostId: string;
  phase: Phase;
  version: number;
  players: Player[];
  publicTiles: PublicTile[];
  round: Round | null;
  turnSeat: number;
  pendingDraw: boolean;
  allOfflineSince: number | null;
  roundNumber: number;
  seen: string[];
};
const HOUR = 3600000,
  LEASE = 30000;
const hashToken = (s: string) => createHash("sha256").update(s).digest("hex");
function assert(v: unknown, message: string): asserts v {
  if (!v) throw Error(message);
}
export class RoomService {
  private rooms = new Map<string, Room>();
  onChange: (roomId: string, onlyPlayer?: string) => void = () => {};
  onExpired: (roomId: string) => void = () => {};
  constructor(
    private store: Store,
    private now = () => Date.now(),
  ) {
    for (const data of store.loadAll()) {
      const r = data as Room;
      if (!r.handRow) {
        r.players.forEach((p) => {
          p.hand.sort((a, b) => a.x - b.x);
          rowLayout(
            p.hand,
            r.round?.game?.melds[p.seat].map((m) => m.tiles.length),
          );
        });
        r.handRow = true;
      }
      r.players.forEach((p) => {
        p.connection = null;
        rowLayout(
          p.hand,
          r.round?.game?.melds[p.seat].map((m) => m.tiles.length),
        );
      });
      if (r.allOfflineSince === null)
        r.allOfflineSince = Math.max(...r.players.map((p) => p.leaseUntil));
      this.rooms.set(r.id, r);
      if (this.now() - r.allOfflineSince >= HOUR) {
        this.expire(r);
        continue;
      }
      if (r.phase === "preparing") this.finishPrepare(r);
      this.store.save(r);
    }
  }
  private get(s: Session) {
    const r = this.rooms.get(s.roomId);
    assert(r, "房间已解散或不存在");
    assert(
      r.players.some((p) => p.id === s.playerId),
      "座位凭证无效",
    );
    return structuredClone(r);
  }
  private persist(r: Room, onlyPlayer?: string) {
    r.version++;
    this.store.transaction(() => {
      this.store.save(r);
      if (r.phase === "exhausted")
        this.archive(
          r,
          r.round?.game?.settlement?.winner !== null && r.round?.game
            ? "本局胡牌结算"
            : "牌墙剩余 8 张，本局结束",
        );
    });
    this.rooms.set(r.id, structuredClone(r));
    this.onChange(r.id, onlyPlayer);
  }
  private findToken(token: string) {
    const hash = hashToken(token);
    for (const r of this.rooms.values()) {
      const p = r.players.find((p) => p.tokenHash === hash);
      if (p) return { roomId: r.id, playerId: p.id };
    }
    return null;
  }
  create(
    name: string,
    capacity: Capacity,
    token: string,
    mode: "foundation" | "wenzhou" = "foundation",
  ): Session {
    assert(/^[0-9a-f]{64}$/.test(token), "恢复凭证无效");
    const existing = this.findToken(token);
    if (existing) return existing;
    assert([3, 4].includes(capacity), "人数无效");
    assert(this.rooms.size < 500, "房间已满，请稍后再试");
    assert(
      name.trim().length > 0 && name.trim().length <= 14,
      "昵称需为 1–14 个字",
    );
    let code: string;
    do {
      code = String(randomInt(100000, 1000000));
    } while ([...this.rooms.values()].some((r) => r.code === code));
    const p: Player = {
      id: randomUUID(),
      name: name.trim(),
      tokenHash: hashToken(token),
      seat: 0,
      ready: false,
      connection: null,
      leaseUntil: this.now(),
      rolls: [],
      hand: [],
    };
    const r: Room = {
      id: randomUUID(),
      code,
      handRow: true,
      capacity,
      hostId: p.id,
      ...(mode === "wenzhou"
        ? {
            rules: {
              dealer: 0,
              base: 2,
              streak: 1,
              rotations: 0,
              totals: Array(capacity).fill(0),
              matchEnded: false,
            },
          }
        : {}),
      phase: "lobby",
      version: 0,
      players: [p],
      publicTiles: [],
      round: null,
      turnSeat: 0,
      pendingDraw: false,
      allOfflineSince: this.now(),
      roundNumber: 0,
      seen: [],
    };
    this.persist(r);
    return { roomId: r.id, playerId: p.id };
  }
  join(code: string, name: string, token: string): Session {
    assert(/^[0-9a-f]{64}$/.test(token), "恢复凭证无效");
    this.tick();
    const existing = this.findToken(token);
    if (existing) {
      assert(
        this.get(existing).code === code,
        "此浏览器已有房间，请先返回原房间",
      );
      return existing;
    }
    const r = structuredClone(
      [...this.rooms.values()].find((r) => r.code === code),
    );
    assert(r, "没有找到这个房间");
    assert(
      r.phase === "lobby" && r.players.length < r.capacity,
      "房间已满或已经开局",
    );
    assert(
      name.trim().length > 0 && name.trim().length <= 14,
      "昵称需为 1–14 个字",
    );
    const p: Player = {
      id: randomUUID(),
      name: name.trim(),
      tokenHash: hashToken(token),
      seat: r.players.length,
      ready: false,
      connection: null,
      leaseUntil: this.now(),
      rolls: [],
      hand: [],
    };
    r.players.push(p);
    this.persist(r);
    return { roomId: r.id, playerId: p.id };
  }
  resume(token: string) {
    this.tick();
    const s = this.findToken(token);
    if (!s)
      throw Object.assign(new Error("房间已解散，或恢复凭证已失效"), {
        code: "RESUME_REJECTED",
      });
    return s;
  }
  attach(s: Session, connectionId: string) {
    this.tick();
    const r = this.get(s),
      p = r.players.find((p) => p.id === s.playerId)!;
    this.elapse(r);
    const old = p.connection;
    p.connection = connectionId;
    p.leaseUntil = this.now() + LEASE;
    r.allOfflineSince = null;
    if (r.phase === "playing" && r.pendingDraw && p.seat === r.turnSeat)
      this.draw(r);
    this.drainResponses(r);
    this.advanceReady(r);
    this.persist(r);
    return old;
  }
  detach(s: Session, connectionId: string) {
    const r = structuredClone(this.rooms.get(s.roomId));
    if (!r) return;
    const p = r.players.find((p) => p.id === s.playerId);
    if (!p || p.connection !== connectionId) return;
    this.elapse(r);
    p.connection = null;
    p.leaseUntil = this.now();
    if (r.players.every((p) => !p.connection)) r.allOfflineSince = this.now();
    this.persist(r);
  }
  heartbeat(s: Session, connectionId: string) {
    const r = structuredClone(this.rooms.get(s.roomId)),
      p = r?.players.find((p) => p.id === s.playerId);
    if (r && p?.connection === connectionId) {
      p.leaseUntil = this.now() + LEASE;
      this.store.save(r);
      this.rooms.set(r.id, r);
    }
  }
  active(s: Session, id: string) {
    return (
      this.rooms.get(s.roomId)?.players.find((p) => p.id === s.playerId)
        ?.connection === id
    );
  }
  command(s: Session, input: Command) {
    const cmd = commandSchema.parse(input);
    const r = this.get(s);
    const key = s.playerId + ":" + cmd.requestId;
    if (r.seen.includes(key)) return;
    assert(cmd.roundId === (r.round?.id ?? null), "操作所属牌局已结束");
    const p = r.players.find((p) => p.id === s.playerId)!;
    assert(p.connection, "请重连后再操作");
    this.elapse(r);
    switch (cmd.type) {
      case "choose": {
        const game = r.round?.game;
        assert(game && r.phase === "playing", "当前不是温州规则牌局");
        assert(
          cmd.revision === (game.pending?.revision ?? game.revision),
          "操作已过期，请按当前提示重新选择",
        );
        assert(
          !game.pending || r.players.every((p) => p.connection),
          "有人离线，响应已暂停",
        );
        if (game.pending && r.round!.responseClock!.remainingMs <= 0) {
          this.drainResponses(r);
          this.persist(r);
          throw Error("响应时间已结束，未选择的操作已自动过");
        }
        act(game, r.round!.manifest!, p.seat, {
          type: "choose",
          optionId: cmd.optionId,
        });
        this.syncGame(r);
        this.drainResponses(r);
        break;
      }
      case "ready": {
        assert(r.phase === "lobby" || r.phase === "exhausted", "本局已经开始");
        p.ready = !p.ready;
        this.advanceReady(r);
        break;
      }
      case "seatRoll": {
        assert(r.phase === "seating", "现在不需要掷换座骰子");
        if (!p.rolls.length) p.rolls.push([randomInt(1, 7), randomInt(1, 7)]);
        if (r.players.every((p) => p.rolls.length)) {
          // Ties reroll within the tied group, preserving earlier ranking. All rolls are public.
          const rank = (group: Player[], depth: number): Player[] => {
            const buckets = new Map<number, Player[]>();
            for (const player of group) {
              if (!player.rolls[depth])
                player.rolls.push([randomInt(1, 7), randomInt(1, 7)]);
              const sum = player.rolls[depth][0] + player.rolls[depth][1];
              buckets.set(sum, [...(buckets.get(sum) || []), player]);
            }
            return [...buckets.entries()]
              .sort((a, b) => b[0] - a[0])
              .flatMap(([, ps]) =>
                ps.length === 1 ? ps : rank(ps, depth + 1),
              );
          };
          r.players = rank(r.players, 0);
          r.players.forEach((p, i) => (p.seat = i));
          this.prepare(r);
        }
        break;
      }
      case "ackCommit":
        assert(r.round?.commitment === cmd.commitment, "牌墙承诺不一致");
        if (!r.round.acks.includes(p.id)) r.round.acks.push(p.id);
        break;
      case "openWall": {
        if (r.round?.opened) break;
        assert(r.phase === "committed" && r.round?.manifest, "牌墙尚未准备");
        assert(p.seat === (r.rules?.dealer ?? 0), "请庄家掷开牌骰子");
        assert(
          r.players.every((p) => p.connection),
          "等待所有玩家重连",
        );
        assert(r.round.acks.length === r.capacity, "等待所有玩家确认固定牌墙");
        const round = r.round;
        const manifest = round.manifest!;
        if (r.rules) {
          round.game = startGame(manifest);
          round.opened = true;
          r.phase = "playing";
          this.syncGame(r);
          break;
        }
        round.cut = cutOffset(manifest.dice, 0, 128);
        const dealt = deal(manifest.wall, round.cut, r.capacity);
        r.players.forEach(
          (p, i) =>
            (p.hand = dealt.hands[i].map((t, j) => ({
              ...t,
              x: (j - 7.5) * 0.94,
              z: 8,
              angle: 0,
            }))),
        );
        r.players.forEach((p) => rowLayout(p.hand));
        round.events = dealt.events;
        round.head = dealt.events.length;
        round.opened = true;
        r.phase = "playing";
        r.turnSeat = 0;
        r.pendingDraw = false;
        break;
      }
      case "moveHand": {
        assert(r.phase === "playing", "发牌后才能理牌");
        const tile = p.hand.find((t) => t.id === cmd.tileId);
        assert(tile, "只能整理自己的手牌");
        assert(
          cmd.x >= HAND_BOUNDS.minX &&
            cmd.x <= HAND_BOUNDS.maxX &&
            cmd.z >= HAND_BOUNDS.minZ &&
            cmd.z <= HAND_BOUNDS.maxZ,
          "手牌需留在自己的牌区",
        );
        reorderHand(
          p.hand,
          tile.id,
          cmd.x,
          r.round?.game?.melds[p.seat].map((m) => m.tiles.length),
        );
        break;
      }
      case "discard": {
        assert(
          cmd.turnIndex === (r.round?.game?.revision ?? r.publicTiles.length),
          "此出牌操作已过期",
        );
        assert(
          r.phase === "playing" && r.turnSeat === p.seat && !r.pendingDraw,
          "还没有轮到你出牌",
        );
        const index = p.hand.findIndex((t) => t.id === cmd.tileId);
        assert(index >= 0, "这张牌不在你的手中");
        this.checkPublic(cmd.x, cmd.z);
        if (r.round?.game)
          act(r.round.game, r.round.manifest!, p.seat, {
            type: "discard",
            tileId: cmd.tileId,
          });
        const tile = p.hand.splice(index, 1)[0];
        rowLayout(
          p.hand,
          r.round?.game?.melds[p.seat].map((m) => m.tiles.length),
        );
        r.publicTiles.push({
          ...tile,
          x: cmd.x,
          z: cmd.z,
          angle: cmd.angle,
          ownerId: p.id,
          vx: 0,
          vz: 0,
        });
        resolveTiles(r.publicTiles, PUBLIC_BOUNDS, 0.86, 1.18, tile.id);
        if (r.round?.game) {
          this.syncGame(r);
          this.drainResponses(r);
          break;
        }
        r.turnSeat = (r.turnSeat + 1) % r.capacity;
        r.pendingDraw = true;
        if (128 - r.round!.head <= 8 || r.players[r.turnSeat].connection)
          this.draw(r);
        break;
      }
      case "movePublic": {
        assert(r.phase === "playing", "牌局结束后不能移动弃牌");
        const t = r.publicTiles.find((t) => t.id === cmd.tileId);
        assert(t?.ownerId === p.id, "只能挪动自己打出的牌");
        this.checkPublic(cmd.x, cmd.z);
        Object.assign(t, { x: cmd.x, z: cmd.z, angle: cmd.angle });
        resolveTiles(r.publicTiles, PUBLIC_BOUNDS, 0.86, 1.18, t.id);
        break;
      }
    }
    r.seen.push(key);
    if (r.seen.length > 2048) r.seen.splice(0, r.seen.length - 2048);
    // Private ordering changes neither hand counts nor the public turn.
    this.persist(r, cmd.type === "moveHand" ? p.id : undefined);
  }
  private elapse(r: Room) {
    const clock = r.round?.responseClock;
    if (!clock) return;
    if (r.players.every((p) => p.connection))
      clock.remainingMs = Math.max(
        0,
        clock.remainingMs - (this.now() - clock.lastAt),
      );
    clock.lastAt = this.now();
  }
  private drainResponses(r: Room) {
    const round = r.round,
      g = round?.game;
    if (!g?.pending || !round || !r.players.every((p) => p.connection)) return;
    if (round.responseClock && round.responseClock.remainingMs <= 0) {
      g.pending.replies.forEach((reply, seat) => {
        if (!reply)
          act(g, round.manifest!, seat, { type: "choose", optionId: "pass" });
      });
    }
    if (g.pending.replies.every(Boolean)) {
      resolveResponses(g, round.manifest!);
      this.syncGame(r);
    }
  }
  private syncGame(r: Room) {
    const round = r.round!,
      g = round.game!;
    r.players.forEach((p, seat) => {
      const existing = new Map(p.hand.map((t) => [t.id, t]));
      const ids = new Set(g.hands[seat].map((t) => t.id));
      // Keep the user's order; append only newly acquired tiles to the right.
      p.hand = [
        ...p.hand.filter((t) => ids.has(t.id)),
        ...g.hands[seat]
          .filter((t) => !existing.has(t.id))
          .map((t) => ({ ...t, x: 0, z: 8, angle: 0 })),
      ];
      rowLayout(
        p.hand,
        r.round?.game?.melds[p.seat].map((m) => m.tiles.length),
      );
    });
    r.publicTiles = r.publicTiles.filter((t) =>
      g.discards.some((d) => d.tile.id === t.id),
    );
    r.turnSeat = g.turn;
    r.pendingDraw = false;
    round.cut = g.cut;
    round.head = g.events.length;
    round.events = structuredClone(g.events);
    if (g.pending)
      round.responseClock ??= { remainingMs: 10000, lastAt: this.now() };
    else delete round.responseClock;
    if (g.phase === "ended") {
      r.phase = "exhausted";
      r.players.forEach((p) => (p.ready = false));
      if (!round.scored) {
        g.settlement!.rows.forEach(
          (row) => (r.rules!.totals[row.seat] += row.total),
        );
        round.scored = true;
      }
      const next = nextDealer(
        r.rules!.dealer,
        r.rules!.base,
        r.rules!.streak,
        g.settlement!.winner,
        r.capacity,
      );
      r.rules!.matchEnded =
        r.rules!.rotations + (next.rotated ? 1 : 0) >= r.capacity * 3;
    }
  }
  private gameView(r: Room, seat: number): GameView {
    const meta = r.rules!,
      g = r.round?.game,
      clock = r.round?.responseClock;
    const remainingMs = clock
      ? Math.max(
          0,
          clock.remainingMs -
            (r.players.every((p) => p.connection)
              ? this.now() - clock.lastAt
              : 0),
        )
      : 10000;
    return {
      motions: (g?.notices ?? []).map((m) => {
        const safe = { ...m };
        if (m.kind === "draw" && m.seat !== seat) delete safe.tile;
        return safe;
      }),
      mode: "wenzhou",
      dealer: meta.dealer,
      base: meta.base,
      streak: meta.streak,
      circle: Math.min(3, Math.floor(meta.rotations / r.capacity) + 1),
      matchEnded: meta.matchEnded,
      totals: [...meta.totals],
      revision: g?.pending?.revision ?? g?.revision ?? 0,
      phase: g?.phase ?? null,
      wild: g?.wild ?? null,
      indicator: g ? structuredClone(g.indicator) : null,
      luckyDice: g ? [...r.round!.manifest!.luckyDice!] : null,
      options: g ? structuredClone(availableActions(g, seat)) : [],
      response: g?.pending
        ? {
            kind: g.pending.kind,
            source: g.pending.source,
            tile: { ...g.pending.tile },
            remainingMs,
            answered: !!g.pending.replies[seat],
          }
        : null,
      melds: g
        ? g.melds.flatMap((ms, owner) =>
            ms.map((m) => ({
              seat: owner,
              type: m.type,
              concealed: m.concealed,
              tiles: m.tiles.map((t) =>
                m.concealed && owner !== seat && g.phase !== "ended"
                  ? null
                  : { ...t },
              ),
            })),
          )
        : [],
      settlement: g?.settlement ? structuredClone(g.settlement) : null,
      win: g?.win ? structuredClone(g.win) : null,
    };
  }
  private checkPublic(x: number, z: number) {
    assert(
      Math.abs(x) <= PUBLIC_BOUNDS.maxX && Math.abs(z) <= PUBLIC_BOUNDS.maxZ,
      "请放到牌桌中央",
    );
  }
  private advanceReady(r: Room) {
    if (
      !r.rules?.matchEnded &&
      (r.phase === "lobby" || r.phase === "exhausted") &&
      r.players.length === r.capacity &&
      r.players.every((p) => p.ready && p.connection)
    ) {
      if (r.phase === "lobby") r.phase = "seating";
      else this.prepare(r);
    }
  }
  private prepare(r: Room) {
    if (r.rules && r.round?.game?.settlement) {
      const next = nextDealer(
        r.rules.dealer,
        r.rules.base,
        r.rules.streak,
        r.round.game.settlement.winner,
        r.capacity,
      );
      Object.assign(r.rules, {
        dealer: next.dealer,
        base: next.base,
        streak: next.streak,
      });
      if (next.rotated) r.rules.rotations++;
    }
    r.roundNumber++;
    r.phase = "preparing";
    r.players.forEach((p) => {
      p.ready = false;
      p.hand = [];
    });
    r.publicTiles = [];
    r.round = {
      id: randomUUID(),
      manifest: null,
      commitment: null,
      acks: [],
      opened: false,
      cut: 0,
      head: 0,
      events: [],
    };
    // Durable round identity BEFORE material creation. Restart resumes this exact preparation.
    this.persist(r);
    this.finishPrepare(r);
  }
  private finishPrepare(r: Room) {
    assert(r.round, "缺少牌局");
    const material = this.store.material(r.round.id, prepareMaterial);
    r.round.manifest = makeManifest(
      r.round.id,
      r.players.map((p) => p.id),
      material,
      r.rules ? { dealer: r.rules.dealer, base: r.rules.base } : undefined,
    );
    r.round.commitment = hashManifest(r.round.manifest);
    r.phase = "committed";
    this.persist(r);
  }
  private draw(r: Room) {
    const round = r.round!;
    if (128 - round.head <= 8) {
      r.phase = "exhausted";
      r.pendingDraw = false;
      r.players.forEach((p) => (p.ready = false));
      return;
    }
    const position = (round.cut + round.head) % 128,
      tile = round.manifest!.wall[position],
      p = r.players[r.turnSeat];
    const occupied = p.hand.map((t) => t.x);
    let x = 7.9;
    for (let candidate = -7.05; candidate <= 8; candidate += 0.94) {
      if (occupied.every((v) => Math.abs(v - candidate) > 0.86)) {
        x = candidate;
        break;
      }
    }
    p.hand.push({ ...tile, x, z: 8, angle: 0 });
    rowLayout(
      p.hand,
      r.round?.game?.melds[p.seat].map((m) => m.tiles.length),
    );
    round.events.push({
      seq: round.events.length,
      position,
      tileId: tile.id,
      seat: p.seat,
      type: "draw",
    });
    round.head++;
    r.pendingDraw = false;
  }
  private auditFor(r: Room, reason?: string): Audit | null {
    const round = r.round;
    if (!round?.manifest || !round.commitment) return null;
    return {
      manifest: structuredClone(round.manifest),
      commitment: round.commitment,
      cut: round.opened
        ? round.cut
        : cutOffset(round.manifest.dice, round.manifest.dealerSeat, 128),
      events: structuredClone(round.events),
      reason,
      status:
        r.phase === "exhausted"
          ? round.game?.settlement?.winner !== null && round.game
            ? "won"
            : "exhausted"
          : "abandoned",
      ...(round.manifest.version === 2
        ? { actions: structuredClone(round.game?.actions ?? []) }
        : {}),
    };
  }
  private archive(r: Room, reason: string) {
    const audit = this.auditFor(r, reason);
    if (audit)
      this.store.archive(
        audit.manifest.roundId,
        { audit, hashes: r.players.map((p) => p.tokenHash) },
        this.now() + 7 * 24 * HOUR,
      );
  }
  audit(roundId: string, token: string): Audit {
    assert(
      ![...this.rooms.values()].some(
        (r) => r.round?.id === roundId && r.phase !== "exhausted",
      ),
      "本局尚未结束",
    );
    const record = this.store.getArchive(roundId) as {
      audit: Audit;
      hashes: string[];
    } | null;
    assert(
      record && record.hashes.includes(hashToken(token)),
      "没有可访问的校验记录",
    );
    return record.audit;
  }
  private expire(r: Room) {
    this.store.transaction(() => {
      this.archive(r, "全员连续离线一小时，房间解散");
      this.store.remove(r.id);
    });
    this.rooms.delete(r.id);
    this.onExpired(r.id);
  }
  tick() {
    for (const original of this.rooms.values()) {
      if (
        original.round?.game?.pending &&
        original.players.every((p) => p.connection)
      ) {
        const r = structuredClone(original);
        this.elapse(r);
        this.drainResponses(r);
        this.persist(r);
      }
      if (
        original.allOfflineSince !== null &&
        this.now() - original.allOfflineSince >= HOUR
      )
        this.expire(original);
    }
    this.store.purge(this.now());
  }
  view(s: Session): Snapshot {
    const r = this.get(s),
      p = r.players.find((p) => p.id === s.playerId)!,
      round = r.round;
    const drawnPositions = new Set(round?.game?.events.map((e) => e.position));
    const wallPositions = round?.game
      ? Array.from({ length: 128 }, (_, i) => i).filter(
          (i) => !drawnPositions.has(i),
        )
      : round
        ? Array.from(
            { length: 128 - round.head },
            (_, i) => (round.cut + round.head + i) % 128,
          )
        : [];
    return {
      code: r.code,
      roomId: r.id,
      capacity: r.capacity,
      phase: r.phase,
      version: r.version,
      myId: p.id,
      hostId: r.hostId,
      players: r.players.map((p) => ({
        id: p.id,
        name: p.name,
        seat: p.seat,
        online: !!p.connection,
        ready: p.ready,
        handCount: p.hand.length,
        rolls: p.rolls.map((r) => [...r]),
      })),
      hand: p.hand.map((t) => ({ ...t })),
      publicTiles: r.publicTiles.map((t) => ({ ...t })),
      commitment: round?.commitment ?? null,
      ackCount: round?.acks.length ?? 0,
      roundId: round?.id ?? null,
      dice: round?.opened ? [...round.manifest!.dice] : null,
      cut: round?.opened ? round.cut : null,
      wallPositions,
      remaining: round ? 128 - round.head : 128,
      turnIndex: round?.game?.revision ?? r.publicTiles.length,
      ...(r.rules ? { game: this.gameView(r, p.seat) } : {}),
      turnId: r.phase === "playing" ? r.players[r.turnSeat].id : null,
      paused:
        r.phase === "playing" &&
        (round?.game?.pending
          ? r.players.some((p) => !p.connection)
          : !r.players[r.turnSeat].connection),
      allOfflineSince: r.allOfflineSince,
      roundNumber: r.roundNumber,
      audit: r.phase === "exhausted" ? this.auditFor(r) : null,
    };
  }
}
