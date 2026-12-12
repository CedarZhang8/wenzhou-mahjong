import {
  CatmullRomCurve3,
  MathUtils,
  Quaternion,
  Vector3,
  Vector4,
} from "three";

// Cross sections of a bent sleeve. Fix the wrist at the base of the palm
// before interpolating the elbow. Rotating vertices directly at the joint
// would squeeze the sleeve to zero volume as it bends back on itself.
const upper = 5.864;
const lower = 5.046;
const widths = [
  0.56, 1.1, 1.33, 1.34, 1.27, 1.21, 1.194, 1.191, 1.168, 1.077, 0.941, 0.874,
];
const rings = 23;
export class SupportArm {
  readonly sections = Array.from({ length: 3 * rings }, () => new Vector4());
  private curve = new CatmullRomCurve3(
    Array.from({ length: widths.length }, () => new Vector3()),
    false,
    "centripetal",
  );
  private spine = Array.from({ length: rings }, () => new Vector3());
  private dir = new Vector3();
  private average = new Vector3();
  private x = new Vector3();
  private transverse = new Vector3();
  readonly shoulder = new Vector3();
  readonly elbow = new Vector3();
  private relax = new Quaternion();
  // The wrist can travel away from the cup. Solve the two link lengths
  // first, then round the fabric around the bony elbow.
  pose(
    path: number,
    carry: number,
    wrist: Vector3,
    release: Vector4,
    turn: Quaternion,
  ) {
    const c = this.curve.points;
    const { shoulder, elbow, dir, average } = this;
    const lift = 1 - MathUtils.lerp(path, carry, 0.27);
    const reachOut =
      Math.sin(path * Math.PI) * 0.76 + 0.51 * path * (1 - release.y);
    shoulder.set(
      3.791 + 0.247 * reachOut,
      5.061 + 0.324 * lift - 0.296 * reachOut,
      0.173 + 0.428 * lift + 0.461 * reachOut - 0.273 * release.y,
    );
    dir.subVectors(wrist, shoulder);
    const distance = dir.length();
    dir.divideScalar(distance);
    const reach =
      (distance * distance + lower * lower - upper * upper) / (2 * distance);
    const radius = Math.sqrt(Math.max(0, lower * lower - reach * reach));
    // Among points on the elbow circle, prefer the one that keeps the
    // metacarpals and the forearm aligned. Gravity pulls the elbow down.
    average.set(1, -0.21, 0).applyQuaternion(turn);
    average.y -= 0.364 * lift + 0.084;
    average.x += 0.084 + 0.116 * release.y;
    average.addScaledVector(dir, -average.dot(dir)).normalize();
    elbow
      .copy(wrist)
      .addScaledVector(dir, -reach)
      .addScaledVector(average, radius);
    // Off the cup the heel of the hand can follow the forearm.
    // Ease the radial deviation out without undoing the wrist roll.
    if (release.y > 0) {
      const palm = this.x.set(-1, 0.21, 0).normalize().applyQuaternion(turn);
      const bone = this.transverse.subVectors(wrist, elbow).normalize();
      const bend = palm.angleTo(bone);
      const free = MathUtils.smoothstep(release.y, 0.06, 0.76);
      if (bend > 0.44) {
        const delta =
          Math.min(bend - 0.44, (bend - 0.44) * (bend - 0.44) * 1.54) *
          0.66 *
          free;
        this.average.crossVectors(palm, bone).normalize();
        turn.premultiply(this.relax.setFromAxisAngle(this.average, delta));
      }
    }
    c[0].set(2.75, 5.98, 0.08);
    c[1].copy(shoulder);
    c[6].copy(elbow);
    c[11].copy(wrist);
    for (let i = 1; i < 5; i++) {
      c[i + 1].lerpVectors(shoulder, elbow, i / 5);
      c[i + 6].lerpVectors(elbow, wrist, i / 5);
    }
    // Ease into the bend, retaining full thickness at the outside fold.
    for (let j = 0; j < 3; j++)
      for (let i = 4; i <= 8; i++)
        c[i].lerp(
          average.addVectors(c[i - 1], c[i + 1]).multiplyScalar(0.5),
          0.42,
        );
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
    const { x, transverse } = this;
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
