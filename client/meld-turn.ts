import { Euler, MathUtils, Object3D, Quaternion, Vector3 } from "three";
import { place } from "./handling";

type Route = {
  id: string;
  kind?: string;
  from: Vector3;
  to: Vector3;
  startYaw: number;
  endYaw: number;
  startTilt: number;
  endTilt: number;
  startTone?: number;
  endTone?: number;
  order: number;
};

const { clamp, lerp, smoothstep } = MathUtils;
const rotation = (tilt: number, yaw: number) =>
  new Quaternion().setFromEuler(new Euler(tilt, yaw, 0, "YXZ"));

function liftedTile(route: Route) {
  const piece = new Object3D();
  const orientation = rotation(route.startTilt, route.startYaw);
  piece.position.copy(route.from);
  piece.quaternion.copy(orientation);
  piece.userData.kind = route.kind;
  piece.userData.before = route.startTone;
  piece.userData.patina = route.endTone;
  piece.userData.transition = 0;
  return {
    id: route.id,
    piece,
    path: {
      from: route.from,
      rotation: orientation,
      order: route.order,
      across: false,
    },
    to: route.to,
    rest: rotation(route.endTilt, route.endYaw),
    lane: 0,
  };
}

// Opening a set and retrieving the discard use the SAME palm. The first
// part of that reach gathers the player's tiles, the second crosses the
// wall to the public tile. Both share the queue's rescalable time base.
export class MeldTurn {
  readonly tiles;
  readonly duration: number;
  readonly releaseRow: number;
  readonly contact = new Object3D();
  private readonly palm = new Vector3();
  private readonly enter: number;
  private readonly gather?: {
    first: number;
    until: number;
    meet: Vector3;
  };
  private settled = false;
  constructor(routes: Route[]) {
    if (!routes.length) throw Error("An exposed set needs a tile");
    this.tiles = routes.map(liftedTile);
    // A caller may have sorted a chow in the reverse order to the
    // public set. Pass over the other tile, preserving both identities.
    const yaw = routes[0].endYaw;
    const along = (p: Vector3) => Math.cos(yaw) * p.x - Math.sin(yaw) * p.z;
    for (let i = 0; i < this.tiles.length; i++) {
      const tile = this.tiles[i];
      for (let j = 0; j < i; j++) {
        const prior = this.tiles[j];
        if (
          along(tile.path.from) < along(prior.path.from) &&
          tile.path.order !== 3
        )
          tile.lane = Math.max(tile.lane, prior.lane + 1);
      }
    }
    const travel = Math.max(...routes.map((r) => r.from.distanceTo(r.to)));
    // If an exposed pair straddles a hand, lift the farther piece first.
    // The second stays planted until the same hand reaches its edge.
    // The two meet above the rack, already in the order of the open set.
    const [a, b] = routes;
    if (routes.length === 2 && a.from.distanceTo(b.from) > 1.58) {
      const first = along(a.from) < along(b.from) ? 0 : 1;
      const lead = routes[first],
        other = routes[1 - first];
      const offset = Math.sign(along(lead.to) - along(other.to)) * 0.946;
      const meet = other.from
        .clone()
        .add(new Vector3(Math.cos(yaw) * offset, 0, -Math.sin(yaw) * offset));
      meet.y = 1.86;
      const join = 192 + 24 * meet.distanceTo(lead.from);
      const place = 267 + 24 * meet.distanceTo(lead.to);
      this.duration = 196 + join + place;
      this.enter = 196 / this.duration;
      this.gather = { first, meet, until: (196 + join) / this.duration };
      this.releaseRow = (196 + join * 0.982) / this.duration;
    } else {
      this.duration = 396 + Math.min(392, travel * 29);
      this.enter = 0.303;
      this.releaseRow = 0.46;
    }
  }
  has(id: string) {
    return this.tiles.some((tile) => tile.id === id);
  }
  sample(phase: number) {
    const pickup = this.gather;
    const join = pickup
      ? clamp((phase - this.enter) / (pickup.until - this.enter), 0, 1)
      : 0;
    const start = pickup?.until ?? this.enter;
    const seat = clamp((phase - start) / (1 - start), 0, 1);
    const p = pickup ? 0.21 * join + 0.79 * seat : seat;
    if (this.settled && p === 1) return p;
    this.settled = p === 1;
    for (const tile of this.tiles) {
      const { path, piece, to, rest, lane } = tile;
      if (pickup) {
        const first = tile === this.tiles[pickup.first];
        const take = first
          ? smoothstep(join, 0, 0.182)
          : smoothstep(join, 0.825, 1);
        // Turn only after the two upright tiles are together. Crossing
        // above the second tile also handles a reverse-ordered chow.
        const move = smoothstep(join, 0.18, 0.827);
        piece.position.copy(path.from);
        if (first) piece.position.lerp(pickup.meet, move);
        piece.position.y = lerp(path.from.y, 1.86, take);
        piece.quaternion.copy(path.rotation);
        if (seat > 0) {
          piece.position.lerp(to, smoothstep(seat, 0.035, 0.68));
          piece.quaternion.slerp(rest, smoothstep(seat, 0.014, 0.667));
          piece.position.y = lerp(1.86, to.y, smoothstep(seat, 0.624, 1));
        }
        piece.userData.transition = take;
        piece.userData.travel = take > 0 && seat < 0.96;
        continue;
      }
      place(path, piece.position, piece.quaternion, to, rest, p);
      if (lane && p < 1) {
        const above =
          smoothstep(p, 0, 0.206) * (1 - smoothstep(p, 0.756, 0.976));
        piece.position.y = lerp(piece.position.y, 1.86 + 1.238 * lane, above);
      }
      piece.userData.transition = smoothstep(p, 0.18, 0.77);
      piece.userData.travel = p > 0.043 && p < 0.95;
    }
    // Pinch a neighbouring pair across its width. When the player's
    // chosen tiles are far apart follow the leading piece until the
    // second edge is within reach; never stretch the fingers across a row.
    const index = pickup?.first ?? 0;
    const lead = this.tiles[index].piece;
    const adjacent = this.tiles[1 - index]?.piece;
    const g = this.contact;
    g.position.copy(lead.position);
    g.quaternion.copy(lead.quaternion);
    g.scale.set(1, 1, 1);
    if (adjacent) {
      const gap = lead.position.distanceTo(adjacent.position);
      const pair =
        (1 - smoothstep(gap, 0.955, 2.26)) *
        (pickup ? smoothstep(join, 0.807, 1) : 1);
      g.position.lerp(adjacent.position, pair * 0.5);
      g.quaternion.slerp(adjacent.quaternion, pair * 0.5);
      g.scale.x += Math.min(1, gap / 0.87) * pair;
    }
    return p;
  }

  // The wrist rises over the near rail, turns with the set, unclasps,
  // then continues into the next reach without disappearing at the seam.
  guide(phase: number, next: number, side: number, mirror: number) {
    const p = this.sample(phase);
    const enter = smoothstep(phase, 0, this.enter);
    const release = smoothstep(p, 0.817, 1);
    const curl =
      smoothstep(phase, this.enter * 0.51, this.enter * 1.06) * (1 - release);
    const angle = (-side * Math.PI) / 2;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const at = this.contact.position;
    const across = at.x * c - at.z * s;
    const outward = at.x * s + at.z * c;
    const x = lerp(3.85 * mirror, across, enter);
    const z = lerp(
      12.36,
      outward,
      smoothstep(phase, this.enter * 0.26, this.enter),
    );
    const flat = smoothstep(p, 0.155, 0.822);
    const sweep = smoothstep(next, 0, 0.284);
    const y =
      lerp(
        -2.5,
        at.y + 0.299 - 0.174 * flat,
        smoothstep(phase, 0, this.enter * 0.695),
      ) +
      1.51 * Math.sin(enter * Math.PI) +
      0.281 * release +
      2.17 * Math.sin(sweep * Math.PI);
    const away = Math.atan2(3.91 * mirror - x, Math.max(3.65, 14.41 - z));
    this.palm.set(c * x + s * z, y, c * z - s * x);
    return {
      palm: this.palm,
      wrist: angle + away * 0.47 + mirror * (0.21 * flat + 0.075 * release),
      roll: mirror * (0.13 + 0.181 * Math.sin(Math.PI * p) - 0.165 * release),
      tip: -0.28 - 0.084 * flat + 0.21 * Math.sin(p * Math.PI),
      curl: 0.34 + curl * (0.59 - 0.17 * flat) - 0.202 * release,
      pressure: curl,
      active: smoothstep(phase, 0, this.enter * 0.594),
      sweep,
      p,
    };
  }
}
