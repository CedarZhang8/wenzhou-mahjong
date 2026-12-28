import {
  MathUtils,
  Matrix4,
  Quaternion,
  Vector3,
  type Camera,
  type Vector2,
} from "three";
import { NEAR_RACK, rackIndex } from "../shared/hand-row";
import type { Pose } from "../shared/protocol";
import { rackTilt } from "./placement";

// Gesture coordinates live on the TOP of a face-up tile, in the camera
// seat's frame. The server receives the corresponding world coordinates.
const faceY = 0.48;
const { clamp, lerp, smoothstep } = MathUtils;
export type Point = Pick<Pose, "x" | "z">;
export type Anchor = Point & {
  height: number;
  pointerX: number;
  pointerZ: number;
};
export const reach = (seat: number) => (seat % 2 ? 5.8 : 4.5);
export function inField(x: number, z: number, seat: number) {
  return Math.abs(z) <= reach(seat) && Math.abs(x) <= reach(seat + 1);
}

export const wrapAngle = (radians: number) =>
  Math.atan2(Math.sin(radians), Math.cos(radians));

// A wheel notch is about 100 CSS pixels or three lines. Preserve fine
// trackpad deltas and keep one large event from spinning all the way round.
export function wheelTurn(delta: number, mode: number) {
  const turns = mode === 0 ? delta / 100 : mode === 1 ? delta / 3 : delta;
  return (Math.PI / 12) * clamp(turns, -2, 2);
}

// Read a two-finger turn in the physical plane of the felt. At the
// centre the direction is undefined; resume from a new baseline as the
// fingers separate instead of flipping the tile over by half a turn.
export class TileTwist {
  private bearing?: number;
  // Either finger can move. Copy the second contact, since the raycaster
  // reuses one scratch point on the next event, including the first finger.
  private contact = { x: 0, z: 0 };
  turn(pose: Pose, finger: Point = this.contact) {
    this.contact.x = finger.x;
    this.contact.z = finger.z;
    const x = finger.x - pose.x,
      z = finger.z - pose.z;
    const angle = x * x + z * z < 0.114 ? undefined : Math.atan2(z, x);
    if (angle !== undefined && this.bearing !== undefined)
      pose.angle = wrapAngle(pose.angle + angle - this.bearing);
    this.bearing = angle;
  }
}

// An extra tenth of a seam keeps a pen or finger on one side of a
// boundary until it has unambiguously crossed into the next slot.
export function insertSlot(
  first: number,
  length: number,
  x: number,
  last: number,
) {
  const next = rackIndex(first, length, x);
  if (last < 0 || last >= length || Math.abs(next - last) !== 1) return next;
  return Math.abs(x - (first + last * 0.94)) < 0.555 ? last : next;
}

// In an oblique view a horizontal swipe and the edge of the rack
// describe two different lines on the screen. Keep the grab offset
// on the projected rack, rather than on a horizontal plane behind it.
// Each pointer owns its own line until the camera is free to move again.
export class RackRail {
  private readonly m;
  private readonly offset: number;
  private readonly downY: number;
  private readonly y: number;
  private readonly z: number;
  x: number;
  constructor(camera: Camera, at: Vector3, down: Vector2) {
    this.m = new Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    ).elements;
    this.downY = down.y;
    this.y = at.y;
    this.z = at.z;
    this.x = at.x;
    this.offset = this.project(at.x) - down.x;
  }
  private project(x: number) {
    const m = this.m;
    return (
      (m[0] * x + m[4] * this.y + m[8] * this.z + m[12]) /
      (m[3] * x + m[7] * this.y + m[11] * this.z + m[15])
    );
  }
  private along(sx: number, y: number, z: number) {
    const m = this.m;
    return (
      ((sx * m[7] - m[4]) * y + (sx * m[11] - m[8]) * z + sx * m[15] - m[12]) /
      (m[0] - sx * m[3])
    );
  }
  follow(sx: number) {
    this.x = clamp(this.along(sx + this.offset, this.y, this.z), -8.2, 8.2);
    // z where a swipe at the original screen height hits the felt.
    // Intersect the two projection rows at y = faceY.
    const m = this.m,
      sy = this.downY;
    const a = m[0] - sx * m[3],
      b = m[8] - sx * m[11],
      c = (m[4] - sx * m[7]) * faceY + m[12] - sx * m[15];
    const d = m[1] - sy * m[3],
      e = m[9] - sy * m[11],
      f = (m[5] - sy * m[7]) * faceY + m[13] - sy * m[15];
    return (c * d - a * f) / (a * e - b * d);
  }
  align(at: Vector3, drift: number) {
    if (drift < 1)
      at.x = lerp(this.along(this.project(this.x), at.y, at.z), at.x, drift);
  }
}

export function crossing(
  anchor: Anchor,
  z: number,
  seat: number,
  horizontal = anchor.pointerZ,
) {
  // Follow either the row or a screen-horizontal swipe. At the extreme
  // corner, require a small deliberate forward motion to leave the rack.
  const reference = Math.min(horizontal, anchor.pointerZ);
  const edge = Math.min(reach(seat), reference - 0.71);
  const start = Math.max(edge + 0.2, reference - 0.27);
  const inRow = clamp((start - z) / (start - edge), 0, 1);
  // Cross-fade into the ground plane before arrival. A hard switch
  // at the slot boundary would skip part of the turn on a diagonal.
  const flat = reach(seat);
  const begin = Math.max(flat + 0.2, anchor.pointerZ - 0.27);
  const direct = clamp((begin - z) / (begin - flat), 0, 1);
  return lerp(inRow, direct, smoothstep(inRow, 0.21, 0.86));
}

export function foot(tilt: number) {
  return (
    0.058 + 0.512 * Math.abs(Math.cos(tilt)) + 0.182 * Math.abs(Math.sin(tilt))
  );
}

// Reserve a short lift before crossing the seam. The lower edge clears
// the rack at 0.443 units of travel, before the next slot at 0.555.
// A fast swipe can reach full travel in a single event.
// At either end of the rack perspective pushes a rising tile outwards.
// Give it just under two slots to catch a swipe back towards the centre.
const carryDistance = 1.86;
const clearAt = 0.443 / carryDistance;
const liftEnd = 0.484 / carryDistance;
export function pickupProgress(dx: number, dz: number, lateral: number) {
  return Math.min(
    1,
    Math.max(Math.hypot(dx, dz), Math.abs(lateral)) / carryDistance,
  );
}

// Constant deceleration with a finite stop. A neighbour one slot away
// vacates its place in 92 ms, independent of pointer sampling frequency.
export function slideSlot(x: number, to: number, dt: number) {
  if (x === to) return to;
  const left = Math.sqrt(Math.abs(x - to)) - (Math.sqrt(0.94) * dt) / 0.092;
  return left <= 0 ? to : to + Math.sign(x - to) * left * left;
}

// A face being lifted over a neighbour must remain centred on its
// original screen ray. Positions sent over the socket are always on
// the felt. This correction is purely visual and vanishes on contact.
export function liftFlat(
  out: Vector3,
  camera: Vector3,
  pose: Point,
  height: number,
) {
  const amount = height / (camera.y - faceY);
  out.set(
    pose.x + (camera.x - pose.x) * amount,
    0.24 + height,
    pose.z + (camera.z - pose.z) * amount,
  );
}

// Fall along the face ray. A high, flat release near the wall takes
// longer than the same movement just over a neighbour. Keep the tap
// short and heavily damped by the baize.
const tapMs = 38;
export function landingDuration(height: number) {
  return height > 0 ? 94 * Math.sqrt(height / 0.506) + tapMs : 0;
}
export function landingHeight(elapsed: number, height = 0.506) {
  if (height <= 0) return 0;
  const end = landingDuration(height),
    fallMs = end - tapMs;
  if (elapsed <= 0) return height;
  if (elapsed < fallMs) return height * (1 - (elapsed / fallMs) ** 2);
  if (elapsed >= end) return 0;
  return (
    Math.min(0.019, height * 0.03) *
    Math.sin((Math.PI * (elapsed - fallMs)) / tapMs)
  );
}

// While carrying, project the *raised* face onto the same camera ray as
// the intended release. Translating only along y makes the tile run ahead
// of the cursor in the seated view. This compensation vanishes on release.
export function carry(
  out: Vector3,
  camera: Vector3,
  anchor: Anchor,
  pointer: Point,
  progress: number,
  pickup: number,
  pitch: number,
  tone: number,
  overTiles: number,
  rail?: RackRail,
) {
  const turn = smoothstep(progress, 0.035, 0.91);
  const drift = smoothstep(progress, 0, 0.94);
  const tilt = lerp(rackTilt(pitch, tone), -Math.PI / 2, turn);
  const rackX =
    rail?.x ?? clamp(anchor.x + pointer.x - anchor.pointerX, -8.2, 8.2);
  const x = lerp(rackX, pointer.x, drift);
  const z = lerp(anchor.z, pointer.z, drift);
  const base = foot(tilt);
  // The end of the wall is closer to the viewer on an oblique ray.
  // Keep the underside clear until even a tilted corner has passed.
  const depth = camera.y - faceY;
  const wall = smoothstep(
    Math.max(
      Math.abs(z),
      Math.abs(z + ((camera.z - z) * 1.25) / depth),
      Math.abs(x),
      Math.abs(x + ((camera.x - x) * 1.25) / depth),
    ),
    4.92,
    5.87,
  );
  const clearance = Math.max(
    1.25 * (1 - smoothstep(progress, 0.28, 0.76)),
    1.015 * wall,
    0.055 + 0.485 * overTiles,
  );
  const y = lerp(
    anchor.height,
    base + clearance,
    smoothstep(pickup, 0, liftEnd),
  );
  const raised = Math.max(0, y - base);
  const k = raised / depth;
  // At the rack a small vertical separation exposes the vacated slot.
  // Blend it out as the user crosses the wall. The final face centre
  // is exactly on the ray at all pitches.
  const shift = lerp(0.36, 1, turn);
  out.set(x + (camera.x - x) * k, y, z + (camera.z - z) * k * shift);
  rail?.align(out, drift);
  // Offset *after* ray correction: the correction itself shifts the
  // outside pieces sideways as the face rises towards the eye.
  if (pickup < 1) {
    const travel = clamp((pickup - clearAt) / (1 - clearAt), 0, 1);
    // The shallower initial slope spreads parallax correction across
    // the stroke. Reach the pointer exactly as pickup completes.
    out.x = lerp(anchor.x, out.x, (1.27 * travel) / (0.27 + travel));
  }
  return tilt;
}

export type ReturnPath = {
  from: Vector3;
  rotation: Quaternion;
  started: number;
  duration: number;
  insert?: boolean;
};

type Placing = {
  from: Vector3;
  rotation: Quaternion;
  order: number;
  across: boolean;
};
export type PlacementPath = ReturnPath &
  Placing & {
    deal: boolean;
  };

// Height of the lowest point of the rounded shell below its centre.
// Includes roll: this is also valid when an opponent turns a tile over.
export function supportRadius(q: Quaternion) {
  const { x, y, z, w } = q;
  return (
    0.058 +
    0.362 * Math.abs(2 * (x * y + z * w)) +
    0.512 * Math.abs(1 - 2 * (x * x + z * z)) +
    0.182 * Math.abs(2 * (y * z - x * w))
  );
}

// For exposing a group or using the accessible discard button. Manual
// pointer releases go straight to their intended spot, never through here.
export function place(
  path: Placing,
  position: Vector3,
  rotation: Quaternion,
  to: Vector3,
  rest: Quaternion,
  t: number,
) {
  const { from, order, across } = path;
  if (t >= 1) {
    position.copy(to);
    rotation.copy(rest);
    return;
  }
  const upper = to.y > 0.69;
  const distance = Math.hypot(from.x - to.x, from.z - to.z);
  const carry = across ? 1 : smoothstep(distance, 0.22, 1.2);
  // The entire group travels on the same clock, so adjacent pieces do
  // not slide through each other. Only the turn and landing are staggered.
  const travel = smoothstep(t, 0.208, 0.754);
  const delay = Math.min(3, order) * 0.026;
  const roll = smoothstep(t, 0.096 + delay, 0.734 + delay);
  rotation.slerpQuaternions(path.rotation, rest, roll);
  position.lerpVectors(from, to, travel);
  const height = supportRadius(rotation);
  const rise = smoothstep(t, 0, 0.219);
  const land = smoothstep(t, 0.695 + delay, 0.91 + delay);
  const lift = rise * (1 - land);
  const crest = lerp(0.81, 1.86, carry) + (upper ? 1.12 : 0);
  const floor = height + (upper ? 0.48 * travel : 0);
  position.y =
    Math.max(floor, lerp(position.y, crest, lift)) +
    0.024 * Math.sin(Math.PI * smoothstep(t, 0.91 + delay, 1));
}

// A short acceleration and braking phase with a uniform middle.
// Keep the same total duration without a large peak at mid-stroke.
function returnStroke(t: number, begin: number, end: number) {
  const u = clamp((t - begin) / (end - begin), 0, 1);
  const ramp = 0.19;
  const d = Math.min(u, 1 - u);
  const s = (d < ramp ? (d * d) / (2 * ramp) : d - ramp / 2) / (1 - ramp);
  return u <= 0.5 ? s : 1 - s;
}

export function recover(
  path: ReturnPath,
  position: Vector3,
  rotation: Quaternion,
  to: Vector3,
  rest: Quaternion,
  t: number,
) {
  // Lift, pass the obstacle, then lower. A reorder needs just the
  // lowering stroke. Never sweep a rejected flat tile through the wall.
  const from = path.from;
  const span = Math.hypot(from.x - to.x, from.z - to.z);
  if (path.insert) {
    // Slide above the rack until its neighbours have made room. A fast
    // flick may have ended before the first raised frame was submitted.
    const clearance = from.y - supportRadius(path.rotation);
    const rise = clearance < 1.21 && Math.abs(from.x - to.x) > 0.006;
    const across = smoothstep(t, rise ? 0.26 : 0, rise ? 0.63 : 0.48);
    const land = smoothstep(t, rise ? 0.63 : 0.48, 1);
    position.lerpVectors(from, to, across);
    rotation.slerpQuaternions(path.rotation, rest, across);
    const above = rise
      ? lerp(clearance, 1.25, smoothstep(t, 0, 0.26))
      : clearance;
    position.y =
      supportRadius(rotation) + lerp(above, to.y - supportRadius(rest), land);
    return;
  }
  const out = smoothstep(Math.abs(from.z - NEAR_RACK), 0.35, 2.2);
  const up = 0.2 * out;
  // A rotated corner at the edge of the field can be almost touching
  // the wall. Wait for clearance there. In the middle of the felt,
  // start travelling as the tile rises.
  const edge = Math.max(Math.abs(from.x), Math.abs(from.z));
  const hold = smoothstep(edge, 3.25, 5.63) * (1 - smoothstep(from.y, 1, 1.72));
  const stroke = returnStroke(t, out * (0.014 + 0.218 * hold), 0.746);
  // The same world velocity near the hand covers more of the screen.
  const travel = stroke + 0.217 * out * stroke * (1 - stroke);
  position.lerpVectors(from, to, travel);
  rotation.slerpQuaternions(path.rotation, rest, returnStroke(t, 0.018, 0.747));
  if (span > 0.06) {
    const crest = Math.max(from.y, to.y, 1.86, supportRadius(rotation) + 1.235);
    const high = lerp(
      from.y,
      crest,
      smoothstep(t, 0, Math.max(0.08, up + 0.1)),
    );
    const settle = smoothstep(t, 0.27 + 0.445 * out, 1);
    const clearance = lerp(high, to.y, settle);
    position.y = lerp(position.y, clearance, smoothstep(span, 0.06, 1.2));
  }
}
