import { TILE_KINDS } from "./protocol.js";
export type RuleMeld = {
  type: "chow" | "pung" | "kong";
  kinds: string[];
  concealed?: boolean;
};
export type WinResult = {
  multiplier: 1 | 2 | 4;
  patterns: string[];
  hard: boolean;
};
export type WinContext = {
  wild: string;
  selfDraw: boolean;
  robKong?: boolean;
  afterKong?: boolean;
  heavenly?: boolean;
  earthly?: boolean;
  before?: string[];
};
export const naturalKind = (kind: string, wild: string) =>
  kind === "z7" && wild !== "z7" ? wild : kind;
function counts(kinds: string[], wild: string, useWild: boolean) {
  const c = TILE_KINDS.map(() => 0);
  let w = 0;
  for (const k of kinds) {
    if (useWild && k === wild) w++;
    else {
      const i = TILE_KINDS.indexOf(naturalKind(k, wild));
      if (i < 0) return null;
      c[i]++;
    }
  }
  return { c, w };
}
function groups(
  c: number[],
  w: number,
  onlyPung: boolean,
  memo = new Map<string, boolean>(),
): boolean {
  const i = c.findIndex((n) => n > 0);
  if (i < 0) return w % 3 === 0;
  const key = c.join(",") + ":" + w;
  const old = memo.get(key);
  if (old !== undefined) return old;
  // Include at least one copy of the first remaining natural tile in this meld.
  for (let n = 1; n <= Math.min(3, c[i]); n++)
    if (3 - n <= w) {
      c[i] -= n;
      const ok = groups(c, w - (3 - n), onlyPung, memo);
      c[i] += n;
      if (ok) {
        memo.set(key, true);
        return true;
      }
    }
  if (!onlyPung && i < 27)
    for (
      let start = Math.max(Math.floor(i / 9) * 9, i - 2);
      start <= Math.min(i, Math.floor(i / 9) * 9 + 6);
      start++
    ) {
      const used: number[] = [];
      let missing = 0;
      for (let j = start; j < start + 3; j++) {
        if (c[j]) {
          c[j]--;
          used.push(j);
        } else missing++;
      }
      const ok = missing <= w && groups(c, w - missing, onlyPung, memo);
      used.forEach((j) => c[j]++);
      if (ok) {
        memo.set(key, true);
        return true;
      }
    }
  memo.set(key, false);
  return false;
}
function standard(
  kinds: string[],
  melds: RuleMeld[],
  wild: string,
  useWild: boolean,
  pung = false,
) {
  if (
    kinds.length !== 17 - melds.length * 3 ||
    (pung && melds.some((m) => m.type === "chow"))
  )
    return false;
  const v = counts(kinds, wild, useWild);
  if (!v) return false;
  const { c, w } = v;
  if (w >= 2 && groups(c, w - 2, pung)) return true;
  for (let i = 0; i < c.length; i++)
    for (let n = 1; n <= Math.min(2, c[i]); n++)
      if (2 - n <= w) {
        c[i] -= n;
        const ok = groups(c, w - (2 - n), pung);
        c[i] += n;
        if (ok) return true;
      }
  return false;
}
function eight(
  kinds: string[],
  melds: RuleMeld[],
  wild: string,
  useWild: boolean,
) {
  if (melds.length || kinds.length !== 17) return false;
  const v = counts(kinds, wild, useWild);
  if (!v) return false;
  const pairs = v.c.reduce((s, n) => s + Math.floor(n / 2), 0),
    odd = v.c.filter((n) => n % 2).length;
  const matched = Math.min(odd, v.w);
  return pairs + matched + Math.floor((v.w - matched) / 2) >= 8;
}
export function evaluateWin(
  kinds: string[],
  melds: RuleMeld[],
  ctx: WinContext,
): WinResult | null {
  if (kinds.length !== 17 - 3 * melds.length) return null;
  const hardStandard = standard(kinds, melds, ctx.wild, false),
    softStandard = standard(kinds, melds, ctx.wild, true);
  const hardEight = eight(kinds, melds, ctx.wild, false),
    softEight = eight(kinds, melds, ctx.wild, true);
  const wilds = kinds.filter((k) => k === ctx.wild).length;
  if (!softStandard && !softEight && wilds < 3) return null;
  // Running-horse restriction concerns the 16-tile waiting hand, never the winning tile alone.
  const waiting = ctx.before;
  const horse =
    waiting &&
    TILE_KINDS.every(
      (k) =>
        standard([...waiting, k], melds, ctx.wild, true) ||
        eight([...waiting, k], melds, ctx.wild, true),
    );
  if (horse && !ctx.selfDraw) return null;
  const hard = hardStandard || hardEight;
  let multiplier: 1 | 2 | 4 = 1;
  const patterns: string[] = [];
  const add = (name: string, n: 1 | 2 | 4) => {
    patterns.push(name);
    if (n > multiplier) multiplier = n;
  };
  if (hard) add(wilds ? "财神归位" : "无财神", 2);
  if (ctx.selfDraw) add("自摸", 2);
  if (horse) add("跑马", 2);
  if (softEight) add(hardEight ? "硬八对" : "软八对", hardEight ? 4 : 2);
  if (wilds >= 3)
    add(
      softStandard || softEight ? "三财神胡" : "三财神推倒",
      softStandard || softEight ? 4 : 2,
    );
  if (ctx.robKong) add("抢杠胡", 2);
  if (standard(kinds, melds, ctx.wild, true, true))
    add(wilds ? "有财碰碰胡" : "无财碰碰胡", 4);
  if (softStandard || softEight) {
    const natural = [
      ...kinds.filter((k) => k !== ctx.wild),
      ...melds.flatMap((m) => m.kinds),
    ].map((k) => naturalKind(k, ctx.wild));
    if (
      natural.length &&
      natural.every((k) => k[0] === natural[0][0] && k[0] !== "z")
    )
      add("清一色", 4);
  }
  if (ctx.afterKong && ctx.selfDraw) add("杠上开花", 4);
  if (ctx.heavenly) add("天胡", 4);
  if (ctx.earthly) add("地胡", 4);
  if (!patterns.length) patterns.push("软牌");
  return { multiplier, patterns, hard };
}
export type ScoreRow = {
  seat: number;
  win: number;
  wild: number;
  kong: number;
  total: number;
};
export type Settlement = {
  winner: number | null;
  multiplier: number;
  rows: ScoreRow[];
  transfers: {
    from: number;
    to: number;
    amount: number;
    reason: "胡牌" | "财神" | "明杠" | "暗杠";
  }[];
};
export function settle(input: {
  seats: number;
  dealer: number;
  base: number;
  winner: number | null;
  multiplier: number;
  wildCounts: number[];
  kongs: { seat: number; concealed: boolean }[];
}): Settlement {
  const { seats, dealer, base, winner, multiplier, wildCounts, kongs } = input;
  const rows = Array.from({ length: seats }, (_, seat) => ({
    seat,
    win: 0,
    wild: 0,
    kong: 0,
    total: 0,
  }));
  const transfers: Settlement["transfers"] = [];
  const pay = (
    from: number,
    to: number,
    amount: number,
    reason: Settlement["transfers"][number]["reason"],
    field: "win" | "wild" | "kong",
  ) => {
    if (!amount) return;
    rows[from][field] -= amount;
    rows[to][field] += amount;
    transfers.push({ from, to, amount, reason });
  };
  if (winner !== null)
    for (let i = 0; i < seats; i++)
      if (i !== winner)
        pay(
          i,
          winner,
          (i === dealer || winner === dealer ? base : 1) * multiplier,
          "胡牌",
          "win",
        );
  for (let to = 0; to < seats; to++)
    for (let from = 0; from < seats; from++)
      if (from !== to)
        pay(
          from,
          to,
          wildCounts[to] * (winner === to && multiplier === 4 ? 2 : 1),
          "财神",
          "wild",
        );
  if (winner !== null)
    for (const kong of kongs)
      for (let i = 0; i < seats; i++)
        if (i !== kong.seat)
          pay(
            i,
            kong.seat,
            kong.concealed ? 2 : 1,
            kong.concealed ? "暗杠" : "明杠",
            "kong",
          );
  rows.forEach((r) => (r.total = r.win + r.wild + r.kong));
  return { winner, multiplier, rows, transfers };
}
export function nextDealer(
  dealer: number,
  base: number,
  streak: number,
  winner: number | null,
  seats: number,
) {
  const rotated = streak >= 3 || (winner !== null && winner !== dealer);
  return {
    dealer: rotated ? (dealer + 1) % seats : dealer,
    base: rotated ? 2 : Math.min(8, base + 2),
    streak: rotated ? 1 : streak + 1,
    rotated,
  };
}
