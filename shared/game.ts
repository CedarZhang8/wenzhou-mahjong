import {
  wallCut,
  type Manifest,
  type Tile,
  type DrawEvent,
} from "./protocol.js";
import {
  evaluateWin,
  naturalKind,
  settle,
  type RuleMeld,
  type Settlement,
  type WinResult,
} from "./rules.js";
export type Meld = {
  type: "chow" | "pung" | "kong";
  tiles: Tile[];
  from: number;
  concealed: boolean;
};
export type ActionOption = {
  id: string;
  type:
    "pass" | "win" | "chow" | "pung" | "kong" | "concealedKong" | "addedKong";
  tileIds: string[];
  kinds: string[];
  meldIndex?: number;
};
export type GameAction =
  | { type: "discard"; tileId: string }
  | { type: "choose"; optionId: string }
  | { type: "resolve" };
export type Pending = {
  revision: number;
  kind: "discard" | "robKong";
  source: number;
  tile: Tile;
  meldIndex?: number;
  options: ActionOption[][];
  replies: (ActionOption | null)[];
};
export type Motion = {
  id: number;
  kind: "deal" | "draw" | "discard" | "chow" | "pung" | "kong" | "win";
  seat: number;
  tile?: Tile;
  position?: number;
  from?: number;
};
export type GameState = {
  notices: Motion[];
  motionId: number;
  cut: number;
  head: number;
  tail: number;
  indicator: { tile: Tile; position: number };
  wild: string;
  hands: Tile[][];
  melds: Meld[][];
  discards: { tile: Tile; seat: number }[];
  turn: number;
  dealer: number;
  base: number;
  phase: "turn" | "response" | "ended";
  pending: Pending | null;
  events: DrawEvent[];
  actions: { seat: number; action: GameAction }[];
  revision: number;
  drawCounts: number[];
  lastDraw: Tile | null;
  afterKong: boolean;
  discardCount: number;
  settlement: Settlement | null;
  win: WinResult | null;
};
export type GameView = {
  motions: Motion[];
  mode: "wenzhou";
  dealer: number;
  base: number;
  streak: number;
  circle: number;
  matchEnded: boolean;
  totals: number[];
  revision: number;
  phase: GameState["phase"] | null;
  wild: string | null;
  indicator: { tile: Tile; position: number } | null;
  luckyDice: [number, number] | null;
  options: ActionOption[];
  response: {
    kind: Pending["kind"];
    source: number;
    tile: Tile;
    remainingMs: number;
    answered: boolean;
  } | null;
  melds: {
    seat: number;
    type: Meld["type"];
    concealed: boolean;
    tiles: (Tile | null)[];
  }[];
  settlement: Settlement | null;
  win: WinResult | null;
};
const check = (ok: unknown, message: string): void => {
  if (!ok) throw Error(message);
};
const asRule = (melds: Meld[]): RuleMeld[] =>
  melds.map((m) => ({
    type: m.type,
    kinds: m.tiles.map((t) => t.kind),
    concealed: m.concealed,
  }));
const passOption: ActionOption = {
  id: "pass",
  type: "pass",
  tileIds: [],
  kinds: [],
};
export function startGame(m: Manifest): GameState {
  check(m.version === 2 && m.luckyDice, "缺少温州规则骰子");
  const cut = wallCut(m.dice, m.dealerSeat, 128),
    relative = 128 - (m.luckyDice![0] + m.luckyDice![1]) * 2,
    position = (cut + relative) % 128;
  const n = m.seats.length;
  const g: GameState = {
    notices: [],
    motionId: 0,
    cut,
    head: 0,
    tail: 127,
    indicator: { tile: { ...m.wall[position] }, position },
    wild: m.wall[position].kind,
    hands: Array.from({ length: n }, () => []),
    melds: Array.from({ length: n }, () => []),
    discards: [],
    turn: m.dealerSeat,
    dealer: m.dealerSeat,
    base: m.base!,
    phase: "turn",
    pending: null,
    events: [],
    actions: [],
    revision: 0,
    drawCounts: Array(n).fill(0),
    lastDraw: null,
    afterKong: false,
    discardCount: 0,
    settlement: null,
    win: null,
  };
  for (let round = 0; round < 4; round++)
    for (let offset = 0; offset < n; offset++)
      for (let j = 0; j < 4; j++) take(g, m, (g.dealer + offset) % n, "deal");
  take(g, m, g.dealer, "deal");
  emit(g, { kind: "deal", seat: g.dealer });
  return g;
}
function emit(g: GameState, motion: Omit<Motion, "id">) {
  g.notices.push({ ...motion, id: ++g.motionId });
  g.notices = g.notices.slice(-8);
}
function take(
  g: GameState,
  m: Manifest,
  seat: number,
  type: DrawEvent["type"],
) {
  const tail = type === "replacement";
  let position: number;
  do {
    position = (g.cut + (tail ? g.tail-- : g.head++)) % 128;
  } while (position === g.indicator.position);
  check(
    g.events.length < 120 && !g.events.some((e) => e.position === position),
    "牌墙已到流局位置",
  );
  const tile = { ...m.wall[position] };
  g.hands[seat].push(tile);
  g.events.push({
    seq: g.events.length,
    position,
    tileId: tile.id,
    seat,
    type,
  });
  g.lastDraw = tile;
  g.afterKong = tail;
  if (type !== "deal") {
    g.drawCounts[seat]++;
    emit(g, { kind: "draw", seat, tile, position });
  }
}
function winFor(g: GameState, seat: number, tile?: Tile, rob = false) {
  const self = !tile;
  const hand = g.hands[seat];
  const before = self ? hand.filter((t) => t.id !== g.lastDraw?.id) : hand;
  if (self && !g.lastDraw) return null;
  return evaluateWin(
    [...hand, ...(tile ? [tile] : [])].map((t) => t.kind),
    asRule(g.melds[seat]),
    {
      wild: g.wild,
      selfDraw: self,
      robKong: rob,
      afterKong: g.afterKong && self,
      heavenly:
        seat === g.dealer &&
        g.discardCount === 0 &&
        self &&
        g.melds[seat].length === 0,
      earthly:
        seat !== g.dealer &&
        (self ? g.drawCounts[seat] === 1 : g.drawCounts[seat] === 0),
      before: before.map((t) => t.kind),
    },
  );
}
function option(
  type: ActionOption["type"],
  tiles: Tile[],
  meldIndex?: number,
): ActionOption {
  return {
    type,
    id:
      type +
      ":" +
      tiles
        .map((t) => t.id)
        .sort()
        .join(",") +
      (meldIndex === undefined ? "" : ":" + meldIndex),
    tileIds: tiles.map((t) => t.id),
    kinds: tiles.map((t) => t.kind),
    ...(meldIndex === undefined ? {} : { meldIndex }),
  };
}
// One representative for each printed-face multiset; equal physical copies are interchangeable.
function faceChoices(tiles: Tile[], count: number): Tile[][] {
  const groups = [...new Set(tiles.map((t) => t.kind))].map((k) =>
    tiles.filter((t) => t.kind === k),
  );
  const out: Tile[][] = [];
  const visit = (index: number, left: number, chosen: Tile[]) => {
    if (left === 0) {
      out.push(chosen);
      return;
    }
    if (index === groups.length) return;
    for (let n = 0; n <= Math.min(left, groups[index].length); n++)
      visit(index + 1, left - n, [...chosen, ...groups[index].slice(0, n)]);
  };
  visit(0, count, []);
  return out;
}
function responseOptions(
  g: GameState,
  seat: number,
  source: number,
  tile: Tile,
  rob: boolean,
): ActionOption[] {
  if (seat === source) return [];
  const out: ActionOption[] = [];
  if (winFor(g, seat, tile, rob))
    out.push({ id: "win", type: "win", tileIds: [], kinds: [] });
  if (rob) return out;
  const hand = g.hands[seat],
    kind = naturalKind(tile.kind, g.wild);
  const same = hand.filter((t) => naturalKind(t.kind, g.wild) === kind);
  for (const tiles of faceChoices(same, 2)) out.push(option("pung", tiles));
  if (same.length >= 3 && g.events.length < 120)
    for (const tiles of faceChoices(same, 3)) out.push(option("kong", tiles));
  if (seat === (source + 1) % g.hands.length && kind[0] !== "z") {
    const rank = Number(kind[1]);
    for (
      let start = Math.max(1, rank - 2);
      start <= Math.min(7, rank);
      start++
    ) {
      const needed = [start, start + 1, start + 2]
        .filter((v) => v !== rank)
        .map((v) => kind[0] + v);
      const choices = needed.map((k) =>
        faceChoices(
          hand.filter((t) => naturalKind(t.kind, g.wild) === k),
          1,
        ),
      );
      for (const a of choices[0])
        for (const b of choices[1]) out.push(option("chow", [...a, ...b]));
    }
  }
  return out;
}
export function availableActions(g: GameState, seat: number): ActionOption[] {
  if (g.phase === "ended") return [];
  if (g.pending)
    return seat === g.pending.source || g.pending.replies[seat]
      ? []
      : [...g.pending.options[seat], passOption];
  if (seat !== g.turn) return [];
  const out: ActionOption[] = [];
  if (winFor(g, seat))
    out.push({ id: "win", type: "win", tileIds: [], kinds: [] });
  if (g.events.length >= 120) return out;
  const hand = g.hands[seat];
  const kinds = new Set(hand.map((t) => naturalKind(t.kind, g.wild)));
  for (const k of kinds) {
    const same = hand.filter((t) => naturalKind(t.kind, g.wild) === k);
    for (const tiles of faceChoices(same, 4))
      out.push(option("concealedKong", tiles));
  }
  g.melds[seat].forEach((meld, i) => {
    if (meld.type === "pung") {
      const matching = hand.filter(
        (t) =>
          naturalKind(t.kind, g.wild) ===
          naturalKind(meld.tiles[0].kind, g.wild),
      );
      for (const tiles of faceChoices(matching, 1))
        out.push(option("addedKong", tiles, i));
    }
  });
  return out;
}
function beginResponse(
  g: GameState,
  source: number,
  tile: Tile,
  kind: Pending["kind"],
  meldIndex?: number,
) {
  const options = g.hands.map((_, seat) =>
    responseOptions(g, seat, source, tile, kind === "robKong"),
  );
  g.pending = {
    revision: g.revision + 1,
    kind,
    source,
    tile,
    options,
    replies: options.map((o) => (o.length ? null : passOption)),
    ...(meldIndex === undefined ? {} : { meldIndex }),
  };
  g.phase = "response";
  g.lastDraw = null;
}
function remove(g: GameState, seat: number, ids: string[]) {
  const tiles = g.hands[seat].filter((t) => ids.includes(t.id));
  check(tiles.length === ids.length, "手牌已变化");
  g.hands[seat] = g.hands[seat].filter((t) => !ids.includes(t.id));
  return tiles;
}
function finish(g: GameState, winner: number | null, win: WinResult | null) {
  g.phase = "ended";
  g.pending = null;
  g.win = win;
  if (winner !== null) emit(g, { kind: "win", seat: winner });
  g.settlement = settle({
    seats: g.hands.length,
    dealer: g.dealer,
    base: g.base,
    winner,
    multiplier: win?.multiplier ?? 0,
    wildCounts: g.hands.map(
      (hand, i) =>
        [...hand, ...g.melds[i].flatMap((m) => m.tiles)].filter(
          (t) => t.kind === g.wild,
        ).length,
    ),
    kongs: g.melds.flatMap((ms, seat) =>
      ms
        .filter((m) => m.type === "kong")
        .map((m) => ({ seat, concealed: m.concealed })),
    ),
  });
}
function drawOrEnd(g: GameState, m: Manifest, replacement = false) {
  if (g.events.length >= 120) {
    finish(g, null, null);
    return;
  }
  g.phase = "turn";
  take(g, m, g.turn, replacement ? "replacement" : "draw");
}
export function act(
  g: GameState,
  m: Manifest,
  seat: number,
  action: GameAction,
) {
  check(
    Number.isInteger(seat) && seat >= 0 && seat < g.hands.length,
    "座位无效",
  );
  check(g.phase !== "ended", "本局已结束");
  if (action.type === "resolve") {
    resolveInternal(g, m);
  } else if (action.type === "discard") {
    check(g.phase === "turn" && g.turn === seat, "尚未轮到你出牌");
    const tile = remove(g, seat, [action.tileId])[0];
    g.discards.push({ tile, seat });
    g.discardCount++;
    emit(g, { kind: "discard", seat, tile });
    beginResponse(g, seat, tile, "discard");
  } else {
    const choice = availableActions(g, seat).find(
      (o) => o.id === action.optionId,
    );
    check(choice, "此吃碰杠胡操作已失效");
    const c = choice!;
    if (g.pending) g.pending.replies[seat] = structuredClone(c);
    else if (c.type === "win") {
      const win = winFor(g, seat);
      check(win, "不能胡这手牌");
      finish(g, seat, win);
    } else if (c.type === "concealedKong") {
      const tiles = remove(g, seat, c.tileIds);
      g.melds[seat].push({ type: "kong", tiles, from: seat, concealed: true });
      emit(g, { kind: "kong", seat });
      drawOrEnd(g, m, true);
    } else if (c.type === "addedKong")
      beginResponse(
        g,
        seat,
        g.hands[seat].find((t) => t.id === c.tileIds[0])!,
        "robKong",
        c.meldIndex,
      );
    else throw Error("不支持的操作");
  }
  g.actions.push({ seat, action: structuredClone(action) });
  g.revision++;
}
function resolveInternal(g: GameState, m: Manifest) {
  const p = g.pending;
  check(p && p.replies.every(Boolean), "仍在等待响应");
  const pending = p!;
  const priority = (c: ActionOption) =>
    c.type === "win"
      ? 3
      : c.type === "pung" || c.type === "kong"
        ? 2
        : c.type === "chow"
          ? 1
          : 0;
  const claims = pending.replies
    .map((c, seat) => ({ choice: c!, seat }))
    .filter((x) => priority(x.choice) > 0)
    .sort(
      (a, b) =>
        priority(b.choice) - priority(a.choice) ||
        ((a.seat - pending.source + g.hands.length) % g.hands.length) -
          ((b.seat - pending.source + g.hands.length) % g.hands.length),
    );
  const best = claims[0];
  g.pending = null;
  if (best?.choice.type === "win") {
    const win = winFor(g, best.seat, pending.tile, pending.kind === "robKong");
    check(win, "胡牌条件已变化");
    if (pending.kind === "robKong")
      remove(g, pending.source, [pending.tile.id]);
    else g.discards = g.discards.filter((d) => d.tile.id !== pending.tile.id);
    g.hands[best.seat].push(pending.tile);
    finish(g, best.seat, win);
    return;
  }
  if (pending.kind === "robKong") {
    const tiles = remove(g, pending.source, [pending.tile.id]),
      meld = g.melds[pending.source][pending.meldIndex!];
    meld.type = "kong";
    meld.tiles.push(...tiles);
    emit(g, { kind: "kong", seat: pending.source, tile: pending.tile });
    g.turn = pending.source;
    drawOrEnd(g, m, true);
    return;
  }
  if (best) {
    const tiles = remove(g, best.seat, best.choice.tileIds);
    g.discards = g.discards.filter((d) => d.tile.id !== pending.tile.id);
    g.melds[best.seat].push({
      type: best.choice.type as Meld["type"],
      tiles: [...tiles, pending.tile],
      from: pending.source,
      concealed: false,
    });
    emit(g, {
      kind: best.choice.type as "chow" | "pung" | "kong",
      seat: best.seat,
      tile: pending.tile,
      from: pending.source,
    });
    g.turn = best.seat;
    g.phase = "turn";
    g.lastDraw = null;
    g.afterKong = false;
    if (best.choice.type === "kong") drawOrEnd(g, m, true);
  } else {
    g.turn = (pending.source + 1) % g.hands.length;
    drawOrEnd(g, m);
  }
}
export function resolveResponses(g: GameState, m: Manifest) {
  act(g, m, g.pending?.source ?? g.turn, { type: "resolve" });
}
