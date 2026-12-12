import { MathUtils, Vector3, Vector4 } from "three";

// In the player's frame, +z points to the table. The lip of the cup
// is the pivot while drinking. Once released the wrist takes over.
const x = new Vector3(1, 0, 0),
  y = new Vector3(0, 1, 0),
  z = new Vector3(0, 0, 1);
const ease = (t: number, a: number, b: number) =>
  MathUtils.smootherstep(t, a, b);
export const radius = (height: number) => 0.923 + (0.113 * height) / 3.19;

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
    const down = ease(clock, 0.424, 1.894) - ease(clock, 35.56, 37.29);
    const leave = ease(clock, 0.271, 1.22) - ease(clock, 36.21, 37.18);
    const tilt = ease(clock, 0.17, 1.063) - ease(clock, 36.57, 37.38);
    const rest = ease(clock, 1.18, 2.87) - ease(clock, 34.26, 36.21);
    const shifted =
      ease(clock, 2.62, 3.28) -
      ease(clock, 6.26, 7.19) +
      0.69 * (ease(clock, 17.8, 19.13) - ease(clock, 24.93, 26.38));
    const extra = ease(clock, 1.37, 1.779) - ease(clock, 1.814, 2.31);
    const swing = Math.sin(Math.PI * down);
    const hold = 1 - down;
    const pitch =
      -0.521 * (1 - tilt) +
      0.026 * Math.sin(t * 2.622) * leave +
      0.059 * extra -
      0.078 * swing;
    const aim = 0.042 + 0.083 * leave * Math.cos(3.71 * t) - 0.063 * down;
    const dip = 0.052 + 0.124 * tilt;
    const yaw =
      0.461 +
      0.167 * down -
      0.168 * swing +
      0.078 * Math.sin(1.883 * t) * leave -
      0.083 * shifted -
      0.12 * extra;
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
    const cx =
      a * hold +
      down * (1.447 + 0.464 * shifted + 0.11 * Math.cos(1.97 * t)) +
      0.157 * leave +
      0.33 * swing;
    const cy =
      b * hold +
      down * (4.03 + 0.116 * breath - 0.134 * rest + 0.232 * shifted) -
      0.125 * extra;
    const cz =
      c * hold +
      down * (3.901 + 0.058 * Math.sin(1.72 * t)) +
      0.284 * leave +
      0.421 * swing;
    // Leaning to play a tile must not also carry the drink down into
    // the rack. Compensate the shoulder roll at the supporting elbow.
    const rise =
      (Math.max(0.0, spine.x - 0.106) * 5.79 + Math.max(0.0, -spine.z) * cx) *
      down;
    this.center.set(cx, cy + rise, cz, pitch);
    this.grip.set(yaw, aim, dip, 1 - leave);
    this.wrist
      .set(2.28, -0.084, 0.92)
      .applyAxisAngle(y, yaw)
      .applyAxisAngle(x, pitch)
      .applyAxisAngle(y, aim);
    this.wrist.add(this.pivot.set(cx, cy + rise, cz));
    const world = this.world
      .set(cx, cy + rise + 4.7, cz)
      .applyAxisAngle(x, spine.x)
      .applyAxisAngle(y, spine.y)
      .applyAxisAngle(z, spine.z);
    world.x += spine.w;
    world.y -= 4.7;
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
      this.flow
        .addScaledVector(this.speed, -0.043)
        .addScaledVector(force, 0.043);
      this.speed.copy(force);
      const n = Math.ceil(144 * dt),
        h = dt / n;
      for (let j = 0; j < n; j++) {
        this.flow
          .addScaledVector(this.slope, -h * 187)
          .multiplyScalar(Math.exp(-3.38 * h));
        this.slope.addScaledVector(this.flow, h);
      }
    }
    this.last.copy(world);
    const g = this.g
      .set(this.slope.x, 1, this.slope.z)
      .applyAxisAngle(z, -spine.z)
      .applyAxisAngle(y, -spine.y)
      .applyAxisAngle(x, -spine.x)
      .applyAxisAngle(y, -aim)
      .applyAxisAngle(x, -pitch)
      .applyAxisAngle(y, -yaw);
    const m = Math.max(0.32, g.y);
    const fill = Math.min(
      1.157 - 0.071 * leave,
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
    [0.571, -1.476],
    [0.602, -1.545],
    [0.683, -1.545],
    [0.724, -1.472],
    [0.771, -1.384],
    [0.84, -1.241],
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
          tri.push(a, a + count, b, b, a + count, b + count);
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
}
