import { act, startGame } from "../shared/game";
import type { Snapshot, Tile } from "../shared/protocol";
import { TILE_KINDS } from "../shared/tile-kinds";

export type Showdown = {
  roundId: string;
  winner: number;
  tile: Tile;
  source: number;
  method: "自摸" | "点炮" | "抢杠胡" | "杠上开花";
  hands: Tile[][];
};

// Only the completed hand comes with an audit. Replay that exact wall and
// the server's actions, never infer ownership from a public discard or the
// player's freely rearranged rack. Settlement and totals stay server-owned.
export function showdown(s: Snapshot): Showdown | null {
  const a = s.audit,
    winner = s.game?.settlement?.winner;
  if (
    winner == null ||
    !s.game?.win ||
    s.phase !== "exhausted" ||
    s.game?.phase !== "ended" ||
    !s.roundId ||
    a?.status !== "won" ||
    a.manifest.version !== 2 ||
    a.manifest.roundId !== s.roundId ||
    a.commitment !== s.commitment ||
    !a.actions?.length ||
    a.actions.length > 5000 ||
    a.manifest.seats.length !== s.capacity ||
    s.players.some((p) => a.manifest.seats[p.seat] !== p.id)
  )
    return null;
  try {
    const game = startGame(a.manifest);
    for (const { seat, action } of a.actions.slice(0, -1))
      act(game, a.manifest, seat, action);
    // Resolve transfers the exact winning discard (or robbed fourth tile)
    // and clears pending. On a self-draw lastDraw includes the dealer's 17th.
    const claim = game.pending;
    const tile = claim?.tile ?? game.lastDraw;
    const last = a.actions.at(-1)!;
    act(game, a.manifest, last.seat, last.action);
    if (
      !tile ||
      game.settlement?.winner !== winner ||
      !game.hands[winner].some((t) => t.id === tile.id) ||
      s.players.some((p) => game.hands[p.seat].length !== p.handCount)
    )
      return null;
    const hands = game.hands.map((hand) =>
      hand
        .slice()
        .sort(
          (x, y) =>
            Number(x.id === tile.id) - Number(y.id === tile.id) ||
            TILE_KINDS.indexOf(x.kind) - TILE_KINDS.indexOf(y.kind),
        ),
    );
    return {
      roundId: s.roundId,
      winner,
      hands,
      tile,
      source: claim?.source ?? winner,
      method: claim
        ? claim.kind === "robKong"
          ? "抢杠胡"
          : "点炮"
        : game.afterKong
          ? "杠上开花"
          : "自摸",
    };
  } catch {
    // Incomplete/incompatible archives must never prevent continuing play.
    return null;
  }
}
