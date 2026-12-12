import * as T from "three";
const vector = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const SIDES = 32,
  RINGS = 52;

export class Sleeve {
  readonly geometry = new T.BufferGeometry();
  private p = new T.Float32BufferAttribute(
    new Float32Array(RINGS * (SIDES + 1) * 3),
    3,
  ).setUsage(T.DynamicDrawUsage);
  private uv = new T.Float32BufferAttribute(
    new Float32Array(RINGS * (SIDES + 1) * 2),
    2,
  ).setUsage(T.DynamicDrawUsage);
  constructor() {
    const idx = [];
    for (let i = 1; i < RINGS; i++)
      for (let j = 0; j < SIDES; j++) {
        const a = (i - 1) * (SIDES + 1) + j,
          b = a + SIDES + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    this.geometry.setAttribute("position", this.p);
    this.geometry.setAttribute("uv", this.uv);
    this.geometry.setIndex(idx);
  }
  fit(
    wrist: T.Vector3,
    through: T.Vector3,
    shoulder: T.Vector3,
    out: T.Vector3,
    unfold: number,
    seat = 2,
    frames?: T.Vector4[],
  ) {
    // Two-link elbow solve with a lateral pole vector. Bending the sleeve
    // around that joint keeps its length stable when the wrist pulls back.
    const axis = shoulder.clone().sub(wrist);
    const distance = Math.max(0.01, axis.length());
    axis.normalize();
    const pole = out.clone().addScaledVector(axis, -out.dot(axis)).normalize();
    const inFrame = seat !== 0;
    const span = inFrame ? (seat === 3 ? 5.975 : 6.39) : 7.05;
    const flex = Math.sqrt(Math.max(0.04, span ** 2 - (distance * 0.5) ** 2));
    const elbow = wrist
      .clone()
      .lerp(shoulder, 0.46)
      .addScaledVector(pole, flex * unfold);
    if (inFrame) {
      // With the arm folded, its two endpoints nearly coincide. The
      // pole projected onto that axis is ill-conditioned: use the
      // elbow's seated position until the wrist actually leaves the lap.
      const away = vector(0, 0, 1).applyAxisAngle(
        vector(0, 1, 0),
        -seat * Math.PI * 0.5,
      );
      const lateral = out
        .clone()
        .addScaledVector(away, -out.dot(away))
        .setY(0)
        .normalize();
      const behind = wrist.dot(away);
      const reach = 1 - T.MathUtils.smoothstep(behind, 6.73, 11.37);
      const tucked = shoulder
        .clone()
        .addScaledVector(lateral, 1.25 + 0.094 * unfold)
        .addScaledVector(away, 0.41 + 0.085 * (behind - 12));
      tucked.y = shoulder.y - 5.86 + 0.13 * wrist.y;
      elbow.lerp(tucked, 1 - reach);
      // Raise the elbow to clear the wood when extending forward.
      // In every pose keep it below its own shoulder.
      // The forearm passes over a 1.14-high rack before the wrist
      // reaches the discard area. Flare the elbow laterally as the
      // hand lowers, so the wrist need not kink around that rack.
      const clearance = 1 - T.MathUtils.smoothstep(behind, 7.71, 11.87);
      const over = clearance * T.MathUtils.smoothstep(wrist.y, -0.13, 1.7);
      elbow.addScaledVector(lateral, (seat === 2 ? 0.92 : 1.055) * over);
      const edge = elbow.dot(away);
      const above = 1 - T.MathUtils.smoothstep(edge, 10.92, 13.22);
      const height = T.MathUtils.smoothstep(wrist.y, 0.37, 1.98);
      const minimum = Math.max(
        -3.92 + 6.17 * above * height,
        -0.98 + 2.86 * over,
      );
      const d = elbow.y - minimum;
      elbow.y = Math.min(
        shoulder.y - 1.28,
        minimum + 0.5 * (d + Math.sqrt(d * d + 0.14)),
      );
    } else if (wrist.y > 1.6) elbow.y = Math.max(elbow.y, 2.35);
    const forearm = elbow.distanceTo(wrist);
    const d = forearm + elbow.distanceTo(shoulder);
    const transition = axis
      .clone()
      .multiplyScalar(inFrame ? Math.min(2.19, 0.39 * forearm) : 1.38);
    const sleeveDir = inFrame
      ? through
          .clone()
          .lerp(elbow.clone().sub(wrist).normalize(), 0.32)
          .normalize()
      : through;
    const lower = new T.CubicBezierCurve3(
      wrist,
      wrist
        .clone()
        .addScaledVector(
          sleeveDir,
          inFrame ? Math.min(1.84, forearm * 0.352) : 1.35,
        ),
      elbow.clone().sub(transition),
      elbow,
    );
    const upper = new T.CubicBezierCurve3(
      elbow,
      elbow.clone().add(transition),
      shoulder.clone().lerp(elbow, 0.41),
      shoulder,
    );
    const c = vector(),
      dir = vector(),
      a = vector(),
      b = vector(0, 1, 0);
    const knit = [
      [-0.06, 0.66],
      [0, 0.855],
      [0.052, 0.91],
      [0.51, 0.926],
      [0.58, 0.917],
      [0.63, 0.97],
      [0.76, 1.11],
    ];
    // A rounded shoulder continues through the armhole, so even at
    // the lowest camera angle there is never an open end on the sleeve.
    const last = RINGS - 1 - (inFrame ? 6 : 0);
    const outward = vector(),
      across = vector(1, 0, 0).applyAxisAngle(
        vector(0, 1, 0),
        (2 - seat) * Math.PI * 0.5,
      );
    for (let i = 0; i < RINGS; i++) {
      const cap = (Math.max(0, i - last) * Math.PI) / 12;
      const distance =
        knit[i]?.[0] ??
        0.76 + ((Math.min(i, last) - 6) / (last - 6)) * (d - 0.76);
      const t = distance / d;
      const path = distance < forearm ? lower : upper;
      const u =
        distance < forearm
          ? distance / forearm
          : (distance - forearm) / (d - forearm);
      path.getPoint(u, c);
      path.getTangent(Math.max(0, u), dir);
      if (cap > 0) c.addScaledVector(dir, 1.19 * Math.sin(cap));
      if (Math.abs(dir.dot(b)) > 0.997) b.set(1, 0, 0);
      a.crossVectors(b, dir).normalize();
      b.crossVectors(dir, a).normalize();
      const broad = knit[i]?.[1] ?? 1.06 + 0.54 * t + 0.06 * Math.sin(t * 5);
      if (frames && inFrame && i <= last && i % 3 === 0) {
        const id = last - i;
        frames[id].set(c.x, c.y, c.z, broad);
        frames[id + 1].set(-dir.x, -dir.y, -dir.z, 0);
      }
      for (let j = 0; j <= SIDES; j++) {
        const u = j / SIDES,
          phi = u * 2 * Math.PI;
        const fold =
          distance * 4.35 +
          2.26 * Math.sin(phi + distance * 0.87) +
          1.58 * Math.sin(phi * 2.0 + 4.4) +
          0.29 * flex;
        const ripple =
          0.091 * Math.cos(fold) +
          0.065 * Math.sin(fold * 1.74) +
          0.045 * Math.sin(distance * 8.6 + phi * 5);
        const slack =
          0.13 * Math.sin(distance * 1.94 + phi * 2) +
          0.078 * Math.cos(phi * 3 + distance * 0.167);
        const r =
          (broad +
            (i >= 6 ? ripple + slack : 0) +
            0.033 * Math.cos(phi * 4 + distance * 0.7)) *
          Math.cos(cap);
        const cos = r * Math.cos(phi),
          sin = r * 0.94 * Math.sin(phi);
        const jn = i * (SIDES + 1) + j;
        this.p.setXYZ(
          jn,
          c.x + a.x * cos + b.x * sin,
          c.y + a.y * cos + b.y * sin,
          c.z + a.z * cos + b.z * sin,
        );
        this.uv.setXY(jn, u, distance + cap);
      }
    }
    if (frames && inFrame) {
      // Transport the shoulder seam along the curve. A separate world
      // 'up' at each ring would flip the seam at a vertical elbow.
      for (let id = 0; id < 48; id += 3) {
        const tangent = frames[id + 1];
        dir.set(tangent.x, tangent.y, tangent.z);
        if (!id && Math.abs(dir.dot(across)) > 0.914) across.set(0, 1, 0);
        outward.crossVectors(dir, across).normalize();
        across.crossVectors(outward, dir).normalize();
        frames[id + 1].set(across.x, across.y, across.z, 0);
        frames[id + 2].set(outward.x, outward.y, outward.z, 0);
      }
    }
    this.p.needsUpdate = this.uv.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}
