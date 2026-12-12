import { CatmullRomCurve3, MathUtils, Vector3, Vector4 } from "three";

// Cross sections of a bent sleeve. Fix the wrist at the base of the palm
// before interpolating the elbow. Rotating vertices directly at the joint
// would squeeze the sleeve to zero volume as it bends back on itself.
const up = [
  [2.75, 5.98, 0.08],
  [3.83, 5.36, 0.12],
  [4.42, 4.69, 0.438],
  [4.84, 3.58, 1.26],
  [5.04, 2.84, 2.08],
  [4.99, 1.76, 3.0],
  [4.92, 1.13, 4.12],
  [4.25, 1.34, 4.19],
  [3.64, 1.95, 4.17],
  [3.07, 2.94, 3.83],
  [2.51, 4.12, 3.55],
  [1.971, 4.54, 3.33],
].map((p) => new Vector3(...p));
const down = [
  [2.75, 5.98, 0.08],
  [3.71, 5.21, 0.06],
  [4.24, 4.56, 0.07],
  [4.42, 3.41, 0.106],
  [4.64, 2.11, 0.02],
  [4.75, 0.73, 0.134],
  [4.62, -0.52, 0.43],
  [4.36, -1.28, 1.13],
  [3.89, -1.68, 1.87],
  [3.04, -1.82, 2.52],
  [2.33, -1.81, 3.173],
  [1.91, -1.62, 3.35],
].map((p) => new Vector3(...p));
const widths = [
  0.56, 1.1, 1.33, 1.34, 1.27, 1.21, 1.194, 1.191, 1.168, 1.077, 0.941, 0.874,
];
const rings = 23;
export class SupportArm {
  readonly sections = Array.from({ length: 3 * rings }, () => new Vector4());
  private curve = new CatmullRomCurve3(
    up.map((p) => p.clone()),
    false,
    "centripetal",
  );
  private spine = Array.from({ length: rings }, () => new Vector3());
  private dir = new Vector3();
  private average = new Vector3();
  private x = new Vector3();
  private transverse = new Vector3();
  pose(path: number, fall: number, wrist: Vector3) {
    const c = this.curve.points;
    const swing = Math.sin(Math.PI * path);
    const travel = MathUtils.lerp(path, fall, 0.27);
    for (let i = 0; i < c.length; i++) {
      const carry = MathUtils.smoothstep(i, 3, 10);
      const next = c[i];
      next.lerpVectors(up[i], down[i], travel * (1 - 0.49 * carry));
      next.x += carry * 0.69 * swing;
      next.y += 0.46 * carry * swing;
      next.z += carry * (0.57 + 0.43 * swing);
    }
    // The wrist must follow the same rigid transform as the ceramic.
    // Under load the elbow moves later, and stays closer to the body.
    c[11].copy(wrist);
    c[7].set(
      6.98 + 0.24 * swing,
      2.716 - 0.708 * travel,
      3.77 - 2.673 * travel,
    );
    c[6].lerp(c[7], 0.76);
    c[5].lerp(c[7], 0.43);
    c[8].lerpVectors(c[7], c[11], 0.216);
    const mid = this.average.lerpVectors(c[7], c[11], 0.517);
    c[9].copy(mid);
    this.dir.subVectors(c[11], c[7]).normalize();
    c[10].copy(c[11]).addScaledVector(this.dir, -0.754);
    c[9].lerp(this.average.copy(c[11]).addScaledVector(this.dir, -1.45), 0.68);
    for (let j = 0; j < 5; j++)
      for (let i = 3; i < 11; i++) {
        c[i].lerp(
          this.average.addVectors(c[i - 1], c[i + 1]).multiplyScalar(0.5),
          0.512,
        );
      }
    for (let i = 0; i < rings; i++)
      this.curve.getPoint(i / (rings - 1), this.spine[i]);
    // Relax rings with a small radius of curvature. Parallel transport
    // alone cannot keep the inner fold from doubling over at a sharp bend.
    for (let j = 0; j < 3; j++)
      for (let i = 1; i < rings - 1; i++) {
        const s = this.spine;
        s[i].lerp(
          this.average.addVectors(s[i - 1], s[i + 1]).multiplyScalar(0.5),
          0.36,
        );
      }
    const { dir, x, transverse } = this;
    x.set(1, 0, 0);
    for (let i = 0; i < rings; i++) {
      const center = this.spine[i];
      dir
        .subVectors(
          this.spine[Math.min(i + 1, rings - 1)],
          this.spine[Math.max(i - 1, 0)],
        )
        .normalize();
      transverse.crossVectors(dir, x).normalize();
      x.crossVectors(transverse, dir).normalize();
      const width =
        (widths[Math.floor(i * 0.5)] + widths[Math.ceil(i * 0.5)]) * 0.5;
      this.sections[3 * i].set(center.x, center.y, center.z, width);
      this.sections[3 * i + 1].set(x.x, x.y, x.z, 0);
      this.sections[3 * i + 2].set(transverse.x, transverse.y, transverse.z, 0);
    }
  }
}
