import type { Receipt } from "./receipts.js";
import {
  canonicalManifest,
  wallCut,
  TILE_KINDS,
  type Audit,
} from "./protocol.js";
export async function verifyAudit(
  a: Audit,
  receipt: Receipt | null,
): Promise<{ valid: boolean; message: string }> {
  try {
    if (!receipt) throw Error("缺少本机保存的局前承诺，无法验证");
    if (
      receipt.roundId !== a.manifest.roundId ||
      receipt.commitment !== a.commitment
    )
      throw Error("校验记录与本机局前承诺不一致");
    const bytes = new TextEncoder().encode(canonicalManifest(a.manifest));
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    if (hash !== a.commitment)
      return { valid: false, message: "牌墙或骰子与局前承诺不一致" };
    const m = a.manifest;
    if (
      m.version !== 1 ||
      m.rules !== "foundation-128-v1" ||
      ![3, 4].includes(m.seats.length) ||
      new Set(m.seats).size !== m.seats.length ||
      m.dealerSeat !== 0 ||
      m.wall.length !== 128 ||
      new Set(m.wall.map((t) => t.id)).size !== 128
    )
      throw Error("牌集合不完整");
    for (const kind of TILE_KINDS)
      if (m.wall.filter((t) => t.kind === kind).length !== 4)
        throw Error("牌种数量不正确");
    if (
      m.dice.length !== 2 ||
      m.dice.some((d) => !Number.isInteger(d) || d < 1 || d > 6)
    )
      throw Error("骰子点数无效");
    if (a.cut !== wallCut(m.dice, 0, 128)) throw Error("切口与骰子不一致");
    if (
      receipt.seats &&
      JSON.stringify(receipt.seats) !== JSON.stringify(m.seats)
    )
      throw Error("座位与局前记录不一致");
    if (
      receipt.dice &&
      (JSON.stringify(receipt.dice) !== JSON.stringify(m.dice) ||
        receipt.cut !== a.cut)
    )
      throw Error("骰子与本机记录不一致");
    if (a.events.length < (receipt.drawn ?? 0)) throw Error("拿牌记录被截断");
    for (const tile of receipt.observed ?? []) {
      const actual = m.wall.find((t) => t.id === tile.id);
      const event = a.events.find((e) => e.tileId === tile.id);
      if (
        !actual ||
        actual.kind !== tile.kind ||
        !event ||
        m.seats[event.seat] !== tile.ownerId
      )
        throw Error("已见牌与拿牌记录不一致");
    }
    const dealt = m.seats.length * 16 + 1;
    if (
      !["exhausted", "abandoned"].includes(a.status) ||
      (a.status === "exhausted" && a.events.length !== 120) ||
      (a.events.length !== 0 && a.events.length < dealt) ||
      a.events.length > 120
    )
      throw Error("拿牌数量无效");
    for (let i = 0; i < a.events.length; i++) {
      const e = a.events[i];
      const pos = (a.cut + i) % 128;
      if (e.seq !== i || e.position !== pos || e.tileId !== m.wall[pos].id)
        throw Error("拿牌顺序不一致");
      const expectedSeat =
        i < dealt - 1
          ? Math.floor(i / 4) % m.seats.length
          : i === dealt - 1
            ? 0
            : (i - dealt + 1) % m.seats.length;
      if (e.seat !== expectedSeat || e.type !== (i < dealt ? "deal" : "draw"))
        throw Error("拿牌座位或类型不一致");
    }
    return { valid: true, message: "牌墙、骰子与拿牌顺序均通过校验" };
  } catch (e) {
    return {
      valid: false,
      message: e instanceof Error ? e.message : "校验数据无效",
    };
  }
}
