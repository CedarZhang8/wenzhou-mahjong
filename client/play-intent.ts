import type { Snapshot } from "../shared/protocol";

// A drag can become less privileged as the game advances, never more.
// Offline practice has no turn index. Its controller handles a single throw.
export type TurnState = Pick<
  Snapshot,
  "phase" | "paused" | "turnId" | "myId"
> & {
  turnIndex?: number;
  pendingAction?: boolean;
  game?: { phase: string | null };
};
export function discardTurn(s: TurnState | null, pending: boolean) {
  return s?.phase === "playing" &&
    !s.pendingAction &&
    !pending &&
    !s.paused &&
    s.turnId === s.myId &&
    (!s.game || s.game.phase === "turn")
    ? (s.turnIndex ?? 0)
    : null;
}

export function stillEligible(
  start: number | null,
  s: TurnState | null,
  pending: boolean,
) {
  return start !== null && start === discardTurn(s, pending);
}

export function decisionKey(s: Snapshot | null) {
  return s?.phase === "playing" && s.game?.response
    ? [s.roomId, s.roundId, s.game.revision, s.game.response.tile.id].join("/")
    : null;
}

export function needsResponse(s: Snapshot | null) {
  return !!(
    s?.phase === "playing" &&
    s.game?.response &&
    !s.game.response.answered &&
    s.game.options.length
  );
}

export function turnKey(s: Snapshot | null) {
  if (!s || s.phase !== "playing") return null;
  if (needsResponse(s)) return decisionKey(s);
  if (s.turnId === s.myId && (!s.game || s.game.phase === "turn"))
    return [s.roomId, s.roundId, "turn", s.turnIndex].join("/");
  return null;
}

export type RackStep = { id: string; to: number };
export function projectedHand<T extends { id: string }>(
  hand: T[],
  steps: readonly RackStep[],
) {
  if (!steps.length) return hand;
  const order = hand.slice();
  for (const step of steps) {
    const from = order.findIndex((t) => t.id === step.id);
    if (from < 0 || !order[step.to] || from === step.to) continue;
    const [tile] = order.splice(from, 1);
    order.splice(step.to, 0, tile);
  }
  return order;
}
