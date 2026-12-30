import * as T from "three";
import type { Hands } from "./hands";
import type { MeldTurn } from "./meld-turn";
import type { TileBatch } from "./tile-batch";
import type { Pose } from "../shared/protocol";
import type { Cue } from "./foley";
import { progress } from "./transfer";
import { adjacentSlots } from "./placement";

export type Transfer = {
  side: number;
  draw: boolean;
  claim?: boolean;
  uncover?: MeldTurn;
  target: string;
  from: T.Vector3;
  to: T.Vector3;
  startYaw: number;
  endYaw: number;
  startTilt: number;
  endTilt: number;
  kind?: string;
  startTone?: number;
  endTone?: number;
  slide?: Pose;
  neighbors?: readonly Pose[];
  beside?: { id: string; at: T.Vector3; tilt: number; yaw: number };
};
type Take = Transfer & {
  picked?: boolean;
  landed?: boolean;
  start: number;
  end: number;
  prefix: number;
  piece: T.Object3D;
};

const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const smooth = (t: number, a = 0, b = 1) => T.MathUtils.smoothstep(t, a, b);
const shortest = (start: number, end: number) =>
  start + Math.atan2(Math.sin(end - start), Math.cos(end - start));

// Approach an exposed wall tile from the open end of its row. These
// offsets are measured along the wall, towards the rack, and up. They
// position the palm while the thumb and index find the two bevels.
// Yaw is relative to the viewer, with roll mirrored by the hand.
type Pickup = readonly [
  along: number,
  out: number,
  height: number,
  yaw: number,
  tilt: number,
  roll: number,
];
const rightBank: Pickup = [-0.68, -0.251, 0.443, -0.389, -0.24, 0.113];
const leftBank: Pickup = [-0.68, -0.38, 0.513, 0.059, -1.103, 0.097];
const nearRight: Pickup = [-0.387, -0.672, 0.53, 0.18, -0.727, 0.097];
const nearLeft: Pickup = [-0.712, -0.661, 0.413, 0.032, -1.103, -0.385];
const farRight: Pickup = [-0.68, -0.672, 0.416, 0.048, -0.23, -0.385];
const farLeft: Pickup = [-0.11, -0.795, 0.526, -0.071, -0.17, 0.333];
function pickupPose(bank: number, mirror: number): Pickup {
  if (bank === 1) return rightBank;
  if (bank === -1) return leftBank;
  if (bank === 0) return mirror > 0 ? nearRight : nearLeft;
  return mirror > 0 ? farRight : farLeft;
}

// Project a rounded tile onto the row axis, including its tilt. Only
// the rendering pose reacts to the arriving edge. Hand order and the
// pointer hit mesh always stay on the authoritative rack.
function halfSpan(q: T.Quaternion) {
  const { x, y, z, w } = q;
  return (
    0.058 +
    0.362 * Math.abs(1 - 2 * (y * y + z * z)) +
    0.512 * Math.abs(2 * (x * y - z * w)) +
    0.182 * Math.abs(2 * (x * z + y * w))
  );
}
// A discard and the next draw can arrive in ONE snapshot. Keep a physical
// timeline for them without delaying the network, controls or acknowledgments.
export class Movements {
  private queue: Take[] = [];
  private clock = 0;
  private neighbour = new T.Object3D();
  private touched?: Transfer["beside"];
  rackPose(id: string, mesh: T.Object3D) {
    if (
      this.touched?.id !== id ||
      this.touched.at.distanceToSquared(mesh.position) > 0.0036
    )
      return mesh;
    this.neighbour.userData = mesh.userData;
    return this.neighbour;
  }
  constructor(
    private actor: Hands,
    private sound?: (name: Cue, side: number) => void,
  ) {}
  clear() {
    this.touched = undefined;
    this.queue = [];
    this.actor.hide();
  }
  has(id: string) {
    return this.queue.some((x) => x.target === id || x.uncover?.has(id));
  }
  holdRow(now: number) {
    return this.queue.some(
      (op) =>
        op.side === 0 &&
        op.uncover &&
        now <
          op.start + (op.end - op.start) * op.prefix * op.uncover.releaseRow,
    );
  }
  get busy() {
    return this.queue.length > 0;
  }
  // Only let the rack proxy take over after the fingers have opened.
  // A queued draw still lives on the wall, not at its destination.
  arriving(id: string) {
    return this.queue.some(
      (op) =>
        op.uncover?.has(id) ||
        (op.target === id &&
          this.clock <
            op.start + (op.end - op.start) * (0.93 + op.prefix * 0.07)),
    );
  }
  // A drawn back can become a public discard before the reach finishes.
  // Retain its anonymous material until the second action begins.
  handoff(loose: string, revealed: string) {
    for (const op of this.queue) {
      if (op.draw && !op.claim && op.target === loose) op.target = revealed;
    }
  }
  private retain(keep: (op: Take) => boolean, now: number) {
    let cursor = now;
    this.queue = this.queue.filter((op) => {
      if (!keep(op)) return false;
      // If an obsolete step was cancelled, close the hole before the
      // next step. Never jump a motion that has already started.
      if (op.start > cursor) {
        op.end -= op.start - cursor;
        op.start = cursor;
      }
      cursor = Math.max(cursor, op.end);
      return true;
    });
  }
  cancel(id: string, now = this.clock) {
    this.touched = undefined;
    for (const op of this.queue)
      if (op.beside?.id === id) op.beside = undefined;
    this.retain((op) => op.target !== id, now);
  }
  reconcile(visible: ReadonlySet<string>, now = this.clock) {
    for (const op of this.queue)
      if (op.uncover?.tiles.some(({ id }) => !visible.has(id)))
        op.uncover = undefined;
    this.retain((op) => visible.has(op.target), now);
  }
  enqueue(op: Transfer, now: number) {
    // A discard that is immediately claimed is the *same* tile in transit.
    // Preserve its first landing, even if both messages arrived in one frame.
    const continuation =
      !op.draw &&
      this.queue.some(
        (q) =>
          q.target === op.target && q.draw && !q.claim && q.side === op.side,
      );
    if (!op.claim && !continuation) this.cancel(op.target, now);
    const start = Math.max(now, this.queue.at(-1)?.end ?? now);
    const distance = op.from.distanceTo(op.to);
    // Lifting a nearby tile takes less travel but still requires a
    // full reach and release. A local drop never enters this queue.
    const close = 1 - smooth(distance, 3, 9);
    const preparation = op.uncover?.duration ?? 0;
    const end =
      start +
      preparation +
      (op.draw
        ? op.side === 0
          ? op.claim
            ? 935
            : 1110
          : 960 + 84 * close
        : 849 + 49 * close) +
      Math.min(222, distance * (op.draw ? 16 : 13));
    const piece = new T.Object3D();
    piece.userData.kind = op.kind;
    piece.userData.patina = op.startTone ?? 0.5;
    piece.position.copy(op.from);
    piece.rotation.set(op.startTilt, op.startYaw, 0, "YXZ");
    this.queue.push({
      ...op,
      start,
      end,
      prefix: preparation / (end - start),
      piece,
    });
    // Bound the visual backlog after a burst of packets. Scale both
    // timestamps about *now*, so even a mid-grasp pose is unchanged.
    // The same timeline also keeps a discard and its claim continuous.
    const remaining = end - now;
    const windowMs = 2180;
    if (remaining <= windowMs) return remaining;
    const ratio = windowMs / remaining;
    for (const step of this.queue) {
      step.start = now + (step.start - now) * ratio;
      step.end = now + (step.end - now) * ratio;
    }
    return windowMs;
  }
  advance(now: number, proxies?: ReadonlyMap<string, T.Object3D>) {
    this.clock = now;
    this.touched = undefined;
    this.actor.hide();
    let changed = false;
    while (this.queue[0] && this.queue[0].end <= now) {
      this.queue.shift();
      changed = true;
    }
    const head = this.queue[0];
    if (head && head.start <= now) {
      // The player can reorder a different tile or tilt the camera while
      // drawing. Aim for the same eased proxy the rack will show at handoff.
      // A remote draw must still visit its anonymous rack before a discard.
      const rack =
        head.side === 0 && head.draw && !head.claim
          ? proxies?.get(head.target)
          : undefined;
      if (rack && head.beside) {
        const edge = head.beside;
        const other = proxies!.get(edge.id);
        if (
          !other ||
          !adjacentSlots(other.position.x, rack.position.x) ||
          Math.abs(rack.position.z - other.position.z) > 0.16 ||
          Math.abs(other.position.y - rack.position.y) > 0.06
        )
          head.beside = undefined;
        else {
          edge.at.copy(other.position);
          edge.tilt = 2 * Math.atan2(other.quaternion.x, other.quaternion.w);
        }
      }
      this.pose(head, now, rack);
    }
    return changed;
  }
  submit(factory: TileBatch) {
    for (const op of this.queue) {
      if (this.queue.find((piece) => piece.target === op.target) === op)
        factory.add(op.piece);
      if (op.uncover)
        for (const { id, piece } of op.uncover.tiles) {
          if (!this.queue.some((prior) => prior.target === id))
            factory.add(piece);
        }
    }
  }
  private pose(op: Take, now: number, rack?: T.Object3D) {
    const { from, startYaw, endYaw, startTilt, side, draw, piece } = op;
    const to = rack?.position ?? op.to;
    // The rack has only Y yaw followed by X tilt, no roll.
    const endTilt = rack
      ? 2 * Math.atan2(rack.quaternion.x, rack.quaternion.w)
      : op.endTilt;
    const time = (now - op.start) / (op.end - op.start);
    const t = Math.max(0, (time - op.prefix) / (1 - op.prefix));
    const near = side === 0 && draw && !op.claim;
    const { contact, release, u, along, lift, pressure, landing } = progress(
      draw,
      t,
      near,
    );
    // Follow the *actual* contact frames, including a compressed queue
    // after a burst of packets. A cancelled reach has no pending timers.
    if (this.sound) {
      if (!op.picked && t >= contact) {
        op.picked = true;
        if (t < contact + 0.145) this.sound(op.claim ? "brush" : "pick", side);
      }
      if (!op.landed && t >= release) {
        op.landed = true;
        if (t < release + 0.175)
          this.sound(op.claim ? "meld" : draw ? "settle" : "drop", side);
      }
    }
    const homeAngle = (-side * Math.PI) / 2;
    const c = Math.cos(homeAngle),
      s = Math.sin(homeAngle);
    const reach = from.distanceTo(to);
    const mirror =
      side === 3
        ? -1
        : op.claim || side === 1
          ? 1
          : from.x * c - from.z * s < -1.9
            ? -1
            : 1;
    // Briefly turn the new face toward its owner above the rack. The
    // hidden hands of the other players never have a face in this pose.
    const inspect = near
      ? smooth(u, 0.11, 0.54) * (1 - smooth(u, 0.65, 0.994))
      : 0;
    const turnPalm = near
      ? smooth(u, 0.015, 0.53) * (1 - smooth(u, 0.61, 0.94))
      : 0;
    const bias = draw ? -0.28 : side === 1 ? 0.218 : -0.218;
    piece.userData.travel = u > 0.01 && u < 0.99;
    piece.userData.patina = op.endTone ?? 0.5;
    piece.userData.before = op.startTone ?? 0.5;
    piece.userData.transition = smooth(u, 0.17, 0.68);
    piece.position.copy(from).lerp(to, along);
    piece.position.x += lift * bias * c;
    piece.position.z -= lift * bias * s;
    piece.position.y += lift * (1.13 + Math.min(0.94, reach * 0.094));
    if (near) {
      // Start a lower draw vertically. Clear the high edge of the next
      // stack before turning the face toward the player.
      const bottom = 1 - smooth(from.y, 0.24, 0.72);
      const liftOut = smooth(t, contact, 0.38) * (1 - smooth(t, 0.398, 0.49));
      piece.position.y += 0.302 * bottom * liftOut;
    }
    const turn = near
      ? smooth(u, 0.11, 0.556)
      : smooth(u, draw ? 0.235 : 0.125, draw ? 0.87 : 0.8);
    let tilt = T.MathUtils.lerp(startTilt, endTilt, turn);
    let yaw = T.MathUtils.lerp(startYaw, shortest(startYaw, endYaw), turn);
    piece.position.x -= inspect * 1.48 * mirror;
    piece.position.z -= inspect * 0.41;
    piece.position.y += inspect * 0.46;
    yaw -= inspect * 0.21 * mirror;
    tilt += inspect * (-0.526 - endTilt);
    // On a long return of the arm, roll the opposing fingertips around
    // the corner at different times. At the near edge let the thumb go
    // first so the index can still guide the discard along the cloth.
    piece.userData.sideDraw = (side === 3 || side === 1) && draw && !op.claim;
    piece.userData.longReach = side === 2 && draw && !op.claim;
    // Across the right wall, reach over the rack and hold the two
    // exposed edges until there is clearance for a change of grip.
    const acrossStack = piece.userData.longReach && Math.sin(startYaw) > 0.9;
    piece.userData.clearStack = acrossStack ? 1 - smooth(t, 0.398, 0.484) : 0;
    // After the first vertical lift, the far player turns the piece
    // in towards the chest. Start the wrist before the free fingers
    // open. Settle the piece back to its exact destination pose.
    const bank = 1 - 0.79 * smooth(Math.cos(startYaw - homeAngle), 0.3, 0.95);
    const reading = piece.userData.longReach
      ? bank * smooth(u, 0.228, 0.549) * (1 - smooth(u, 0.621, 0.907))
      : 0;
    if (reading) {
      piece.position.x -= 0.53 * mirror * reading;
      piece.position.y += 0.468 * reading;
      piece.position.z += 0.233 * reading;
      yaw -= 0.427 * reading * mirror;
      tilt -= 0.661 * reading;
    }
    piece.userData.setting = !draw && side === 1;
    piece.userData.release = !draw ? side : 0;
    piece.userData.neighbors = op.neighbors;
    const guide = near && mirror > 0 ? smooth(u, 0.525, 0.868) : 0;
    // Roll the index over the top corner on the way down. The thumb
    // finishes seating the piece while both fingers still have purchase.
    piece.userData.guide = guide;
    piece.userData.inspect = near;
    piece.userData.clearThumb =
      near && mirror < 0 ? smooth(t, 0.734, 0.807) : 0;
    // Pause on the outside corner before the forefinger nudges the
    // new end tile flush. Keep the row still until the wrist leaves.
    const settle = near
      ? 1 -
        0.81 * smooth(landing, 0.061, 0.704) -
        0.19 * smooth(landing, 0.69, 1)
      : 1 -
        (side === 2 ? 0.589 : 0.855) *
          smooth(landing, 0.052, side === 2 ? 0.599 : 0.749) -
        (side === 2 ? 0.411 : 0.145) *
          smooth(landing, side === 2 ? 0.612 : 0.73, side === 2 ? 0.998 : 0.98);
    const stop = draw ? settle : (1 - landing) ** 2;
    const bounce = Math.sin(landing * Math.PI * 2.4) * stop;
    if (op.claim) {
      tilt += 0.056 * lift;
      piece.position.y += 0.045 * Math.abs(bounce);
    } else if (draw) {
      const into = smooth(u, 0.62, 0.91) * stop;
      // Touch down outside the row, seat the bottom edge, then nudge
      // flush with the rack before the thumb and index let go.
      const align = side <= 1 ? 1 : -1;
      // Reaching across with the left hand puts the thumb on the
      // inside. Approach just in front of that neighbour until release.
      const gap =
        side === 0
          ? (mirror < 0 ? 0.492 : 0.156) * (1 - Math.abs(Math.sin(endTilt)))
          : 0.196;
      piece.position.x +=
        (s * gap + c * (0.311 - 0.067 * guide) * align) * into;
      piece.position.z +=
        (c * gap - s * (0.311 - 0.067 * guide) * align) * into;
      // The far player sees the end of the row very obliquely.
      // Tip the piece in on its leading edge, rotate it square, then
      // make the last lateral correction with the index finger.
      const far = side === 2 ? smooth(u, 0.68, 0.97) : 0;
      if (far) {
        const push = far * (1 - smooth(landing, 0.41, 0.97));
        piece.position.x += c * align * 0.124 * push;
        piece.position.z -= s * align * 0.124 * push;
        yaw += align * 0.142 * far * (1 - smooth(landing, 0.11, 0.616));
      }
      yaw += align * (0.229 - 0.06 * guide) * into;
      tilt += (0.136 - 0.078 * guide) * into + 0.046 * bounce;
      piece.position.y += 0.034 * Math.abs(bounce) + 0.013 * into;
    } else if (op.slide) {
      const coast = smooth(u, 0.32, 0.94);
      const slide = coast * (1 - landing) ** 2;
      piece.position.x += op.slide.x * slide;
      piece.position.z += op.slide.z * slide;
      piece.position.y += 0.068 * Math.abs(bounce);
      tilt += 0.121 * bounce;
      yaw -= op.slide.angle * slide;
    }
    piece.rotation.set(
      tilt,
      yaw,
      0.284 * mirror * reading - 0.119 * lift - 0.059 * bounce,
      "YXZ",
    );
    if (near && op.beside && t > release && t < release + 0.191) {
      // The thumb squares up the tile, then lets go. The next tile
      // rocks a fraction on the felt, with a short lag before it settles.
      const dt = t - release;
      const pressure =
        smooth(dt, 0.013, 0.067) * (1 - smooth(dt, 0.076, 0.143));
      const sway = smooth(dt, 0.038, 0.079) * (1 - smooth(dt, 0.093, 0.191));
      const { at, tilt: rest, yaw: angle } = op.beside;
      const rock = rest - 0.111 * sway;
      const n = this.neighbour;
      n.rotation.set(rock, angle + 0.019 * sway, 0, "YXZ");
      n.position.copy(at);
      n.position.x -= 0.022 * sway;
      n.position.z -= 0.071 * sway;
      n.position.y = 0.058 + 0.512 * Math.cos(rock) - 0.182 * Math.sin(rock);
      const contactX =
        n.position.x +
        halfSpan(n.quaternion) +
        halfSpan(piece.quaternion) +
        0.003;
      piece.position.x = T.MathUtils.lerp(piece.position.x, contactX, pressure);
      this.touched = op.beside;
    }
    // The fingers begin closing before contact. Release precedes the
    // withdrawal, so no piece follows the wrist back into the air.
    const grasp = op.slide
      ? pressure * (1 - smooth(t, release, release + 0.048))
      : pressure;
    const approach = T.MathUtils.clamp(t / contact, 0, 1);
    const lag = near
      ? 0.132
      : piece.userData.sideDraw
        ? 0.045
        : draw
          ? 0.066
          : 0.008;
    const withdraw = T.MathUtils.clamp(
      (t - release - lag) / (1 - release - lag),
      0,
      1,
    );
    const retreat = 1 - approach + withdraw;

    const pivot = piece.position.clone();
    if (op.slide && t > release) {
      const slip = 0.92 * (1 - stop);
      pivot.x += op.slide.x * slip;
      pivot.z += op.slide.z * slip;
    }
    const flat = Math.abs(Math.sin(tilt));
    pivot.y += 0.286 - 0.182 * flat + 0.229 * inspect;
    pivot.x += 0.116 * mirror * inspect;
    const extension = 1 - retreat;
    const outside = smooth(extension, 0, 0.203);
    const arm = near
      ? vec(5.71 * mirror + 0.28 * pivot.x, -3.66, 13.2)
      : vec(
          (3.23 + 0.28 * outside) * mirror,
          -3.66,
          8.66 + 2.74 * outside,
        ).applyAxisAngle(vec(0, 1, 0), homeAngle);
    const palm = pivot
      .clone()
      .lerp(arm, 1 - smooth(extension, near ? 0.19 : 0.29, 1));
    const liftOverEdge = smooth(
      extension,
      0.024,
      side === 1 && !draw && t < contact ? 0.454 : 0.51,
    );
    palm.y = T.MathUtils.lerp(-3.63, 2.21, liftOverEdge);
    palm.y += 0.51 * Math.sin(extension * Math.PI);
    palm.y = T.MathUtils.lerp(palm.y, pivot.y, smooth(extension, 0.5, 1));
    // From the player's own viewpoint, roll the wrist out so the face
    // is visible. Clear the next tile before relaxing the thumb.
    const showing = near
      ? smooth(u, 0.11, 0.85) * (1 - smooth(withdraw, 0.13, 0.84))
      : 0;
    const lettingGo = showing * (1 - pressure);
    palm.z += lettingGo * 0.81;
    palm.x += 0.45 * lettingGo * mirror;
    palm.y += 0.44 * lettingGo;
    const across = pivot.x * c - pivot.z * s;
    const twist = Math.atan2(
      4.04 * mirror - across,
      Math.max(3, 13.9 - pivot.x * s - pivot.z * c),
    );
    const bearing =
      homeAngle + twist * extension * 0.74 + (0.05 + 0.14 * retreat) * mirror;
    const swing = draw ? -0.23 : 0.198;
    // Turn the forearm with the tile. The index extends to start the
    // turn, then the thumb rolls the new face towards the eye.
    const flip = near ? Math.sin(2.0 * Math.PI * smooth(u, 0.025, 0.746)) : 0;
    // Let the forearm help, then pivot the tile inside the grasp while
    // the eye reads it. The last quarter turn comes from the thumb.
    const regrasp = near
      ? smooth(t, 0.402, 0.508) * (1 - smooth(t, 0.561, 0.676))
      : 0;
    const steady = near
      ? smooth(t, 0.567, 0.641) * (1 - smooth(t, 0.711, 0.794))
      : 0;
    const seatTile =
      near && mirror > 0
        ? smooth(u, 0.56, 0.92) * (1 - smooth(withdraw, 0.12, 0.81))
        : 0;
    const gripAngle = T.MathUtils.lerp(
      bearing +
        mirror *
          (swing * lift +
            0.155 * withdraw -
            0.162 * Math.sin(approach * Math.PI) +
            0.506 * showing),
      mirror * (mirror > 0 ? 0.952 : 1.295),
      turnPalm,
    );
    // Roll the heel out of the line of sight while the two pads
    // continue opposing each other across the tile.
    const reveal = near
      ? smooth(t, 0.434, 0.509) * (1 - smooth(t, 0.578, 0.656))
      : 0;
    let wrist =
      T.MathUtils.lerp(gripAngle, 1.148 + 0.181 * landing, seatTile) +
      mirror * (0.119 * regrasp - 0.093 * steady + 0.068 * reveal);
    palm.x += seatTile * (0.159 + 0.29 * (1 - grasp));
    palm.y += 0.06 * reveal + seatTile * (0.255 + 0.259 * (1 - grasp));
    const pat = near
      ? smooth(landing, 0.19, 0.55) * (1 - smooth(landing, 0.73, 1.14))
      : 0;
    if (near) {
      palm.x += 0.14 * pat;
      palm.z += 0.119 * pat;
      palm.y -= 0.102 * pat;
    }
    const spread =
      side === 3 && !draw
        ? smooth(t, 0.553, 0.684) * (1 - smooth(t, 0.77, 0.94))
        : 0;
    // A deliberate release is not simultaneous. The thumb peels
    // away, the wrist turns out and the fingers uncurl one at a time.
    const turnOut = !draw
      ? smooth(t, 0.573, 0.697) * (1 - smooth(t, 0.73, 0.88))
      : 0;
    const open =
      0.12 +
      0.33 * retreat -
      0.13 * Math.sin(Math.PI * withdraw) +
      0.38 * showing;
    const curl =
      T.MathUtils.lerp(
        open,
        1.018 - 0.197 * flat - 0.074 * inspect - 0.118 * flip,
        grasp,
      ) -
      0.31 * spread;
    let roll =
      (0.023 +
        0.206 * lift -
        0.39 * withdraw +
        0.221 * Math.sin(approach * Math.PI) +
        0.254 * showing -
        0.129 * turnPalm -
        0.312 * flip -
        0.35 * seatTile +
        0.235 * spread) *
      mirror;
    let tip =
      -0.26 -
      0.237 * retreat +
      0.169 * lift +
      0.117 * Math.sin(withdraw * Math.PI) -
      0.068 * inspect +
      0.136 * flip +
      0.198 * seatTile;
    roll += mirror * (0.157 * regrasp - 0.17 * steady - 0.089 * reveal);
    tip += 0.064 * steady - 0.048 * regrasp;
    if (near) {
      const cradle = smooth(t, 0.361, 0.429) * (1 - smooth(t, 0.451, 0.525));
      // Start rotating the wrist on the approach, while the fingertips
      // still clear the stack. Ease into the pinch before turning over.
      const ready = smooth(t, 0.091, 0.212) * (1 - smooth(t, 0.24, 0.342));
      wrist += mirror * 0.212 * ready;
      roll -= mirror * 0.133 * ready;
      palm.y += 0.081 * ready;
      palm.y += 0.104 * reveal - 0.173 * cradle;
      palm.x += mirror * (0.135 * cradle - 0.073 * steady);
      roll += mirror * (0.196 * cradle - 0.103 * steady);
    }
    if (!draw) {
      roll += mirror * (side === 3 ? -0.245 : 0.089) * turnOut;
      if (side === 3) {
        const peel = smooth(t, 0.644, 0.716) * (1 - smooth(t, 0.74, 0.854));
        roll -= mirror * 0.294 * peel;
        palm.y += 0.336 * peel;
        palm.z += 0.21 * peel;
      }
      if (side === 1) {
        // Lead with the open side of the rack. Bring the thumb over
        // the end tile before curling it around the back.
        const edge = smooth(t, 0.141, 0.213) * (1 - smooth(t, 0.247, 0.341));
        palm.z += 0.493 * edge;
        palm.y += 0.39 * edge;
        palm.x -= 0.18 * edge;
        wrist += 0.259 * edge;
        const pass = smooth(t, 0.157, 0.254) * (1 - smooth(t, 0.39, 0.521));
        tip += 0.241 * pass;
        wrist += 0.197 * pass;
        const flip = smooth(t, 0.287, 0.382) * (1 - smooth(t, 0.403, 0.537));
        // Turn the heel out and hook the exposed tile with the
        // index finger. Let the thumb slide underneath as it tips.
        const curlOver =
          smooth(t, 0.259, 0.325) * (1 - smooth(t, 0.341, 0.462));
        roll += 0.291 * curlOver - 0.542 * flip;
        palm.y -= 0.139 * curlOver + 0.216 * flip;
        palm.z += 0.263 * flip;
      }
      tip -= 0.149 * turnOut;
      palm.y += 0.17 * turnOut;
    }
    if (piece.userData.longReach) {
      const rock = smooth(u, 0, 0.32) * (1 - smooth(u, 0.49, 0.89));
      roll +=
        mirror *
        (-0.127 * Math.sin(Math.PI * approach) + 0.243 * rock - 0.092 * lift);
      const lead =
        bank * smooth(t, 0.436, 0.497) * (1 - smooth(t, 0.557, 0.643));
      const peel = smooth(t, 0.681, 0.766) * (1 - smooth(t, 0.79, 0.911));
      roll += mirror * (-0.482 * lead + 0.142 * reading + 0.244 * peel);
      tip += 0.066 * rock - 0.188 * reading + 0.12 * lead - 0.112 * peel;
      wrist += mirror * (-0.497 * reading + 0.275 * peel);
      palm.y += 0.047 * lift + 0.193 * reading + 0.277 * peel;
      palm.z += 0.181 * lead - 0.27 * peel;
      if (acrossStack) {
        const arc = smooth(t, 0.222, 0.289) * (1 - smooth(t, 0.306, 0.354));
        const corner = smooth(t, 0.194, 0.31) * piece.userData.clearStack;
        const low = 1 - smooth(from.y, 0.24, 0.72);
        // Move the forearm back first. The thumb and index can turn
        // the tile relative to the palm while the elbow comes home.
        const returnArm =
          smooth(t, 0.447, 0.551) * (1 - smooth(t, 0.58, 0.661));
        wrist -= 0.435 * returnArm;
        tip += 0.142 * returnArm;
        // Once the bevel is clear, tuck the short edge into the palm
        // to read it. Open back out to bring the new end tile upright.
        const readFace =
          smooth(t, 0.454, 0.527) * (1 - smooth(t, 0.591, 0.683));
        // Cup the raised tile in the palm. Otherwise the hand has to
        // open back up for a few frames between clearing the stack
        // and reading the face, leaving just the fingernails over it.
        const carry = smooth(t, 0.378, 0.458) * (1 - smooth(t, 0.597, 0.683));
        palm.y -= 0.421 * readFace + 0.273 * carry;
        palm.x += 0.273 * readFace;
        palm.z += 0.213 * readFace;
        roll += 0.351 * readFace - 0.115 * carry;
        const cradle = smooth(t, 0.317, 0.383) * (1 - smooth(t, 0.411, 0.521));
        palm.y -= 0.182 * cradle;
        tip += 0.101 * cradle;
        palm.y += (0.685 + 0.262 * low) * arc + (0.172 + 0.137 * low) * corner;
        palm.z += (0.324 * corner + 0.199 * arc) * low;
        palm.x -= (0.181 + 0.108 * low) * corner;
        roll -= 0.037 * low * corner;
        wrist += (0.834 - 0.047 * low) * corner;
      }
    }
    if (piece.userData.sideDraw) {
      // Clear the upright edge first. Start turning the forearm back
      // before letting the hand drop beside the rail.
      const seat = smooth(u, 0.32, 0.81) * (1 - smooth(t, 0.672, 0.752));
      const peel = smooth(t, 0.715, 0.809) * (1 - smooth(t, 0.835, 0.949));
      roll += mirror * (0.114 * seat - 0.297 * peel);
      tip += 0.079 * seat - 0.104 * peel;
      palm.y += 0.159 * peel;
      palm.x += s * 0.359 * peel;
      palm.z += c * 0.359 * peel;
    }
    if (piece.userData.setting) {
      const peel = smooth(u, 0.79, 1) * (1 - smooth(withdraw, 0.36, 0.89));
      const release = smooth(t, 0.621, 0.69) * (1 - smooth(t, 0.73, 0.815));
      const rollIn = smooth(t, 0.308, 0.408) * (1 - smooth(t, 0.446, 0.538));
      roll += mirror * (0.341 * rollIn - 0.29 * peel);
      tip += peel * 0.064 - 0.173 * rollIn;
      wrist += mirror * (0.272 * release - 0.21 * rollIn);
      palm.y += 0.169 * release;
    }
    if (side !== 0) {
      // Reach around the outside of the upper arm, then extend the
      // fingers over the wood. On the way back the elbow clears the
      // ribs first. A raised hand aligned with the upper arm would
      // appear to come out of the shirt in a low oblique view.
      const gate = 1 - smooth(extension, 0.49, 0.918);

      const wide = smooth(Math.abs(across), 1.86, 6.92);
      const swingOut =
        smooth(extension, 0.008, 0.337) * (1 - smooth(extension, 0.435, 0.844));
      // From a side rack, bring the fingers over the wood on a
      // short diagonal. The elbow clears the apron behind the wrist.
      const onWayUp = side === 1 && !draw && t < contact;
      // Once the left player has let go, retract inside the elbow.
      // Overswinging towards the viewer used to sweep the wrist out of
      // the frame while its shoulder was still visible over the rail.
      const radius = onWayUp
        ? 0.61 + 0.36 * wide
        : side === 1 && !draw
          ? 2.78 + 0.94 * wide - 1.31 * smooth(extension, 0.33, 0.644)
          : 2.78 + 0.94 * wide;
      const flare = radius * swingOut * mirror;
      const clearRail =
        0.31 *
        smooth(extension, 0.063, 0.136) *
        (1 - smooth(extension, 0.332, 0.454));
      const beyond =
        0.937 *
          smooth(extension, 0.339, 0.531) *
          (1 - smooth(extension, 0.55, 0.772)) -
        clearRail;
      palm.x -= s * beyond;
      palm.z -= c * beyond;
      palm.x += c * flare;
      palm.z -= s * flare;
      tip = T.MathUtils.lerp(
        tip,
        -0.048 + 0.26 * smooth(extension, 0.16, 0.438),
        gate,
      );
      roll *= 1 - 0.36 * gate;
      if (onWayUp) {
        const clear =
          smooth(extension, 0.01, 0.204) * (1 - smooth(extension, 0.41, 0.774));
        // Lift the forearm from the knee before straightening the
        // wrist. The palm opens as it approaches the last upright.
        const rising =
          smooth(extension, 0.187, 0.385) *
          (1 - smooth(extension, 0.421, 0.76));
        wrist += 0.728 * clear - 0.416 * rising;
        tip += 0.411 * rising - 0.24 * clear;
        palm.x += 0.314 * rising;
        palm.z += 0.735 * rising;
        palm.x += 0.69 * clear * smooth(extension, 0.274, 0.416);
        palm.z += 0.196 * clear;
      }
      if (side === 1 && !draw && t > release) {
        // Clear the rack before drawing the elbow in. Guide the palm
        // over the working knee instead of subtracting a fixed distance
        // from the swing. A short swing would cut through the shirt.
        const fold =
          smooth(withdraw, 0.186, 0.56) * (1 - smooth(withdraw, 0.849, 1));
        palm.z = T.MathUtils.lerp(palm.z, 3.98, fold);
        palm.x += 0.932 * fold;
        wrist -= (0.088 - 0.014 * across) * fold;
        tip += 0.24 * fold;
      }
      if (draw && !op.claim) {
        // The thumb has to reach down between the live wall and the
        // row of upright tiles. Arc over the rack before closing, then
        // release that wrist angle only once the tile is clear.
        const homeWall =
          smooth(from.x * s + from.z * c, 6.4, 6.975) *
          smooth(Math.cos(startYaw - homeAngle), 0.45, 0.95);
        const over =
          homeWall * smooth(t, 0.163, 0.269) * (1 - smooth(t, 0.412, 0.557));
        palm.x -= 0.652 * s * over;
        palm.z -= 0.652 * c * over;
        // At the lower level the next stack also rises above the
        // thumb. Approach from the clear lateral edge of the stack.
        if (side === 1 || side === 3) {
          // Close parallel to the edge of the wall. If the forearm
          // dictates the final angle, a digit can hit the next stack
          // near one end of the row and miss the grip at the other.
          const align = side === 1 ? 0.178 : 0.087;
          wrist = T.MathUtils.lerp(wrist, homeAngle + align, over);
          if (side === 1) {
            palm.x += 0.422 * over * (1 - smooth(t, 0.324, 0.352));
          } else {
            palm.y += 0.243 * over * (1 - smooth(t, 0.305, 0.35));
          }
        }
        const lateral =
          (side === 3 ? 0.663 : side === 1 ? 0.193 : 0.413) * over * mirror;
        palm.x += lateral * c;
        palm.z -= lateral * s;
        palm.y += 0.363 * over;
        tip -= 0.758 * over;
        roll -= 0.315 * mirror * over;
      }
    }
    if (near && t < 0.447) {
      // Infer the bank from the initial yaw. A stack near a corner
      // can lie farther from the centre on the other axis.
      const bank = Math.round(
        (Math.atan2(Math.sin(startYaw), Math.cos(startYaw)) * 2) / Math.PI,
      );
      const [alongWall, out, height, yaw, pitch, bankRoll] = pickupPose(
        bank,
        mirror,
      );
      const axis = (bank * Math.PI) / 2;
      const a = Math.cos(axis),
        b = Math.sin(axis);
      const enter = smooth(t, 0.134, 0.223);
      const hold = enter * (1 - smooth(t, 0.347, 0.447));
      const rise =
        1.361 * (1 - smooth(t, 0.173, 0.247)) +
        0.595 * (1 - smooth(t, 0.229, 0.299));
      palm.x += hold * (piece.position.x + a * alongWall + b * out - palm.x);
      palm.z += hold * (piece.position.z - b * alongWall + a * out - palm.z);
      palm.y += hold * (piece.position.y + height + rise - palm.y);
      wrist = T.MathUtils.lerp(wrist, yaw, hold);
      tip = T.MathUtils.lerp(tip, pitch, hold);
      roll = T.MathUtils.lerp(roll, mirror * bankRoll, hold);
      if (bank === 1) piece.userData.clearStack = hold;
    }
    if (op.uncover && t < 0.284) {
      const a = op.uncover.guide(time / op.prefix, t, side, mirror);
      const reach = a.sweep;
      // A smooth transition between grips. Do not drag the incoming
      // piece back to the row while the exposed pair is being released.
      const hand = a.palm.lerp(palm, reach);
      return this.actor.hold(
        hand,
        side,
        T.MathUtils.lerp(a.wrist, shortest(a.wrist, wrist), reach),
        T.MathUtils.lerp(a.curl, curl, reach),
        T.MathUtils.lerp(a.tip, tip, reach),
        T.MathUtils.lerp(a.roll, roll, reach),
        mirror,
        a.active,
        t > 0 ? piece : op.uncover.contact,
        t > 0 ? pressure : a.pressure,
        T.MathUtils.lerp(0.23 + 0.54 * a.p, t, reach),
      );
    }
    if (op.uncover) op.uncover.sample(1);
    this.actor.hold(
      palm,
      side,
      wrist,
      curl,
      tip,
      roll,
      mirror,
      smooth(extension, 0, 0.36),
      piece,
      pressure,
      t,
    );
  }
}
