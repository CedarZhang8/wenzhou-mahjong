import * as T from "three";
import { handData } from "./hand-data";
import { profileRelief } from "./finger-features";
import type { Pose } from "../shared/protocol";
const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const gripCenter = v(-0.036, -0.402, -0.342);
export function positionHand(
  hand: T.Object3D,
  pivot: T.Vector3,
  side: number,
  yaw: number,
  tilt: number,
  roll: number,
  mirror: number,
) {
  const span = 3.55 * (side === 3 ? 0.91 : side === 1 ? 0.97 : 1);
  hand.scale.set(mirror * span, span, span);
  hand.rotation.set(tilt, yaw, roll, "YXZ");
  hand.position
    .copy(gripCenter)
    .multiply(hand.scale)
    .applyQuaternion(hand.quaternion)
    .negate()
    .add(pivot);
}
const roots = [0.36, 0.33, 0.303, 0.216, -0.021];
const pads = [0.808, 0.877, 0.784, 0.546, 0.389];
const fingertipAxis = v(1, 0, 0);
const thumbAxis = v(0.57, 0.035, 0.82).normalize();
const lateral = [-0.184, 0.215, 0.0, 0.0, -0.061];
// A 0.06 bevel is the significant part of the clearance where the
// grip rolls over the edge. A box would catch on the corner mid-turn.
const core = new T.Vector3(0.36, 0.51, 0.18);
const lip = 0.06;
// Sub-pixel clearance for the chord between two quantised skin vertices.
const skinGap = 0.007;
function clearance(point: T.Vector3, normal: T.Vector3) {
  const x = Math.abs(point.x) - core.x,
    y = Math.abs(point.y) - core.y,
    z = Math.abs(point.z) - core.z;
  normal.set(
    Math.max(0, x) * Math.sign(point.x),
    Math.max(0, y) * Math.sign(point.y),
    Math.max(0, z) * Math.sign(point.z),
  );
  const length = normal.length();
  if (length > 0.00001) {
    normal.multiplyScalar(1 / length);
    return length - lip;
  }
  const furthest = Math.max(x, y, z);
  if (furthest === x) normal.set(point.x < 0 ? -1 : 1, 0, 0);
  else if (furthest === y) normal.set(0, point.y < 0 ? -1 : 1, 0);
  else normal.set(0, 0, point.z < 0 ? -1 : 1);
  return furthest - lip;
}

// Quantised position/normal pairs for the flexed and extended joints.
// We interpolate the baked skin on the CPU only while someone is reaching.
// Shadow, occlusion and colour passes then share exactly the same vertices.
export class Fingers {
  readonly geometry = new T.BufferGeometry();
  private closed: Int16Array;
  private open: Int16Array;
  private bent: Int8Array;
  private spread: Int16Array;
  private spreadNormal: Int8Array;
  private fist: Int16Array;
  private fistNormal: Int8Array;
  private straight: Int8Array;
  private position: T.Int16BufferAttribute;
  private normal: T.Int8BufferAttribute;
  private finger: Uint8Array;
  private weight: Float32Array;
  private pressed: Float32Array;
  // These vertex sets depend on the bind pose only. The palm and
  // proximal links never need a hinge rotation or a contact query.
  private distal: Uint32Array;
  private mobile: Uint32Array;
  private padWeight: Float64Array;
  private thenar: Float32Array;
  private relief: Float32Array;
  private centers = Array.from({ length: 5 }, () => [v(), v()]);
  private pads = Array.from({ length: 5 }, () => v());
  private knuckles = Array.from({ length: 5 }, () => ({
    rotation: new T.Matrix3(),
    pad: v(),
  }));
  private rollMatrix = new T.Matrix4();
  // The distal segment of each finger casts a short contact shadow on
  // neighbouring tile faces. Sample the same skin that is displayed.
  private rings = Array.from({ length: 10 }, () => [] as number[]);
  private joint = v();
  private surface = v();
  private push = Array.from({ length: 5 }, () => v());
  private gap = new Float32Array(5);
  private load = new Float32Array(5);
  private anchor = Array.from({ length: 5 }, () => v());
  private outward = Array.from({ length: 5 }, () => v());
  private supportPlane = Array.from({ length: 5 }, () => v());
  private supportDepth = new Float64Array(5);
  private displaced = new Uint8Array(5);
  private tangent = v();
  private toHand = new T.Matrix4();
  private toPiece = new T.Matrix4();
  constructor(buf: ArrayBuffer) {
    const {
      count: n,
      index,
      uv,
      rest,
      grip,
      loose,
      spread,
      fist,
    } = handData(buf);
    this.geometry.setIndex(new T.BufferAttribute(index, 1));
    this.geometry.setAttribute("uv", new T.BufferAttribute(uv, 2, true));
    this.closed = grip.position;
    this.bent = grip.normal;
    this.open = loose.position;
    this.straight = loose.normal;
    this.spread = spread.position;
    this.spreadNormal = spread.normal;
    this.fist = fist.position;
    this.fistNormal = fist.normal;
    this.geometry.setAttribute("rest", new T.BufferAttribute(rest, 3, true));
    this.finger = new Uint8Array(n);
    this.weight = new Float32Array(n);
    this.pressed = new Float32Array(n);
    this.padWeight = new Float64Array(n);
    const distal: number[] = [],
      mobile: number[] = [];
    this.thenar = new Float32Array(n);
    this.relief = new Float32Array(n);
    const count = [0, 0, 0, 0, 0];
    const point = v();
    for (let i = 0; i < n; i++) {
      const x = rest[i * 3] / 32767,
        y = rest[i * 3 + 1] / 32767;
      const digit =
        x > 0.205 + y * 0.061
          ? 4
          : x > 0
            ? 0
            : x > -0.154
              ? 1
              : x > -0.301
                ? 2
                : 3;
      // Soft tissue at the base of the thumb thickens across the
      // palm as it comes into opposition. Keep the fingertip and
      // wrist outside the patch, including the duplicated UV seams.
      const u = (x - 0.211 - 0.185 * y) * 7.79;
      const h = (y + 0.061) * 4.91;
      this.thenar[i] =
        Math.exp(-u * u - h * h) *
        (1 - T.MathUtils.smoothstep(y, 0.136, 0.302)) *
        T.MathUtils.smoothstep(x, 0.013, 0.159);
      this.finger[i] = digit;
      this.weight[i] = T.MathUtils.smoothstep(y, roots[digit], pads[digit]);
      const w = this.weight[i];
      // Carry the resting hand's extensor ridges onto the active hand.
      // The pads are shaped by contact instead. Cache in the coordinate
      // system of the quantised skin so there are no new per-frame maps.
      const dorsal = uv[i * 2] / 32767.5 - 1;
      this.relief[i] =
        profileRelief(x, y, rest[3 * i + 2] / 32767, dorsal) *
        T.MathUtils.smoothstep(dorsal, 0.068, 0.674) *
        (1 - T.MathUtils.smoothstep(w, 0.14, 0.73)) *
        (32767 / 127);
      if (w > 0) mobile.push(i);
      if (digit < 2 || digit === 4) {
        this.padWeight[i] = w ** 3;
        if (w > 0.069) distal.push(i);
      }
      if (Math.abs(y - (pads[digit] - 0.128)) < 0.034)
        this.rings[2 * digit].push(i);
      if (y < pads[digit]) continue;
      this.rings[2 * digit + 1].push(i);
      count[digit]++;
      this.centers[digit][0].add(point.fromArray(this.open, i * 3));
      this.centers[digit][1].add(point.fromArray(this.closed, i * 3));
    }
    this.distal = Uint32Array.from(distal);
    this.mobile = Uint32Array.from(mobile);
    for (let i = 0; i < 5; i++)
      for (const ctr of this.centers[i])
        ctr.multiplyScalar(1 / (32767 * count[i]));
    this.geometry.setAttribute(
      "contact",
      new T.BufferAttribute(this.pressed, 1).setUsage(T.DynamicDrawUsage),
    );
    this.position = new T.Int16BufferAttribute(this.closed, 3, true).setUsage(
      T.DynamicDrawUsage,
    );
    this.normal = new T.Int8BufferAttribute(this.bent, 3, true).setUsage(
      T.DynamicDrawUsage,
    );
    this.geometry.setAttribute("position", this.position);
    this.geometry.setAttribute("normal", this.normal);
  }

  // Ray exit from the oriented tile enlarged by the pad radius. All
  // constraints are solved in the hand's own frame, including a left hand.
  curl(
    amount: number,
    hand: T.Object3D,
    piece?: T.Object3D,
    pressure = 0,
    action = 0,
  ) {
    const ease = T.MathUtils.smoothstep(pressure, 0.06, 0.96);
    const s = Math.sin(action * 6.17),
      r = Math.cos(action * 6.93);
    const settle = T.MathUtils.smoothstep(action, 0.56, 0.89);
    const relaxed = 1 - ease;
    const flex = ease * Math.sin((action - 0.32) * 16.25);
    // The index leads in extension. The other fingers follow, with the
    // ring and little finger partly folded into the palm during the pinch.
    const curl = [
      amount + (0.1 * s - 0.12) * relaxed - 0.037 * ease - 0.092 * flex,
      amount + 0.115 * r * relaxed + 0.017 * ease + 0.064 * flex,
      amount * 0.53 + 0.362 + 0.127 * s + 0.094 * settle + 0.174 * flex,
      amount * 0.28 + 0.511 - 0.208 * r + 0.154 * ease + 0.088 * flex,
      amount + 0.092 * flex + 0.112 * relaxed * Math.cos(action * 9.7),
    ].map((k) => T.MathUtils.clamp(k, -0.045, 1.097));
    const turn = piece?.userData.longReach;
    const setting = piece?.userData.setting;
    const carry = turn ? T.MathUtils.smoothstep(action, 0.343, 0.528) : 0;
    const settleBack = turn
      ? 1 - T.MathUtils.smoothstep(action, 0.541, 0.746)
      : 0;
    const unroll = setting
      ? T.MathUtils.smoothstep(action, 0.544, 0.693) *
        (1 - T.MathUtils.smoothstep(action, 0.741, 0.9))
      : 0;
    if (turn) {
      curl[0] -= 0.139 * (1 - carry) * ease;
      curl[1] += 0.042 * (1 - carry);
      curl[2] -= 0.205 * settleBack;
      curl[3] -= 0.28 * settleBack;
      curl[4] += 0.076 * (1 - carry) * ease;
    }
    const drop = piece?.userData.release ?? 0;
    const open = (a: number, b: number) =>
      T.MathUtils.smoothstep(action, a, b) *
      (1 - T.MathUtils.smoothstep(action, 0.706, 0.87));
    if (drop) {
      // Leave a partly curved forefinger on the edge as the thumb
      // opens first. The ring finger folds back away from other tiles.
      curl[4] -= 0.296 * open(0.584, 0.643);
      curl[0] += 0.167 * open(0.57, 0.651);
      curl[1] -= 0.281 * open(0.61, 0.701);
      curl[2] += 0.225 * open(0.581, 0.692);
      curl[3] += 0.324 * open(0.495, 0.677);
    }
    if (setting) {
      curl[0] += 0.11 * unroll;
      curl[1] -= 0.22 * unroll;
      curl[2] -= 0.37 * unroll;
      curl[3] -= 0.13 * unroll;
      curl[4] -= 0.27 * unroll;
    }
    // The two ulnar fingers keep flexing even during the pinch. Use
    // individual tendon targets at each end of the reach instead of
    // extending a single closed-hand pose as a rigid hook.
    const phase = (a: number, b: number, c: number, d: number) =>
      T.MathUtils.smoothstep(action, a, b) *
      (1 - T.MathUtils.smoothstep(action, c, d));
    const lift = phase(0.218, 0.339, 0.434, 0.509),
      turning = phase(0.39, 0.494, 0.532, 0.668);
    const free = phase(0.662, 0.736, 0.822, 0.913);
    const take = phase(0.283, 0.37, 0.445, 0.54),
      seat = phase(0.493, 0.593, 0.652, 0.769);
    const shape = drop
      ? [
          -0.12 * free,
          0.18 * free,
          0.43 * lift -
            0.49 * turning +
            0.54 * phase(0.543, 0.62, 0.687, 0.763),
          0.81 * lift -
            0.27 * turning +
            0.88 * phase(0.508, 0.611, 0.698, 0.839),
          0,
        ]
      : [
          -0.27 * free,
          -0.365 * free,
          -0.327 * take + 0.51 * seat - 0.39 * phase(0.672, 0.74, 0.8, 0.855),
          -0.35 * take +
            0.764 * phase(0.364, 0.481, 0.55, 0.612) +
            0.46 * phase(0.629, 0.69, 0.731, 0.821),
          0,
        ];
    if (drop === 1) {
      // Relax the two free fingers as the weight of a turning
      // discard transfers from the thumb to the index finger.
      const rotate = phase(0.298, 0.424, 0.456, 0.54);
      const trail = phase(0.413, 0.515, 0.573, 0.666);
      curl[2] -= 0.279 * rotate;
      curl[3] -= 0.334 * trail;
      curl[4] += 0.08 * rotate - 0.143 * trail;
      shape[2] = 0.44 * lift - 0.54 * rotate + 0.39 * trail - 0.174 * free;
      shape[3] = 0.59 * lift - 0.534 * trail + 0.43 * free;
      const loosen = phase(0.373, 0.431, 0.472, 0.587);
      const guard = phase(0.544, 0.621, 0.702, 0.795);
      curl[0] += 0.121 * loosen - 0.213 * guard;
      curl[1] -= 0.185 * loosen;
      shape[2] += 0.63 * trail - 0.611 * guard;
      shape[3] += 0.23 * rotate - 0.467 * loosen + 0.34 * guard;
      // The index searches for the exposed edge before the middle
      // finger closes. Avoid a synchronous hook across all four tips.
      const reachEdge = phase(0.096, 0.17, 0.213, 0.285);
      const followEdge = phase(0.158, 0.241, 0.27, 0.332);
      curl[0] -= 0.22 * reachEdge;
      curl[1] += 0.081 * reachEdge - 0.14 * followEdge;
      shape[2] -= 0.312 * followEdge;
      shape[3] += 0.37 * reachEdge;
    }
    if (drop === 3) {
      // From the player's left hand the back of the little finger
      // faces the viewer. Open it before the wrist starts to roll
      // away. Otherwise the last two digits form a stationary loop.
      const peel = phase(0.513, 0.614, 0.665, 0.784);
      const fan = phase(0.586, 0.687, 0.721, 0.825);
      shape[2] = 0.32 * lift - 0.34 * turning + 0.19 * peel - 0.474 * fan;
      shape[3] =
        0.71 * lift -
        0.19 * turning +
        0.3 * peel -
        0.35 * phase(0.612, 0.721, 0.786, 0.847);
      curl[2] -= 0.32 * peel + 0.49 * fan;
      curl[3] -= 0.28 * peel + 0.38 * fan;
      curl[4] -= 0.151 * phase(0.641, 0.693, 0.764, 0.81);
      shape[0] -= 0.21 * phase(0.677, 0.756, 0.793, 0.857);
      shape[1] -= 0.43 * phase(0.64, 0.736, 0.775, 0.86);
      // The ring finger and pinky peel away in succession as the
      // index steers the last fraction of the slide.
      const clear = phase(0.432, 0.544, 0.598, 0.698);
      const flick = phase(0.539, 0.616, 0.664, 0.756);
      curl[1] -= 0.146 * flick;
      curl[0] += 0.083 * clear;
      shape[2] -= 0.412 * clear;
      shape[3] += 0.257 * clear - 0.381 * flick;
      curl[2] -= 0.26 * clear;
      curl[3] += 0.104 * clear - 0.361 * flick;
      // Keep the short fingers curled in while the index finishes
      // the push, then straighten each in turn on the way back.
      const late = phase(0.539, 0.659, 0.714, 0.778);
      const trailing = phase(0.604, 0.703, 0.762, 0.881);
      shape[2] = T.MathUtils.lerp(shape[2], 0.146, late);
      shape[3] = T.MathUtils.lerp(shape[3], 0.402, trailing);
      curl[3] += 0.189 * trailing;
      curl[1] += 0.107 * late;
    }
    if (turn) {
      // Wrap the free fingers back along the palm on the initial
      // lift. Open the ring finger as the index leads the hand home.
      const cradle = phase(0.219, 0.31, 0.372, 0.491);
      const extend = phase(0.364, 0.473, 0.565, 0.694);
      const reach = phase(0.526, 0.609, 0.699, 0.794);
      curl[2] += 0.105 * cradle - 0.313 * extend - 0.22 * free;
      curl[3] -= 0.313 * reach + 0.24 * free;
      shape[2] = 0.462 * cradle - 0.714 * extend + 0.198 * reach - 0.364 * free;
      shape[3] = 0.134 * cradle + 0.387 * extend - 0.53 * reach + 0.062 * free;
      const liftOff = phase(0.46, 0.543, 0.581, 0.657);
      const straighten = phase(0.63, 0.701, 0.742, 0.81);
      curl[1] -= 0.271 * liftOff;
      curl[0] += 0.108 * liftOff - 0.27 * straighten;
      curl[4] -= 0.149 * liftOff + 0.161 * straighten;
      shape[2] += 0.576 * liftOff - 0.483 * straighten;
      shape[3] -= 0.653 * liftOff - 0.395 * straighten;
    }
    if (piece?.userData.sideDraw) {
      // The two free digits keep the exposed corner clear. The little
      // finger unfolds ahead of the ring finger as the thumb slips off.
      const spread = phase(0.191, 0.245, 0.276, 0.352);
      const catchEdge = phase(0.331, 0.429, 0.492, 0.587);
      const follow = phase(0.478, 0.596, 0.644, 0.711);
      const uncurl = phase(0.627, 0.725, 0.813, 0.921);
      const release = phase(0.712, 0.785, 0.841, 0.967);
      curl[2] -= 0.319 * catchEdge + 0.47 * release;
      curl[3] -= 0.34 * follow + 0.52 * uncurl + 0.205 * spread;
      shape[2] =
        0.39 * lift - 0.562 * catchEdge + 0.364 * follow - 0.62 * release;
      shape[3] =
        -0.181 * lift +
        0.356 * catchEdge -
        0.27 * spread -
        0.473 * follow -
        0.661 * uncurl +
        0.213 * release;
      curl[1] -= 0.117 * uncurl;
      curl[4] -= 0.146 * release;
    }
    const inspect = piece?.userData.inspect;
    const pivot = inspect ? phase(0.392, 0.507, 0.556, 0.659) : 0;
    const roll = inspect ? phase(0.519, 0.583, 0.643, 0.726) : 0;
    const place = inspect ? phase(0.624, 0.711, 0.748, 0.831) : 0;
    const guide = inspect ? phase(0.714, 0.789, 0.827, 0.903) : 0;
    // On seating the tile the fingertip stays on the bevel, while
    // the last two joints bend under load, then extend to release.
    const press = inspect ? phase(0.688, 0.747, 0.765, 0.812) : 0;
    if (inspect) {
      curl[0] += 0.19 * roll - 0.23 * place;
      const pivotOut = phase(0.496, 0.568, 0.612, 0.687);
      curl[4] -= 0.133 * pivotOut;
      curl[1] -= 0.192 * pivotOut;
      shape[1] += 0.284 * phase(0.68, 0.754, 0.81, 0.852);
      curl[3] -= 0.214 * phase(0.459, 0.55, 0.602, 0.659);
      curl[1] -= 0.35 * pivot + 0.091 * guide;
      curl[2] -= 0.39 * roll + 0.26 * place;
      curl[3] += 0.18 * roll - 0.41 * place;
      curl[4] += 0.13 * pivot - 0.18 * place;
      // Middle finger trails the first grip change. The last two
      // fingers fold independently, opening again at the table edge.
      shape[2] =
        0.56 * take -
        0.46 * phase(0.444, 0.527, 0.573, 0.642) +
        0.78 * phase(0.562, 0.636, 0.67, 0.737) -
        0.61 * place;
      shape[3] =
        -0.21 * take +
        0.81 * phase(0.413, 0.479, 0.539, 0.587) -
        0.35 * phase(0.517, 0.596, 0.643, 0.721) +
        0.77 * phase(0.593, 0.667, 0.712, 0.804) -
        0.28 * guide;
    }
    // A precision pinch does not immobilise the entire hand. When
    // the index takes the load, lift the middle pad off the bevel.
    // The ring finger trails in extension, then folds in for landing.
    const unhook =
      drop === 1
        ? phase(0.335, 0.421, 0.462, 0.568)
        : turn
          ? phase(0.468, 0.535, 0.591, 0.68)
          : inspect
            ? phase(0.373, 0.47, 0.532, 0.664)
            : 0;
    const followIndex =
      drop === 1
        ? phase(0.282, 0.35, 0.42, 0.542)
        : turn
          ? phase(0.43, 0.497, 0.534, 0.622)
          : inspect
            ? phase(0.396, 0.504, 0.568, 0.643)
            : 0;
    if (unhook || followIndex) {
      curl[1] = T.MathUtils.lerp(curl[1], drop ? 0.459 : 0.283, unhook);
      curl[2] = T.MathUtils.lerp(curl[2], drop ? 0.406 : 0.421, followIndex);
      shape[2] *= 1 - followIndex;
      curl[3] = T.MathUtils.lerp(curl[3], drop ? 0.387 : 0.527, followIndex);
      shape[3] *= 1 - 0.86 * followIndex;
    }
    if (turn) {
      const tuck = phase(0.459, 0.562, 0.59, 0.668);
      const cradle = phase(0.472, 0.516, 0.545, 0.635);
      curl[0] += 0.224 * tuck;
      curl[1] += 0.26 * cradle;
      shape[2] = T.MathUtils.lerp(shape[2], 0.702, tuck);
      shape[3] = T.MathUtils.lerp(shape[3], 0.811, cradle);
      // Bring the free fingers in behind the pinch before the lifted
      // back turns to the table. Keep their release out of phase.
      shape[2] = T.MathUtils.lerp(
        shape[2],
        0.465,
        phase(0.378, 0.451, 0.484, 0.55),
      );
      shape[3] = T.MathUtils.lerp(
        shape[3],
        0.626,
        phase(0.361, 0.428, 0.493, 0.568),
      );
      const reachPast = piece?.userData.clearStack
        ? 0.62 * phase(0.145, 0.254, 0.317, 0.451)
        : 0;
      curl[2] -= 0.41 * reachPast;
      curl[3] -= 0.385 * reachPast;
      shape[2] = T.MathUtils.lerp(shape[2], -0.157, reachPast);
      shape[3] = T.MathUtils.lerp(shape[3], -0.094, reachPast);
    }
    if (drop === 1) {
      const tuck = phase(0.22, 0.301, 0.334, 0.414);
      const arc = phase(0.338, 0.403, 0.441, 0.524);
      shape[2] = T.MathUtils.lerp(shape[2], 0.226, arc);
      shape[3] = T.MathUtils.lerp(shape[3], -0.14, tuck);
      const reach = phase(0.016, 0.101, 0.149, 0.233);
      curl[0] -= 0.188 * reach;
      curl[1] -= 0.143 * reach;
      curl[2] -= 0.233 * reach;
      curl[3] -= 0.271 * tuck + 0.303 * reach;
      shape[3] -= 0.183 * reach;
      const fold = phase(0.37, 0.433, 0.473, 0.57);
      shape[3] = T.MathUtils.lerp(shape[3], 0.61, fold);
      curl[1] += 0.106 * tuck - 0.051 * arc;
      // The player taking an upright end tile steadies its top with
      // the middle finger. Curl the last two fingers against the palm
      // instead of reaching into the next tile with all four.
      const cradle = phase(0.118, 0.224, 0.411, 0.573);
      const loose = phase(0.151, 0.266, 0.347, 0.46);
      shape[2] = T.MathUtils.lerp(shape[2], 0.153, loose);
      shape[3] = T.MathUtils.lerp(shape[3], 0.054, cradle);
      curl[3] = T.MathUtils.lerp(curl[3], 0.627, cradle);
      curl[2] -= 0.103 * loose;
      curl[1] -= 0.183 * loose;
    }
    if (inspect) {
      // The middle finger rests against the index during the first
      // roll, then lifts independently. Tuck the little finger as the
      // upper edge crosses the palm, opening it again before seating.
      const tuck = phase(0.365, 0.427, 0.459, 0.537);
      const load = phase(0.412, 0.478, 0.499, 0.544);
      const release = phase(0.526, 0.589, 0.614, 0.67);
      shape[3] = T.MathUtils.lerp(shape[3], 0.681, tuck);
      shape[2] = T.MathUtils.lerp(shape[2], 0.472, load);
      curl[1] += 0.345 * tuck - 0.167 * release;
      curl[4] += 0.213 * load - 0.117 * release;
      shape[2] = T.MathUtils.lerp(
        shape[2],
        -0.091,
        phase(0.374, 0.426, 0.446, 0.492),
      );
      shape[3] = T.MathUtils.lerp(
        shape[3],
        0.744,
        phase(0.395, 0.463, 0.511, 0.579),
      );
    } else if (piece?.userData.sideDraw) {
      const liftAway = phase(0.321, 0.411, 0.473, 0.56);
      shape[3] = T.MathUtils.lerp(shape[3], -0.253, liftAway);
      shape[2] = T.MathUtils.lerp(shape[2], 0.172, liftAway);
      curl[3] -= 0.314 * liftAway;
      const trail = phase(0.644, 0.721, 0.797, 0.884);
      shape[3] = T.MathUtils.lerp(shape[3], 0.235, trail);
      curl[3] += 0.33 * trail;
      curl[2] += 0.204 * phase(0.701, 0.797, 0.831, 0.918);
    }
    if (turn) {
      // Keep the middle finger near the thumb during the turn. The
      // shorter fingers follow the lower lip after clearing the wall.
      const wrap = phase(0.357, 0.429, 0.524, 0.603);
      // The ring finger supports the near corner while the short
      // finger follows it around, well after leaving the wall.
      const catchLip = phase(0.384, 0.456, 0.48, 0.547);
      const openHand = phase(0.514, 0.579, 0.62, 0.716);
      curl[2] += 0.271 * wrap + 0.186 * catchLip - 0.22 * openHand;
      curl[3] +=
        0.227 * phase(0.41, 0.492, 0.538, 0.591) -
        0.301 * phase(0.555, 0.621, 0.675, 0.748);
      shape[2] = T.MathUtils.lerp(shape[2], -0.16, openHand);
      shape[3] = T.MathUtils.lerp(
        shape[3],
        -0.27,
        phase(0.541, 0.608, 0.642, 0.716),
      );
      curl[1] += 0.152 * wrap;
    }
    shape[0] *= relaxed;
    shape[1] *= relaxed;
    if (inspect) shape[1] -= 0.167 * pivot + 0.118 * guide;
    for (let i = 0; i < 5; i++)
      curl[i] = T.MathUtils.clamp(curl[i], -0.074, 1.115);
    for (const pad of this.pads) pad.set(0, 0, 0);
    if (piece && ease > 0.0) {
      hand.updateMatrix();
      piece.updateMatrix();
      const target = this.toHand
        .copy(hand.matrix)
        .invert()
        .multiply(piece.matrix);
      this.toPiece.copy(target).invert();
      const inv = piece.quaternion.clone().invert();
      const yaw = hand.rotation.y;
      const along = v(Math.sin(yaw), 0, Math.cos(yaw)).applyQuaternion(inv);
      const across = v(Math.cos(yaw), 0, -Math.sin(yaw))
        .applyQuaternion(inv)
        .multiplyScalar(Math.sign(hand.scale.x));
      const raise = v(0, 1, 0).applyQuaternion(inv);
      const level = drop ? 0.17 * open(0.517, 0.641) : 0;
      const height = 0.015 + 0.287 * raise.y * raise.y + level;
      const base = v();
      for (const i of [0, 1, 4]) {
        const flat = 1 - raise.y * raise.y;
        const offset =
          i === 1
            ? 0.061 - 0.032 * flat
            : i === 0
              ? -0.057 + 0.066 * flat
              : 0.018;
        const move = carry * settleBack;
        const breadth = turn ? 1.15 + 0.11 * move : 1;
        const padOffset = turn
          ? i === 0
            ? -0.061 * move
            : i === 4
              ? 0.073 * (1 - carry)
              : 0.076 * move
          : 0;
        const start = across
          .clone()
          .multiplyScalar(lateral[i] * breadth)
          .addScaledVector(raise, height + offset + padOffset);
        const lift = piece.userData.guide ?? 0;
        start.y += lift * (i === 0 ? 0.444 : i === 1 ? 0.329 : 0.0);
        if (drop === 1) {
          const pressureShift = phase(0.354, 0.448, 0.482, 0.587);
          start.y +=
            (i === 4 ? -0.077 : i === 0 ? 0.073 : -0.054) * pressureShift;
          start.addScaledVector(
            across,
            (i === 4 ? 0.042 : -0.042) * pressureShift,
          );
        }
        if (drop === 3) {
          const turnOver = phase(0.394, 0.517, 0.573, 0.656);
          const steer = phase(0.525, 0.583, 0.639, 0.718);
          start.y +=
            i === 0
              ? 0.049 * turnOver - 0.068 * steer
              : i === 1
                ? 0.151 * steer
                : -0.062 * turnOver;
          start.addScaledVector(
            across,
            (i === 1 ? 0.093 : i === 4 ? -0.137 : -0.079) * turnOver,
          );
        }
        if (turn) {
          // Shift the load from the middle finger to the index as the
          // palm turns. Keep the thumb on the corner until the tile seats.
          const pinch = phase(0.315, 0.402, 0.445, 0.549);
          const brace = phase(0.487, 0.567, 0.615, 0.728);
          const slide =
            i === 0
              ? 0.056 * pinch - 0.03 * brace
              : i === 1
                ? -0.04 * pinch + 0.083 * brace
                : 0.061 * brace - 0.03 * pinch;
          start.addScaledVector(across, slide);
          // As the tile turns upright move the pinch towards the
          // midline. The thumb and index remain on opposite faces.
          const midline = phase(0.419, 0.488, 0.565, 0.668);
          start.y -= (i === 1 ? 0.051 : 0.147) * midline * raise.y;
          start.y +=
            i === 0
              ? 0.067 * brace
              : i === 1
                ? 0.089 * pinch - 0.042 * brace
                : -0.047 * pinch + 0.033 * brace;
        }
        if (inspect) {
          // Roll the thumb around the face as the middle finger
          // unweights. The index pivots on the opposite edge.
          if (i === 4) {
            const edge = phase(0.492, 0.575, 0.624, 0.708);
            start.y += 0.194 * pivot - 0.247 * roll + 0.143 * place;
            start.addScaledVector(across, -0.128 * edge + 0.085 * guide);
          } else if (i === 0) {
            start.y += 0.089 * pivot - 0.145 * roll + 0.021 * place;
            start.x +=
              Math.sign(hand.scale.x) * (0.092 * place + 0.117 * guide);
          } else start.y += 0.14 * pivot + 0.084 * place + 0.137 * guide;
        }
        const dir = along.clone().multiplyScalar(i === 4 ? 1 : -1);
        // Ray exit of the rounded shell, dilated by each soft pad's radius.
        let lo = 0,
          hi = 1;
        for (let j = 0; j < 11; j++) {
          const t = (lo + hi) * 0.5;
          const dist = clearance(
            base.copy(start).addScaledVector(dir, t),
            this.surface,
          );
          if (
            dist > (turn ? (i === 4 ? 0.205 : 0.179) : i === 4 ? 0.164 : 0.129)
          )
            hi = t;
          else lo = t;
        }
        const distance = (lo + hi) * 0.5;
        const [open, closed] = this.centers[i];
        base.copy(open).lerp(closed, curl[i]);
        const peel = i === 4 ? (piece.userData.clearThumb ?? 0) : 0;
        // On the last left-handed push roll the thumb onto the
        // near face before the gap at the neighbour closes.
        start.addScaledVector(dir, Math.max(0.12, distance));
        if (piece.userData.clearStack) {
          // Pinch opposite bevels while the next stack is still
          // level with the thumb. Leave space for the upright rack.
          const top = piece.userData.clearStack;
          if (i === 4) {
            start.lerp(this.world.set(-0.018, -0.707, -0.089), top);
          } else if (i === 0) {
            start.lerp(
              this.world.set(
                inspect ? -0.236 : -0.218,
                inspect ? 0.585 : 0.595,
                inspect ? -0.16 : -0.206,
              ),
              top,
            );
          } else if (i === 1) {
            start.lerp(
              this.world.set(
                inspect ? -0.033 : 0.112,
                inspect ? 0.54 : 0.532,
                inspect ? -0.19 : -0.251,
              ),
              top,
            );
          }
        }
        if (inspect && i === 0 && hand.scale.x > 0) {
          // During the push the index runs over the bevel. A
          // ray tangent to the top edge can jump from one face
          // to the next. Drive that last contact along the lid.
          const place = phase(0.628, 0.706, 0.838, 0.884);
          const walk = T.MathUtils.smoothstep(action, 0.692, 0.833);
          start.lerp(
            this.world.set(
              -0.201 + 0.144 * walk,
              0.713 + 0.041 * walk,
              -0.049 + 0.087 * walk,
            ),
            place,
          );
        }
        if (inspect && i === 1) {
          start.y += 0.126 * pivot + 0.104 * guide;
          start.x += 0.123 * roll;
        }
        start.x += peel * 0.31;
        start.z += peel * 0.435;
        this.pads[i]
          .copy(start)
          .applyMatrix4(target)
          .sub(base)
          .clampLength(0, 0.203 + 0.086 * peel)
          .multiplyScalar(ease);
      }
      this.pads[1].multiplyScalar(1 - unhook);
      // Last two fingers fold back clear of the pieces alongside the grip.
      this.pads[2]
        .set(
          0.021 + 0.048 * settleBack,
          0.052 + 0.047 * s + 0.055 * carry,
          0.017 + 0.051 * r + 0.087 * settleBack,
        )
        .multiplyScalar(ease);
      this.pads[3]
        .set(
          0.067 + 0.063 * settleBack,
          0.035 + 0.042 * r + 0.049 * settleBack,
          0.073 - 0.042 * s - 0.087 * carry,
        )
        .multiplyScalar(ease);
    }
    // A pinch fixes points on the tile, not the direction of each
    // phalanx. Roll the last joints about the moving pad centres as
    // the thumb crosses the bevel and the middle finger takes weight.
    // Compute three small rotations per pose and use the same ones
    // for the surface normals before the contact solve.
    const rolling = !!piece && ease > 0;
    const load = phase(0.21, 0.33, 0.397, 0.49);
    const transfer = phase(0.366, 0.489, 0.54, 0.65);
    const brace = phase(0.519, 0.617, 0.688, 0.772);
    if (rolling) {
      const angles = inspect
        ? [
            0.137 * load - 0.31 * pivot + 0.274 * press - 0.187 * guide,
            -0.205 * load + 0.199 * roll - 0.11 * place,
            -0.19 * load + 0.255 * pivot - 0.239 * press + 0.119 * guide,
          ]
        : drop
          ? [
              -0.183 * load + 0.113 * transfer - 0.286 * brace,
              0.069 * load - 0.246 * transfer + 0.171 * brace,
              0.237 * load - 0.154 * transfer + 0.269 * brace,
            ]
          : [
              -0.196 * load + 0.151 * transfer - 0.323 * brace,
              0.125 * load - 0.293 * transfer + 0.16 * brace,
              // Seat the thumb on the flank first. Bending the IP joint
              // ahead of the lift turns it back over the tile like a hook.
              (turn ? -0.194 : -0.16) * load - 0.052 * transfer + 0.128 * brace,
            ];
      for (const d of [0, 1, 4]) {
        const [open, closed] = this.centers[d];
        const { pad, rotation } = this.knuckles[d];
        pad
          .copy(open)
          .lerp(closed, curl[d])
          .add(this.pads[d])
          .multiplyScalar(32767);
        const angle = angles[d === 4 ? 2 : d] * ease;
        rotation.setFromMatrix4(
          this.rollMatrix.makeRotationAxis(
            d === 4 ? thumbAxis : fingertipAxis,
            angle,
          ),
        );
      }
    }
    const oppose =
      ((0.003 + 0.017 * curl[4] + 0.009 * pivot - 0.007 * roll + 0.005 * flex) *
        32767) /
      127;
    this.flexSkin(curl, shape, ease, oppose);
    if (rolling) this.rollPads();
    if (piece && ease > 0)
      this.contact(
        ease,
        unhook,
        inspect
          ? 0.012 +
              0.023 * load +
              0.018 * pivot +
              0.046 * phase(0.683, 0.749, 0.785, 0.831)
          : turn
            ? 0.017 + 0.019 * phase(0.321, 0.398, 0.593, 0.747) + 0.017 * brace
            : 0.019,
      );
    if (
      drop &&
      action > 0.47 &&
      action < 0.84 &&
      piece?.userData.neighbors?.length
    )
      this.clearTable(hand, piece.userData.neighbors);
    this.geometry.attributes.contact.needsUpdate =
      this.position.needsUpdate =
      this.normal.needsUpdate =
        true;
  }

  // Keep the full mesh pass identical on either side of first
  // contact. Switching code paths inside this hot loop used to
  // interrupt the first pinch while the browser re-optimised it.
  private flexSkin(
    curl: number[],
    shape: number[],
    ease: number,
    oppose: number,
  ) {
    const a = this.position.array,
      b = this.normal.array;
    for (let j = 0; j < this.finger.length; j++) {
      const i = j * 3,
        d = this.finger[j],
        k = curl[d],
        v = this.pads[d];
      const weight = this.weight[j];
      // Local tissue compresses under pressure, not at the knuckle.
      this.pressed[j] = ease * this.padWeight[j];
      let bend = 0;
      if (weight > 0) {
        const extent = shape[d];
        bend = Math.abs(extent) * Math.min(1, weight * 2.4);
        const flexPosition = extent > 0 ? this.fist : this.spread;
        const flexNormal = extent > 0 ? this.fistNormal : this.spreadNormal;
        for (let l = i; l < i + 3; l++) {
          const x = this.open[l] + (this.closed[l] - this.open[l]) * k;
          const n = this.straight[l] + (this.bent[l] - this.straight[l]) * k;
          a[l] = x + (flexPosition[l] - x) * bend;
          b[l] = T.MathUtils.clamp(n + (flexNormal[l] - n) * bend, -127, 127);
        }
      } else {
        // The palm shares the main curl but no fingertip bend or
        // compression. Keep the dorsal tissue and the thumb web below.
        for (let l = i; l < i + 3; l++) {
          a[l] = this.open[l] + (this.closed[l] - this.open[l]) * k;
          b[l] = T.MathUtils.clamp(
            this.straight[l] + (this.bent[l] - this.straight[l]) * k,
            -127,
            127,
          );
        }
      }
      if (this.thenar[j] > 0.001 || this.relief[j]) {
        const tissue =
          oppose * this.thenar[j] + this.relief[j] * (0.58 + 0.47 * k);
        a[i] += b[i] * tissue;
        a[i + 1] += b[i + 1] * tissue;
        a[i + 2] += b[i + 2] * tissue;
      }
      if (!weight) continue;
      const length = 32767 * weight * (1 - bend);
      a[i] += length * v.x;
      a[i + 1] += length * v.y;
      a[i + 2] += length * v.z;
    }
  }

  private rollPads() {
    const a = this.position.array,
      b = this.normal.array;
    for (let h = 0; h < this.distal.length; h++) {
      const j = this.distal[h],
        i = j * 3,
        d = this.finger[j],
        weight = this.weight[j];
      const { pad, rotation } = this.knuckles[d];
      const influence = T.MathUtils.smoothstep(weight, 0.069, 0.732);
      const pt = this.joint
        .fromArray(a, i)
        .sub(pad)
        .applyMatrix3(rotation)
        .add(pad);
      const normal = this.surface.fromArray(b, i).applyMatrix3(rotation);
      a[i] += influence * (pt.x - a[i]);
      a[i + 1] += influence * (pt.y - a[i + 1]);
      a[i + 2] += influence * (pt.z - a[i + 2]);
      b[i] = T.MathUtils.clamp(b[i] + influence * (normal.x - b[i]), -127, 127);
      b[i + 1] = T.MathUtils.clamp(
        b[i + 1] + influence * (normal.y - b[i + 1]),
        -127,
        127,
      );
      b[i + 2] = T.MathUtils.clamp(
        b[i + 2] + influence * (normal.z - b[i + 2]),
        -127,
        127,
      );
    }
  }

  private avoid = new Float32Array(5);
  private world = new T.Vector3();
  private up = new T.Vector3();
  private neighbours?: readonly Pose[];
  private axes: { x: number; z: number; c: number; s: number }[] = [];
  // Goal tiles are immutable. Measure each fingertip above the nearby
  // discards, then lift the distal joint as a unit instead of flattening
  // a finger on the top of another tile. This also handles rotated pieces.
  private clearTable(hand: T.Object3D, neighbors: readonly Pose[]) {
    hand.updateMatrix();
    const a = this.position.array;
    this.avoid.fill(0);
    // The motion owns an immutable snapshot. Cache sine and cosine
    // for its lifetime, without retaining older discards.
    if (this.neighbours !== neighbors) {
      this.neighbours = neighbors;
      this.axes = neighbors.map(({ x, z, angle }) => ({
        x,
        z,
        c: Math.cos(angle),
        s: Math.sin(angle),
      }));
    }
    const tiles = this.axes;
    const vector = this.world,
      up = this.up.set(0, 1, 0);
    up.applyQuaternion(hand.quaternion.clone().invert()).divide(hand.scale);
    let max = 0;
    for (let j = 0; j < this.mobile.length; j++) {
      const i = this.mobile[j];
      const flex = this.weight[i];
      if (flex < 0.001) continue;
      vector
        .fromArray(a, i * 3)
        .multiplyScalar(1 / 32767)
        .applyMatrix4(hand.matrix);
      if (vector.y >= 0.569) continue;
      const digit = this.finger[i];
      for (const tile of tiles) {
        const x = vector.x - tile.x,
          z = vector.z - tile.z;
        if (x * x + z * z > 1.38) continue;
        const u = Math.max(0, Math.abs(x * tile.c + z * tile.s) - 0.36);
        const v = Math.max(0, Math.abs(z * tile.c - x * tile.s) - 0.51);
        if (u * u + v * v >= 0.364 ** 2) continue;
        const overlap =
          1 - T.MathUtils.smoothstep(Math.hypot(u, v), 0.092, 0.364);
        const lift =
          (overlap * (0.569 - vector.y)) / Math.max(0.18, Math.sqrt(flex));
        if (lift > this.avoid[digit]) this.avoid[digit] = Math.min(lift, 0.53);
        max = Math.max(max, lift);
      }
    }
    if (max <= 0) return;
    up.multiplyScalar(32767);
    for (let j = 0; j < this.mobile.length; j++) {
      const i = this.mobile[j];
      const lift = this.avoid[this.finger[i]] * Math.sqrt(this.weight[i]);
      if (lift <= 0) continue;
      a[3 * i] += up.x * lift;
      a[3 * i + 1] += up.y * lift;
      a[3 * i + 2] += up.z * lift;
    }
  }
  fingerSegments(hand: T.Object3D, endpoints: T.Vector3[]) {
    hand.updateMatrix();
    for (let i = 0; i < this.rings.length; i++) {
      const indices = this.rings[i];
      const point = endpoints[i].set(0, 0, 0);
      for (const index of indices)
        point.add(this.joint.fromBufferAttribute(this.position, index));
      point.multiplyScalar(1 / indices.length).applyMatrix4(hand.matrix);
    }
  }
  // Skin contact in the tile's frame. First settle each active finger
  // against the face nearest its pad, then flatten just the soft tissue
  // that would penetrate. The tile trajectory never depends on the hand.
  private contact(strength: number, unhook: number, compression: number) {
    const a = this.position.array,
      b = this.normal.array;
    const point = this.joint,
      n = this.surface;
    const gap = this.gap;
    gap.fill(0.19);
    this.load.fill(0);
    for (const p of this.push) p.set(0, 0, 0);
    for (let h = 0; h < this.distal.length; h++) {
      const j = this.distal[h];
      if (this.pressed[j] < 0.33) continue;
      const d = this.finger[j];
      point
        .fromArray(a, j * 3)
        .multiplyScalar(1 / 32767)
        .applyMatrix4(this.toPiece);
      // This vertex can only improve the existing minimum when its
      // nearest axial separation fits inside the current radius.
      const limit = gap[d] + lip;
      if (
        Math.abs(point.x) > core.x + limit ||
        Math.abs(point.y) > core.y + limit ||
        Math.abs(point.z) > core.z + limit
      )
        continue;
      const dist = clearance(point, n);
      if (dist < gap[d]) {
        gap[d] = dist;
        this.push[d].copy(n);
        this.anchor[d].copy(point);
        this.outward[d].copy(n);
      }
    }
    for (const d of [0, 1, 4]) {
      const support = d === 1 ? strength * (1 - unhook) : strength;
      const shift = T.MathUtils.clamp(
        gap[d] + compression,
        -0.072,
        d === 4 ? 0.165 : d === 1 ? 0.177 : 0.137 + 0.057 * unhook,
      );
      // The distal pad spreads sideways when it takes the load. Use
      // the actual depth reached by this pad after the travel limit.
      this.load[d] =
        Math.min(compression, Math.max(0, shift - gap[d])) * support;
      if (this.load[d]) {
        const a = this.anchor[d],
          plane = this.supportPlane[d];
        // Blend face directions at the corner. Choosing just the
        // closest axis flips the pad as it slides past the bevel.
        const blend = 1 - T.MathUtils.smoothstep(gap[d], -0.08, -0.003);
        plane
          .set(
            Math.sign(a.x) * Math.exp((Math.abs(a.x) - core.x) * 22),
            Math.sign(a.y) * Math.exp((Math.abs(a.y) - core.y) * 22),
            Math.sign(a.z) * Math.exp((Math.abs(a.z) - core.z) * 22),
          )
          .normalize()
          .lerp(this.outward[d], 1 - blend)
          .normalize();
        this.supportDepth[d] =
          lip +
          skinGap +
          Math.abs(plane.x) * core.x +
          Math.abs(plane.y) * core.y +
          Math.abs(plane.z) * core.z;
      }
      this.push[d].multiplyScalar(
        -shift * support * T.MathUtils.smoothstep(support, 0.55, 0.97),
      );
      this.displaced[d] = this.push[d].lengthSq() > 0 ? 1 : 0;
    }
    for (let h = 0; h < this.mobile.length; h++) {
      const j = this.mobile[h];
      const d = this.finger[j],
        i = 3 * j;
      const loaded = this.load[d] > 0 && this.weight[j] > 0.58;
      const moved = this.displaced[d];
      point
        .fromArray(a, i)
        .multiplyScalar(1 / 32767)
        .applyMatrix4(this.toPiece);
      // Outside the contact box a vertex with neither pressure nor
      // support already has the right quantised coordinates.
      if (
        !moved &&
        !loaded &&
        (Math.abs(point.x) >= 0.43 ||
          Math.abs(point.y) >= 0.58 ||
          Math.abs(point.z) >= 0.25)
      )
        continue;
      if (loaded) {
        const delta = this.tangent.subVectors(point, this.anchor[d]);
        const radius2 = delta.lengthSq();
        if (radius2 < 0.095) {
          const normal = this.outward[d];
          delta.addScaledVector(normal, -normal.dot(delta));
          const weight = 1 - radius2 / 0.095;
          // A load maximum at the centre of the pad displaces tissue
          // into the rim. Ease into the denser skin around the nail.
          const load = this.load[d] * weight;
          point.addScaledVector(delta, 9.8 * load * weight);
          this.pressed[j] *= 1 + 15 * load;
        }
      }
      if (moved) point.addScaledVector(this.push[d], this.weight[j]);
      // A fingertip is a connected patch. Projecting its vertices
      // independently onto two sides of a bevel leaves the triangle
      // between them cutting through the corner. Share one tangent
      // plane near the centre of pressure, relaxing at the pad rim.
      if (loaded) {
        const delta = this.tangent.subVectors(point, this.anchor[d]);
        const radius2 = delta.lengthSq();
        if (radius2 < 0.091) {
          const normal = this.supportPlane[d];
          const depth = this.supportDepth[d] - point.dot(normal);
          if (depth > 0) {
            const rim = 1 - T.MathUtils.smoothstep(radius2, 0.033, 0.091);
            point.addScaledVector(
              normal,
              Math.min(0.163, depth) * rim * strength,
            );
          }
        }
      }
      if (
        Math.abs(point.x) < 0.43 &&
        Math.abs(point.y) < 0.58 &&
        Math.abs(point.z) < 0.25
      ) {
        const dist = clearance(point, n);
        if (dist < skinGap) {
          point.addScaledVector(n, skinGap - dist);
          // A pad in contact takes on the plane's opposing normal.
          n.transformDirection(this.toHand);
          const k = T.MathUtils.smoothstep(-dist, -0.009, 0.046) * 0.74;
          b[i] = b[i] * (1 - k) - 127 * n.x * k;
          b[i + 1] = b[i + 1] * (1 - k) - 127 * n.y * k;
          b[i + 2] = b[i + 2] * (1 - k) - 127 * n.z * k;
        }
      }
      point.applyMatrix4(this.toHand).multiplyScalar(32767);
      a[i] = Math.round(point.x);
      a[i + 1] = Math.round(point.y);
      a[i + 2] = Math.round(point.z);
    }
  }
}
