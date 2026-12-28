import { MathUtils, Vector3 } from "three";

type AddVertex = (
  p: Vector3,
  part: number,
  arm: number,
  u: number,
  v: number,
) => void;

// The hair above the ear is combed into the base of a low knot. Its
// larger surface follows the scalp. The thinner flyaways keep their own
// length, taper and response to a turn.
export function hairAtNape(first: number, tri: number[], add: AddVertex) {
  const seed = (i: number) => {
    const f = Math.cos(i * 17.722 + 74.83) * 8835.974;
    return f - Math.floor(f);
  };
  const p = new Vector3();
  const tau = Math.PI * 2;
  const ribbon = (u: number, v: number, side: number, tag: number) => {
    const a = -2.77 + 3.079 * u;
    const t = v;
    const rear = Math.max(0, -Math.sin(a));
    const f = t * t;
    const r =
      1.72 +
      0.232 * Math.sin(Math.PI * t) -
      (0.74 - 0.137 * rear) * f -
      0.44 * (1 - MathUtils.smoothstep(t, 0.02, 0.63));
    const lifted = seed(717 + tag);
    const free = tag >= 95 && tag < 186;
    const wind = (0.142 + 0.33 * rear) * t;
    const curl = 0.021 * Math.sin(13.7 * a + t * 1.3) + 0.073 * lifted * t;
    const short = 1 - MathUtils.smoothstep(rear, 0.02, 0.73);
    const end =
      8.613 +
      0.386 * short +
      0.107 * Math.cos(3.7 * a) -
      (free ? 0.15 : 0.126) * seed(tag + 91);
    const arc = a + side * (1 - 0.877 * f) - wind * Math.cos(a);
    const width = r + curl + (free ? 0.071 : 0.059) * lifted * t;
    p.set(
      Math.cos(arc) * width,
      MathUtils.lerp(10.79, end, t),
      0.26 + Math.sin(arc) * width,
    );
    p.z -= 0.139 * rear * f;
    add(
      p,
      8,
      0.128 + 0.318 * lifted,
      830 * u,
      415 * (free ? 0.53 * t : 0.43 * t),
    );
  };
  const count = 88,
    steps = 11;
  for (let i = 0; i <= count; i++)
    for (let j = 0; j <= steps; j++) {
      ribbon(i / count, j / steps, 0, i);
      if (i && j) {
        const b = first + i * (steps + 1) + j,
          a = b - steps - 1;
        tri.push(a - 1, a, b - 1, b - 1, a, b);
      }
    }
  first += (steps + 1) * (count + 1);
  // The projected width of an individual hair is far below a pixel.
  // Model the locks as tapered, contiguous ribbons rooted in the nape.
  // The fine fibres are shaded on the ribbon, not separate triangles.
  for (let i = 0; i < 19; i++) {
    const u = (i * 0.618033989) % 1;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const width = (0.038 + 0.018 * seed(i)) * (1 - 0.56 * t * t);
      ribbon(u, t, -width, i + 95);
      ribbon(u, t, width, i + 95);
      const b = first + 2 * k;
      if (k) tri.push(b - 2, b - 1, b, b, b - 1, b + 1);
    }
    first += 2 * (steps + 1);
  }
  // Wind the knot on a curved axis passing through the hair tie.
  // Vary thickness and pitch between neighbouring coils.
  const points = 54;
  for (let g = 0; g < 5; g++) {
    const rows = g ? 8 : 24,
      turn = seed(14 + g) * tau;
    for (let i = 0; i <= points; i++) {
      const a = (i * tau) / points;
      const roll = turn + 2 * a + 0.41 * Math.cos(a * 3 + 0.16);
      for (let j = 0; j < rows; j++) {
        const b = (j * tau) / rows;
        const d = g ? 0.151 + 0.041 * Math.sin(roll + a * 3) : 0.49;
        const core = g ? 0.35 + 0.013 * g : 0;
        const lift = core * Math.cos(roll) + d * Math.cos(b);
        const deep = core * Math.sin(roll) + d * Math.sin(b);
        const r =
          0.534 +
          lift +
          0.043 * Math.cos(3 * a + 1.19) +
          0.024 * Math.sin(4 * a);
        p.set(
          0.077 + r * 0.918 * Math.cos(a),
          9.093 + r * 0.89 * Math.sin(a) + deep * 0.136,
          -1.69 -
            deep * 0.997 -
            0.131 * Math.cos(a - 0.546) -
            0.075 * Math.sin(2 * a),
        );
        add(
          p,
          8,
          1.17 + 0.076 * g,
          (830 * i) / points,
          415 * (0.42 + 0.253 * Math.cos(b)),
        );
        if (i) {
          const x = first + i * rows + j,
            y = first + i * rows + ((j + 1) % rows);
          tri.push(x - rows, y - rows, x, x, y - rows, y);
        }
      }
    }
    first += (points + 1) * rows;
  }
  for (let i = 0; i < 7; i++) {
    const a = tau * seed(i + 231);
    const lift = 0.016 + 0.038 * seed(i + 12) ** 3;
    const amount = 0.39 + 0.773 * seed(i + 197);
    for (let j = 0; j <= steps; j++) {
      const t = j / steps,
        k = a + amount * t;
      const arc = Math.sin(Math.PI * t);
      const r = 0.82 + (0.105 + lift) * arc + 0.04 * Math.cos(k * 3 + 1.19);
      const behind =
        -1.737 - 0.172 * Math.cos(k + 0.36) + 0.39 * (seed(i + 54) - 0.5);
      for (const sign of [-1, 1]) {
        const d = r + sign * (0.033 + seed(i) * 0.019) * (1 - 0.53 * t);
        p.set(
          0.079 + 0.946 * d * Math.cos(k),
          9.091 + 0.912 * d * Math.sin(k),
          behind - 0.079 * arc,
        );
        add(p, 8, 1.56 + seed(i + 73) * 0.36, (830 * k) / tau, 415 * t);
      }
      const b = first + 2 * j;
      if (j) tri.push(b - 2, b - 1, b, b, b - 1, b + 1);
    }
    first += 2 * (steps + 1);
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
  for (let i = 0; i < 13; i++) {
    const near = i < 5;
    const loose = near ? i < 2 : i < 9;
    const lock = near ? i / 5 : ((i - 5) * 0.618033989) % 1;
    const side = seed(i + 12);
    const spread = seed(i + 42) - 0.5;
    const end = near
      ? (loose ? 8.79 : 9.03) + 0.36 * seed(i + 496)
      : (loose ? 8.43 : 8.7) + 0.404 * seed(i + 791) + 0.287 * lock;
    const root = near ? 10.826 : 9.812;
    const width = (near ? 0.043 : 0.072) * (0.78 + 0.62 * side);
    for (let j = 0; j <= n; j++) {
      const t = j / n;
      const tip = t * t;
      const arc = Math.sin(t * Math.PI);
      const z = near
        ? 1.39 + 0.121 * lock - 0.179 * arc - 0.18 * tip
        : -0.331 + 0.871 * lock - 0.19 * arc - 0.207 * tip;
      const x = near
        ? 1.59 + 0.215 * arc - 0.193 * t + 0.128 * Math.sin(t * 4.71)
        : 1.768 + 0.145 * arc - 0.591 * tip;
      const y = root + (end - root) * t + 0.039 * spread * arc;
      const curl = spread * (0.078 * arc + 0.109 * tip);
      for (const k of [-1, 1]) {
        p.set(
          x + curl + (near ? 0.043 : 0.029) * side,
          y,
          z +
            0.068 * spread +
            0.087 * arc * spread +
            width * k * (1 - 0.85 * t * t * t),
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
