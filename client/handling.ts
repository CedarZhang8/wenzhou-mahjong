import { MathUtils, Quaternion, Vector3 } from "three";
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

export function crossing(anchor: Anchor, z: number, seat: number) {
  // Always finish the turn before reaching the legal near edge, including
  // when the finger started on the top lip at a grazing camera angle.
  const edge = reach(seat);
  const start = Math.max(edge + 0.2, anchor.pointerZ - 0.27);
  return clamp((start - z) / (start - edge), 0, 1);
}

export function foot(tilt: number) {
  return (
    0.058 + 0.512 * Math.abs(Math.cos(tilt)) + 0.182 * Math.abs(Math.sin(tilt))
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
) {
  const turn = smoothstep(progress, 0.035, 0.91);
  const drift = smoothstep(progress, 0, 0.94);
  const tilt = lerp(rackTilt(pitch, tone), -Math.PI / 2, turn);
  const rackX = clamp(anchor.x + pointer.x - anchor.pointerX, -8.2, 8.2);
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
  const y = lerp(anchor.height, base + clearance, pickup);
  const raised = Math.max(0, y - base);
  const k = raised / depth;
  // At the rack a small vertical separation exposes the vacated slot.
  // Blend it out as the user crosses the wall. The final face centre
  // is exactly on the ray at all pitches.
  const shift = lerp(0.36, 1, turn);
  out.set(x + (camera.x - x) * k, y, z + (camera.z - z) * k * shift);
  return tilt;
}

export type ReturnPath = {
  from: Vector3;
  rotation: Quaternion;
  started: number;
  duration: number;
};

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
  const out = smoothstep(Math.abs(from.z - NEAR_RACK), 0.35, 2.2);
  const up = 0.2 * out;
  const travel = smoothstep(t, up * 0.6, 0.77);
  position.lerpVectors(from, to, travel);
  rotation.slerpQuaternions(path.rotation, rest, smoothstep(t, 0.045, 0.79));
  if (span > 0.06) {
    const crest = Math.max(from.y, to.y, 1.86);
    const high = lerp(
      from.y,
      crest,
      smoothstep(t, 0, Math.max(0.08, up + 0.1)),
    );
    const settle = smoothstep(t, 0.27 + 0.4 * out, 1);
    const clearance = lerp(high, to.y, settle);
    position.y = lerp(position.y, clearance, smoothstep(span, 0.06, 1.2));
  }
}
