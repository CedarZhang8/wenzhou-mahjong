import type { Snapshot, Tile } from "./protocol.js";
export type Receipt = {
  roundId: string;
  commitment: string;
  seats?: string[];
  dice?: [number, number] | null;
  cut?: number | null;
  observed?: (Tile & { ownerId: string })[];
  drawn?: number;
};
export function observeReceipt(
  previous: Receipt | null,
  s: Snapshot,
): Receipt | null {
  if (!s.roundId || !s.commitment) return null;
  const seats = [...s.players].sort((a, b) => a.seat - b.seat).map((p) => p.id);
  if (
    previous &&
    (previous.roundId !== s.roundId ||
      previous.commitment !== s.commitment ||
      JSON.stringify(previous.seats) !== JSON.stringify(seats))
  )
    throw Error("牌墙承诺或座位发生变化");
  if (
    previous?.dice &&
    (JSON.stringify(previous.dice) !== JSON.stringify(s.dice) ||
      previous.cut !== s.cut)
  )
    throw Error("开牌骰子或切口发生变化");
  const observed = new Map((previous?.observed ?? []).map((t) => [t.id, t]));
  for (const t of [
    ...s.hand.map((t) => ({ ...t, ownerId: s.myId })),
    ...s.publicTiles,
  ]) {
    const old = observed.get(t.id);
    if (old && (old.kind !== t.kind || old.ownerId !== t.ownerId))
      throw Error("已见牌发生变化");
    observed.set(t.id, { id: t.id, kind: t.kind, ownerId: t.ownerId });
  }
  return {
    roundId: s.roundId,
    commitment: s.commitment,
    seats,
    dice: s.dice,
    cut: s.cut,
    observed: [...observed.values()],
    drawn: Math.max(previous?.drawn ?? 0, 128 - s.remaining),
  };
}
