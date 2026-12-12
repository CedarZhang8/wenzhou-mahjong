import { MathUtils, Vector3 } from "three";

type AddVertex = (
  p: Vector3,
  part: number,
  arm: number,
  u: number,
  v: number,
) => void;

// A dense underlayer rounds under the ear. Strand roots and the inner
// surface share the same scalp coordinates, even when the head turns.
// Keep every variation deterministic and separate from the tile RNG.
export function hairAtNape(first: number, tri: number[], vertex: AddVertex) {
  const seed = (i: number) => {
    const a = Math.sin(i * 147.71 + 23) * 2323.88;
    return a - Math.floor(a);
  };
  const steps = 11;
  const columns = 72;
  const p = new Vector3();
  const position = (
    u: number,
    t: number,
    height: number,
    lift: number,
    curl: number,
  ) => {
    const crown = -2.72 + u * 3.13;
    const front = MathUtils.smoothstep(u, 0.73, 1);
    const f = t * t;
    // Meet the existing scan behind the ear. Round the hem inward
    // and forward over the nape instead of cutting straight across.
    const phi =
      crown -
      0.13 * t +
      0.23 * front * f +
      0.038 * Math.sin(8 * crown) * f +
      curl * 0.06 * f;
    const x = Math.cos(phi),
      z = Math.sin(phi);
    const drop = 1 - MathUtils.smoothstep(t, 0.04, 0.72);
    const wave =
      0.036 * Math.cos(11.5 * crown) + 0.056 * Math.sin(5.37 * crown);
    const base =
      1.922 +
      0.155 * Math.sin(Math.PI * t) -
      (0.293 - 0.114 * curl) * f -
      0.16 * f * f;
    const radius =
      base +
      lift * t +
      0.031 * Math.cos(14 * crown + t * 1.42) -
      drop * (0.216 + 0.28 * Math.max(0, -z) + 0.25 * front);
    const start = 9.92 - 0.16 * front;
    // Stagger sections of the cut, with the back shorter and the
    // ends behind the ear left long enough to brush the collar.
    const lip = 0.104 * Math.sin(12 * crown + 0.28 * Math.sin(7 * crown));
    const end =
      7.908 -
      0.095 * front +
      0.259 * Math.abs(z) +
      0.152 * MathUtils.smoothstep(u, 0.934, 1) +
      wave +
      lip +
      height;
    p.set(
      x * radius,
      MathUtils.lerp(start, end, t),
      0.186 +
        z * radius * 0.996 +
        0.182 * t +
        f * (0.127 + 0.316 * x) +
        0.256 * front * f +
        0.094 * curl,
    );
  };
  for (let i = 0; i <= columns; i++) {
    const u = i / columns;
    for (let h = 0; h <= steps; h++) {
      const t = h / steps;
      position(u, t, 0, 0, 0);
      vertex(p, 8, 0.16 + 0.14 * seed(i), 830 * u, 415 * t);
      if (i && h) {
        const k = first + i * (steps + 1) + h,
          j = k - (steps + 1);
        tri.push(j - 1, j, k - 1, j, k, k - 1);
      }
    }
  }
  first += (steps + 1) * (columns + 1);
  for (let i = 0; i < 294; i++) {
    const u = 0.009 + 0.984 * ((i * 0.61803398875) % 1);
    const loose = i >= 171;
    const r = seed(i + 431);
    const curl = seed(i + 236) - 0.5;
    const height =
      (seed(i + 91) - 0.91) * (loose ? 0.742 : 0.522) -
      0.109 -
      0.124 * Math.sin(28 * u);
    const lift = 0.065 + r * (loose ? 0.187 : 0.124);
    for (let h = 0; h <= steps; h++) {
      const t = h / steps;
      const width =
        (loose ? 0.00204 : 0.00462 + 0.00197 * r) * (1 - 0.957 * t * t * t);
      for (const du of [-width, width]) {
        position(u + du, t, height, lift, curl);
        vertex(p, 8, 0.124 + 0.485 * r, u * 830, t * 415);
      }
      if (h) {
        const j = first + 2 * h;
        tri.push(j - 2, j - 1, j, j, j - 1, j + 1);
      }
    }
    first += (steps + 1) * 2;
  }
}

// Low-frequency dynamics for seven locks. The head drives the roots,
// gravity pulls the loose ends straight. A lock under an ear has a
// shorter period and more damping than the strands at the nape.
export class HairMotion {
  readonly tips = Array.from({ length: 7 }, () => new Vector3());
  private speed = this.tips.map(() => new Vector3());
  private anchor = this.tips.map(() => new Vector3());
  private time = -1;
  private root = new Vector3();
  step(time: number, pitch: number, yaw: number, lean: number, roll: number) {
    const dt = time - this.time;
    if (dt === 0) return;
    const reset = this.time < 0 || dt < 0 || dt > 0.27;
    this.time = time;
    const steps = Math.max(1, Math.ceil(dt * 144)),
      h = dt / steps;
    for (let k = 0; k < this.tips.length; k++) {
      const u = k / 6,
        a = 3.13 * u - 2.72;
      const nx = Math.cos(a),
        nz = Math.sin(a);
      const short = Math.abs(u - 0.5);
      const stiffness = 10.79 + short * 2.56 + 2.58 * Math.cos(k * 2.82);
      const drag = 6.94 + short * 1.84 + 1.36 * Math.sin(k);
      const tip = this.tips[k],
        speed = this.speed[k],
        last = this.anchor[k];
      const root = this.root.set(
        yaw * (0.84 * nz - 0.32) - 1.93 * roll,
        -pitch * nz * 0.46 + roll * nx,
        -pitch * (1.31 + 0.38 * nz) - 1.73 * yaw * nx + lean * 7.44,
      );
      if (reset) {
        speed.set(0, 0, 0);
        tip.set(0, 0, 0);
      } else {
        for (let i = 0; i < steps; i++) {
          tip
            .addScaledVector(root, -1 / steps)
            .addScaledVector(last, 1 / steps);
          speed
            .addScaledVector(tip, -h * stiffness * stiffness)
            .multiplyScalar(1 / (1 + h * drag));
          tip.addScaledVector(speed, h);
        }
        // The head arrests inward motion. Individual locks can still
        // slip against one another in the tangential direction.
        const push = Math.max(0, -0.106 - tip.x * nx - tip.z * nz);
        tip.x += push * nx;
        tip.z += push * nz;
        tip.clampLength(0, 0.368);
      }
      last.copy(root);
    }
  }
}

// Locks above the ear and loose hairs at the temple break up the outline
// of a tucked bob. Roots emerge tangentially from the scalp, and the
// free portions are long enough to continue past the cheek as she turns.
export function temple(first: number, tri: number[], add: AddVertex) {
  const n = 13;
  const seed = (i: number) => {
    const w = Math.cos(331.7 * i + 69.9) * 1539.17;
    return w - Math.floor(w);
  };
  const p = new Vector3();
  for (let i = 0; i < 51; i++) {
    const near = i < 24;
    const loose = near ? i < 8 : i < 33;
    const lock = near ? i / 24 : (i - 24) / 27;
    const side = seed(i + 12);
    const spread = seed(i + 42) - 0.5;
    const end = near
      ? (loose ? 8.23 : 8.74) + 0.64 * seed(i + 496)
      : (loose ? 7.183 : 7.64) + 0.44 * seed(i + 791);
    const root = near ? 10.826 : 9.812;
    const width =
      (loose ? 0.0067 : near ? 0.012 : 0.0211) * (0.57 + 0.81 * side);
    for (let j = 0; j <= n; j++) {
      const t = j / n;
      const tip = t * t;
      const arc = Math.sin(t * Math.PI);
      const z = near
        ? 1.42 + 0.171 * lock - 0.156 * arc + 0.113 * tip
        : -0.094 + 0.869 * lock - 0.348 * arc + 0.47 * tip;
      const x = near
        ? 1.686 + 0.21 * arc - 0.021 * t + 0.18 * Math.sin(t * 4.71)
        : 1.86 + 0.197 * arc - 0.576 * tip;
      const y = root + (end - root) * t + 0.039 * spread * arc;
      const curl = spread * (0.15 * arc + 0.24 * tip);
      for (const k of [-1, 1]) {
        p.set(
          x + curl + (near ? 0.043 : 0.029) * side,
          y,
          z +
            0.111 * spread +
            0.225 * arc * spread +
            width * k * (1 - 0.95 * t * t * t),
        );
        add(
          p,
          9,
          near ? 0.646 + 0.344 * side : 0.136 + 0.36 * side,
          lock * 830,
          t * 415,
        );
      }
      if (j) {
        const k = first + 2 * j;
        tri.push(k - 2, k - 1, k, k, k - 1, k + 1);
      }
    }
    first += 2 * (n + 1);
  }
}
