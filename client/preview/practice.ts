import { reorderHand, rowLayout } from "../../shared/hand-row";
import { PUBLIC_BOUNDS, resolveTiles } from "../../server/physics";
import type { TablePosition } from "../TableScene";

// One throw from the end of the sanitised replay. No socket, turn timer,
// opponent cards, random deal or room storage. Use the same pure collision
// solver as a live room and keep each snapshot immutable for the renderer.
export class Practice {
  position: TablePosition;
  private played?: { id: string; index: number };
  constructor(base: TablePosition) {
    this.position = { ...base, turnId: base.myId };
  }
  get canReturn() {
    return !!this.played;
  }
  private count(next: TablePosition) {
    next.players.find((p) => p.id === next.myId)!.handCount = next.hand.length;
    rowLayout(next.hand);
  }
  move(command: Record<string, unknown>) {
    const { type, tileId, x, z, angle } = command;
    if (
      typeof tileId !== "string" ||
      typeof x !== "number" ||
      typeof z !== "number" ||
      typeof angle !== "number" ||
      ![x, z, angle].every(Number.isFinite)
    )
      return false;
    const next = structuredClone(this.position);
    if (type === "moveHand" || type === "discard") {
      const index = next.hand.findIndex((t) => t.id === tileId);
      if (index < 0) return false;
      if (type === "moveHand") reorderHand(next.hand, tileId, x);
      else {
        if (this.played) return false;
        this.played = { id: tileId, index };
        const [tile] = next.hand.splice(index, 1);
        this.count(next);
        next.turnId = null;
        next.publicTiles.push({
          ...tile,
          x,
          z,
          angle,
          ownerId: next.myId,
          vx: 0,
          vz: 0,
        });
      }
    } else if (type === "movePublic") {
      const tile = next.publicTiles.find((t) => t.id === tileId);
      if (!tile || tile.ownerId !== next.myId) return false;
      Object.assign(tile, { x, z, angle });
    } else return false;
    if (type !== "moveHand")
      resolveTiles(next.publicTiles, PUBLIC_BOUNDS, 0.86, 1.18, tileId);
    this.position = next;
    return true;
  }
  takeBack() {
    if (!this.played) return false;
    const { id, index } = this.played;
    const next = structuredClone(this.position);
    const at = next.publicTiles.findIndex((t) => t.id === id);
    const [tile] = next.publicTiles.splice(at, 1);
    next.hand.splice(index, 0, { id, kind: tile.kind, x: 0, z: 8, angle: 0 });
    this.count(next);
    next.turnId = next.myId;
    this.played = undefined;
    this.position = next;
    return true;
  }
}
