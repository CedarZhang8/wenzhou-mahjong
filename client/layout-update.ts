import type { TablePosition } from "./TableScene";

// WebSocket snapshots are immutable. A moving discard or a timer update
// must not cause the rack, wall and picking meshes to be rebuilt. Compare
// only public geometry and this seat's hand, without serialising the room.
export function layoutUpdate(before: TablePosition, next: TablePosition) {
  const a = before.game,
    b = next.game;
  if (
    before.roomId !== next.roomId ||
    before.roundId !== next.roundId ||
    before.phase !== next.phase ||
    before.myId !== next.myId ||
    before.reveal !== next.reveal ||
    before.replay !== next.replay ||
    before.dice?.[0] !== next.dice?.[0] ||
    before.dice?.[1] !== next.dice?.[1] ||
    before.players.length !== next.players.length ||
    before.hand.length !== next.hand.length ||
    before.publicTiles.length !== next.publicTiles.length ||
    before.wallPositions.length !== next.wallPositions.length ||
    a?.motions.at(-1)?.id !== b?.motions.at(-1)?.id ||
    a?.dealer !== b?.dealer ||
    a?.indicator?.position !== b?.indicator?.position ||
    a?.indicator?.tile.kind !== b?.indicator?.tile.kind ||
    a?.melds.length !== b?.melds.length
  )
    return "rebuild";
  for (let i = 0; i < next.players.length; i++) {
    const p = before.players[i],
      q = next.players[i];
    if (p.id !== q.id || p.seat !== q.seat || p.handCount !== q.handCount)
      return "rebuild";
  }
  if (a && b)
    for (let i = 0; i < b.melds.length; i++) {
      const m = a.melds[i],
        n = b.melds[i];
      if (m.seat !== n.seat || m.tiles.length !== n.tiles.length)
        return "rebuild";
      for (let j = 0; j < n.tiles.length; j++) {
        const u = m.tiles[j],
          v = n.tiles[j];
        if (u?.id !== v?.id || u?.kind !== v?.kind) return "rebuild";
      }
    }
  for (let i = 0; i < next.wallPositions.length; i++)
    if (before.wallPositions[i] !== next.wallPositions[i]) return "rebuild";
  for (let i = 0; i < next.hand.length; i++) {
    const h = before.hand[i],
      k = next.hand[i];
    if (
      h.id !== k.id ||
      h.kind !== k.kind ||
      h.x !== k.x ||
      h.angle !== k.angle
    )
      return "rebuild";
  }
  let moved = false;
  for (let i = 0; i < next.publicTiles.length; i++) {
    const p = before.publicTiles[i],
      q = next.publicTiles[i];
    if (p.id !== q.id || p.kind !== q.kind || p.ownerId !== q.ownerId)
      return "rebuild";
    if (p.x !== q.x || p.z !== q.z || p.angle !== q.angle) moved = true;
  }
  return moved ? "discards" : "unchanged";
}
