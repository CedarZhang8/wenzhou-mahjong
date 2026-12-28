import { Euler, MathUtils, Quaternion, Vector3, Vector4 } from "three";

// In the player's frame, +z points to the table. The lip of the cup
// is the pivot while drinking. Once released the wrist takes over.
const x = new Vector3(1, 0, 0),
  y = new Vector3(0, 1, 0),
  z = new Vector3(0, 0, 1);
const ease = (t: number, a: number, b: number) =>
  MathUtils.smootherstep(t, a, b);
export const radius = (height: number) => 0.923 + (0.113 * height) / 3.19;

// Center of the recessed wooden cup rest in the seated frame, with
// no contribution from the player's spine. The foot ring is 1.545 below
// the ceramic's origin.
export const tray = new Vector3(5.14, -0.31, 3.39);
const base = tray.clone().addScaledVector(y, 1.545);
const stone = new Quaternion().setFromAxisAngle(y, 1.244);

// The offline cylinder solve preserves the length of each phalanx.
// Add compression of the soft pads at load-bearing contact points.
export function aroundCup(p: Vector3, scan: Vector3, anchor: Vector3) {
  p.set(scan.z + 0.247, 0.158 - scan.x, scan.y + 0.294).multiplyScalar(3.19);
  const thumb = MathUtils.smoothstep(anchor.x, 0.226, 0.293);
  const pad =
    MathUtils.smoothstep(anchor.y, 0.241, 0.738) +
    0.81 * thumb * MathUtils.smoothstep(anchor.y, 0.06, 0.377);
  const distance = Math.hypot(p.x, p.z);
  const scale = Math.max(
    0.16,
    1 - (0.057 * pad) / distance,
    (radius(p.y) - 0.002) / distance,
  );
  p.x *= scale;
  p.z *= scale;
  return p;
}

export class Tea {
  readonly center = new Vector4();
  readonly grip = new Vector4();
  readonly ceramic = new Quaternion();
  readonly hand = new Quaternion();
  readonly release = new Vector4();
  readonly restCup = new Vector4(tray.x, tray.y, tray.z, 0);
  readonly handWorld = new Vector3();
  private angles = new Euler();
  private q = new Quaternion();
  private hip = new Quaternion();
  private target = new Vector3();
  readonly surface = new Vector4();
  readonly wrist = new Vector3();
  readonly world = new Vector3();
  private lip = new Vector3();
  private pivot = new Vector3();
  private g = new Vector3();
  private previous = -1;
  private last = new Vector3();
  private speed = new Vector3();
  private flow = new Vector3();
  private slope = new Vector3();

  pose(t: number, spine: Vector4, breath: number) {
    const clock = t % 37.41;
    // Take the weight off the rim before moving sideways to the rest.
    // On the return journey the fingers close before the cup rises.
    const down = ease(clock, 0.378, 1.743) - ease(clock, 35.47, 37.29);
    const leave = ease(clock, 0.271, 1.22) - ease(clock, 36.21, 37.18);
    const tilt = ease(clock, 0.17, 1.063) - ease(clock, 36.57, 37.38);
    const dock = ease(clock, 0.697, 1.796) - ease(clock, 35.39, 36.795);
    const open = ease(clock, 1.582, 2.165) - ease(clock, 34.853, 35.357);
    const away = ease(clock, 1.732, 2.279) - ease(clock, 34.318, 35.099);
    const lower = ease(clock, 1.961, 2.899) - ease(clock, 33.749, 34.637);
    const lap = ease(clock, 2.551, 3.581) - ease(clock, 33.113, 34.027);
    const turn = ease(clock, 1.831, 2.413) - ease(clock, 34.393, 34.915);
    const swing = Math.sin(Math.PI * down);
    const hold = 1 - down;
    const pitch =
      -0.521 * (1 - tilt) + 0.026 * Math.sin(t * 2.622) * leave - 0.078 * swing;
    const aim = 0.042 + 0.083 * leave * Math.cos(3.71 * t) - 0.063 * down;
    const dip = 0.052 + 0.124 * tilt;
    const yaw =
      0.461 +
      0.387 * down -
      0.168 * swing +
      0.078 * Math.sin(1.883 * t) * leave;
    // A shallow tilt lets the rim stay on the lower lip without running
    // the opposite side through the bridge of the nose.
    this.lip.set(0, 0.763, 2.345).applyAxisAngle(x, dip).applyAxisAngle(y, aim);
    this.lip.y += 7.68 + 0.08 * breath;
    this.lip.z += 0.8;
    this.pivot
      .set(0, 1.589, -1.007)
      .applyAxisAngle(x, pitch)
      .applyAxisAngle(y, aim);
    this.lip.sub(this.pivot);
    const { x: a, y: b, z: c } = this.lip;
    this.hip.setFromEuler(this.angles.set(spine.x, spine.y, spine.z, "ZYX"));
    const world = this.world
      .set(
        a * hold + down * 1.93 + 0.129 * leave + 0.15 * swing,
        b * hold + down * (3.68 + 0.116 * breath) + 4.7,
        c * hold + down * 3.958 + 0.282 * leave + 0.421 * swing,
      )
      .applyQuaternion(this.hip);
    world.x += spine.w;
    world.y -= 4.7;
    // Approach the tray in world space, even if the playing shoulder
    // leans forward at the same instant. Clear the tile row first.
    world.lerp(base, dock);
    world.y += 0.19 * Math.sin(Math.PI * dock);
    world.x += 0.57 * Math.sin(Math.PI * dock);
    // Pass outside the jacket even when the shoulder turns towards
    // the hand. Preserve the contact at both ends of the movement.
    world.z += 0.452 * Math.sin(Math.PI * dock) * Math.sin(Math.PI * down);
    const height = Math.max(0, world.y - base.y);
    world.z = Math.min(
      world.z,
      tray.z + 0.11 * height + 0.193 * height * height,
    );
    this.ceramic
      .copy(this.hip)
      .multiply(this.q.setFromAxisAngle(y, aim))
      .multiply(this.q.setFromAxisAngle(x, pitch))
      .multiply(this.q.setFromAxisAngle(y, yaw))
      .slerp(stone, dock);
    this.hip.invert();
    const local = this.pivot.copy(world);
    local.x -= spine.w;
    local.y += 4.7;
    local.applyQuaternion(this.hip);
    local.y -= 4.7;
    this.ceramic.premultiply(this.hip);
    this.center.set(local.x, local.y, local.z, pitch);
    this.grip.set(yaw, aim, dip, 1 - leave);
    // Lift the heel of the hand clear of the well, then bring the
    // elbow in. The wrist, not the cup, is now the pivot.
    this.release.set(open, away, lower, lap);
    this.restCup.w = 1 - MathUtils.smoothstep(world.y - base.y, 0, 1.13);
    this.hand.copy(this.ceramic);
    this.wrist
      .set(
        2.28 + 3.37 * away,
        -0.084 + 0.357 * Math.sin(Math.PI * away),
        0.92 + 0.485 * away,
      )
      .applyQuaternion(this.hand)
      .add(local);
    this.target
      .set(7.072 - spine.w, -3.114 + 4.7, -0.216)
      .applyQuaternion(this.hip);
    this.target.y -= 4.7;
    this.wrist.lerp(this.target, lower);
    this.wrist.lerp(
      this.target.set(4.68 + 0.101 * breath, -2.67 + 0.046 * breath, 3.45),
      lap,
    );
    this.hand.slerp(
      this.q
        .setFromEuler(this.angles.set(0.401, 1.676, -0.027, "ZXY"))
        .premultiply(this.hip),
      turn,
    );
    this.hand.slerp(
      this.q
        .setFromEuler(this.angles.set(0.814, 1.533, 0.085, "ZXY"))
        .premultiply(this.hip),
      lower,
    );
    this.hand.slerp(
      this.q.setFromEuler(this.angles.set(0.93, 0.508, 0.46, "ZYX")),
      lap,
    );
    const roll =
      Math.sin(away * Math.PI) * 0.394 +
      0.733 * away * (1 - lower) -
      0.202 * Math.sin(lower * Math.PI);
    this.hand.multiply(this.q.setFromAxisAngle(x, -roll));
    this.hip.invert();
    this.handWorld.copy(this.wrist);
    this.handWorld.y += 4.7;
    this.handWorld.applyQuaternion(this.hip);
    this.handWorld.x += spine.w;
    this.handWorld.y -= 4.7;
    this.handWorld.applyAxisAngle(y, Math.PI / 2);
    this.handWorld.x -= 14.93;
    // The free surface follows world gravity. Translational acceleration
    // excites a damped tilt that persists after the hand comes to rest.
    const dt = t - this.previous;
    if (dt === 0) {
      world.applyAxisAngle(y, Math.PI / 2);
      world.x -= 14.93;
      return down;
    }
    this.previous = t;
    const force = this.pivot.subVectors(world, this.last);
    if (dt < 0 || dt > 0.25) {
      this.slope.set(0, 0, 0);
      this.flow.set(0, 0, 0);
      this.speed.set(0, 0, 0);
    } else {
      force.multiplyScalar(1 / dt);
      // An impulse from horizontal acceleration, with a smaller
      // component from vertical braking at the foot ring.
      this.flow
        .addScaledVector(this.speed, -0.858)
        .addScaledVector(force, 0.858);
      this.flow.x += 0.048 * (force.y - this.speed.y);
      this.flow.z -= 0.063 * (force.y - this.speed.y);
      this.flow.y = 0;
      // The foot seats, transferring the last sideways impulse to
      // the liquid. Cross the event only once regardless of frame rate.
      if (clock >= 1.773 && clock - dt < 1.773) {
        this.flow.x += 2.274;
        this.flow.z += 0.703;
      }
      this.speed.copy(force);
      const n = Math.ceil(144 * dt),
        h = dt / n;
      for (let j = 0; j < n; j++) {
        this.flow
          .addScaledVector(this.slope, -h * 292)
          .multiplyScalar(Math.exp(-3.23 * h));
        this.slope.addScaledVector(this.flow, h).clampLength(0, 0.205);
      }
    }
    this.last.copy(world);
    const g = this.g
      .set(this.slope.x, 1, this.slope.z)
      .applyAxisAngle(z, -spine.z)
      .applyAxisAngle(y, -spine.y)
      .applyAxisAngle(x, -spine.x)
      .applyQuaternion(this.q.copy(this.ceramic).invert());
    const m = Math.max(0.32, g.y);
    const fill = Math.min(
      1.362 - 0.062 * leave,
      1.553 - (0.938 * Math.hypot(g.x, g.z)) / m,
    );
    this.surface.set(-g.x / m, -g.z / m, fill, this.slope.length());
    world.applyAxisAngle(y, Math.PI / 2);
    world.x -= 14.93;
    return down;
  }
}

type Vertex = (
  p: Vector3,
  part: number,
  arm: number,
  u: number,
  v: number,
) => void;
export function teacup(first: number, tri: number[], vertex: Vertex) {
  const sections = [
    [0.002, -1.442],
    // Recess the bottom inside a ceramic foot. The narrow contact
    // patch stays at the same height when the cup is put down.
    [0.516, -1.446],
    [0.562, -1.462],
    [0.584, -1.49],
    [0.593, -1.534],
    [0.608, -1.545],
    [0.677, -1.545],
    [0.694, -1.537],
    [0.703, -1.508],
    [0.717, -1.476],
    [0.753, -1.431],
    [0.797, -1.369],
    [0.841, -1.281],
    [0.869, -1.2],
    [radius(-1.126), -1.126],
    [radius(-0.81), -0.81],
    [radius(-0.46), -0.46],
    [radius(-0.23), -0.23],
    [radius(0), 0],
    [radius(0.38), 0.38],
    [radius(0.66), 0.66],
    [radius(0.95), 0.95],
    [radius(1.28), 1.28],
    [0.996, 1.479],
    [1.017, 1.551],
    [1.004, 1.589],
    [0.982, 1.601],
    [0.963, 1.597],
    [0.94, 1.561],
    [0.915, 1.339],
    [0.881, 0.852],
    [0.836, -0.676],
    [0.747, -1.19],
    [0.489, -1.246],
    [0.001, -1.267],
  ];
  const count = 64,
    p = new Vector3();
  function lathe(profile: number[][], part: number) {
    for (let i = 0; i < profile.length; i++) {
      const [r, h] = profile[i];
      for (let j = 0; j < count; j++) {
        const angle = (j * 2 * Math.PI) / count;
        const ripple = Math.sin(3 * angle + h * 0.34) * 0.0029;
        const ray = r * (1 + ripple);
        p.set(Math.cos(angle) * ray, h, Math.sin(angle) * ray);
        if (part === 12 && i >= 5 && i < profile.length - 1) {
          const blend = MathUtils.smoothstep(i, 5, 7);
          const k = Math.pow(
            Math.cos(angle) ** 8 + Math.sin(angle) ** 8,
            -1 / 8,
          );
          p.x *= MathUtils.lerp(1, 1.107 * k, blend);
          p.z *= MathUtils.lerp(1, (p.z > 0 ? 1.34 : 1.02) * k, blend);
        }
        vertex(
          p,
          part,
          i / (profile.length - 1),
          (j * 830) / count,
          (h + 1.55) * 131,
        );
        if (i) {
          const a = first + (i - 1) * count + j,
            b = first + (i - 1) * count + ((j + 1) % count);
          // The rest is turned from the centre of its TOP face down
          // to its underside. The ceramic starts under the foot ring,
          // and the tea starts on the rim. Keep normals facing the air.
          if (part === 12) tri.push(a, b, a + count, b, b + count, a + count);
          else tri.push(a, a + count, b, b, a + count, b + count);
        }
      }
    }
    first += profile.length * count;
  }
  lathe(sections, 10);
  // An inset annulus produces a concave meniscus at the glaze.
  lathe(
    [
      [0.965, 0.039],
      [0.899, 0.014],
      [0.858, 0.002],
      [0.755, 0],
      [0.563, 0],
      [0.35, 0],
      [0.001, 0],
    ],
    11,
  );
  // Turned hardwood cup rest with a shallow well. The lip underneath
  // runs back into the drawer rail rather than hanging in midair.
  lathe(
    [
      [0.001, 0],
      [0.84, 0],
      [1.033, 0.009],
      [1.06, 0.028],
      [1.085, 0.109],
      [1.117, 0.132],
      [1.213, 0.132],
      [1.251, 0.116],
      [1.271, 0.077],
      [1.271, -0.145],
      [1.239, -0.176],
      [1.168, -0.204],
      [0.001, -0.204],
    ],
    12,
  );
}
