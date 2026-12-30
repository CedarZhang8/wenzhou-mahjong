import * as T from "three";
const vector = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const SIDES = 32,
  RINGS = 52;

// Ribbing stays around the wrist while the fabric behind it catches
// up. Drive the elastic response from the carpus, not the tile clock.
// Integrate the same bounded spring across refresh rates and reset it
// when the active hand changes or a suspended tab resumes.
export class CuffMotion {
  readonly state = new T.Vector4(0, 0, 0, 0);
  private hand = -1;
  private time = -1;
  private previous = vector();
  private delta = vector();
  private velocity = new T.Vector4(0, 0, 0, 0);
  private target = new T.Vector4(0, 0, 0, 0);
  step(
    time: number,
    seat: number,
    wrist: T.Vector3,
    direction: T.Vector3,
    roll: number,
  ) {
    const gap = time - this.time;
    const { state, velocity, target } = this;
    if (seat !== this.hand || gap < 0 || gap > 0.16) {
      state.set(0, 0, 0, 0);
      velocity.set(0, 0, 0, 0);
    } else if (gap > 0) {
      const speed = this.delta
        .subVectors(wrist, this.previous)
        .multiplyScalar(1 / gap);
      const rate = speed.dot(direction);
      const stretch = Math.tanh(rate / 18);
      const falling = Math.tanh(speed.y / 13);
      // Axial slip, pronation, compression and the trailing fold.
      // Loose knit follows the turn more slowly than the woven shirts.
      target.set(
        0.114 * stretch,
        -0.53 * roll,
        0.52 * stretch - 0.48 * falling,
        0.15 * falling,
      );
      const count = Math.ceil(180 * gap);
      const dt = gap / count;
      const omega = seat === 3 ? 16 : 21;
      const damp = Math.exp(-1.21 * omega * dt);
      for (let k = 0; k < count; k++) {
        velocity
          .addScaledVector(target, dt * omega * omega)
          .addScaledVector(state, -dt * omega * omega)
          .multiplyScalar(damp);
        state.addScaledVector(velocity, dt);
      }
      state.x = T.MathUtils.clamp(state.x, -0.128, 0.128);
      state.y = T.MathUtils.clamp(state.y, -0.46, 0.46);
      state.z = T.MathUtils.clamp(state.z, -1, 1);
      state.w = T.MathUtils.clamp(state.w, -0.176, 0.176);
    }
    this.previous.copy(wrist);
    this.hand = seat;
    this.time = time;
  }
}

export class Sleeve {
  readonly geometry = new T.BufferGeometry();
  readonly shadow = new T.BufferGeometry();
  private p = new T.Float32BufferAttribute(
    new Float32Array(RINGS * (SIDES + 1) * 3),
    3,
  ).setUsage(T.DynamicDrawUsage);
  private uv = new T.Float32BufferAttribute(
    new Float32Array(RINGS * (SIDES + 1) * 2),
    2,
  ).setUsage(T.DynamicDrawUsage);
  private normals?: T.Float32BufferAttribute;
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
    // Both light passes can sample every second ring and vertex from
    // the same position buffer. Preserve the end ring on either side.
    const coarse = [];
    for (let i = 0; i < RINGS - 1; i += 2) {
      const next = Math.min(i + 2, RINGS - 1);
      for (let j = 0; j < SIDES; j += 2) {
        const a = i * (SIDES + 1) + j,
          b = next * (SIDES + 1) + j;
        coarse.push(a, a + 2, b, b, a + 2, b + 2);
      }
    }
    this.shadow.setAttribute("position", this.p);
    this.shadow.setIndex(coarse);
  }
  fit(
    wrist: T.Vector3,
    through: T.Vector3,
    shoulder: T.Vector3,
    out: T.Vector3,
    unfold: number,
    seat = 2,
    frames?: T.Vector4[],
    shadowOnly = false,
    cloth?: T.Vector4,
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
      // As the wrist comes down beside the ribs, the elbow goes back.
      // Otherwise it can sit exactly at the wrist for a frame and
      // invert the last few sleeve sections on the way to the lap.
      const withdraw = T.MathUtils.smoothstep(behind, 9.8, 12.86);
      const room = shoulder.dot(away) + 1.31 - behind;
      const wanted = Math.min(2.55, room);
      const left = wanted - (elbow.dot(away) - behind);
      elbow.addScaledVector(
        away,
        0.5 * withdraw * (left + Math.sqrt(left * left + 0.08)),
      );
      elbow.addScaledVector(lateral, 0.496 * withdraw);
      // The upper arm swings behind the rib cage as the hand passes
      // the edge of the table. Keep enough length in the forearm for
      // a rounded bend from the elbow to the wrist.
      const clearRibs =
        T.MathUtils.smoothstep(behind, 10.93, 13.76) *
        T.MathUtils.smoothstep(wrist.y, -1.94, 1.35);
      const extra = Math.max(0, shoulder.dot(away) + 0.734 - elbow.dot(away));
      elbow.addScaledVector(away, Math.min(0.693, extra * 0.832) * clearRibs);
      elbow.addScaledVector(lateral, -0.327 * clearRibs);
      // Raise the elbow to clear the wood when extending forward.
      // In every pose keep it below its own shoulder.
      // The forearm passes over a 1.14-high rack before the wrist
      // reaches the discard area. Flare the elbow laterally as the
      // hand lowers, so the wrist need not kink around that rack.
      const clearance = 1 - T.MathUtils.smoothstep(behind, 7.71, 11.87);
      const over = clearance * T.MathUtils.smoothstep(wrist.y, -0.13, 1.7);
      elbow.addScaledVector(lateral, (seat === 2 ? 0.92 : 1.055) * over);
      // When the near end of a player's rack is directly below the
      // wrist the elbow has to move outside the ribs to let it pass.
      if (seat === 1) {
        const wide =
          T.MathUtils.smoothstep(wrist.dot(lateral), 3.24, 6.67) *
          T.MathUtils.smoothstep(wrist.y, -0.51, 2.013) *
          T.MathUtils.smoothstep(behind, 7.37, 10.09) *
          (1 - T.MathUtils.smoothstep(behind, 11.23, 12.62));
        elbow.addScaledVector(lateral, 1.916 * wide);
        elbow.addScaledVector(away, 1.206 * wide);
      }
      if (seat === 2 || seat === 3) {
        // A high hand at the outside end of a rack needs room behind
        // the elbow. Keep the upper arm out until the hand comes down.
        // Otherwise the elbow snaps to the ribs in the middle of a turn.
        const across = wrist.dot(lateral);
        const carry =
          T.MathUtils.smoothstep(across, 4.962, 6.617) *
          T.MathUtils.smoothstep(wrist.y, -0.26, 2.56) *
          T.MathUtils.smoothstep(behind, 3.68, 9.72) *
          (1 - T.MathUtils.smoothstep(behind, 10.38, 14.76));
        const raised = seat === 2;
        const back = T.MathUtils.smoothstep(behind, 4.52, 12.71);
        const fulcrum = shoulder
          .clone()
          .addScaledVector(lateral, raised ? 5.53 - 0.84 * back : 4.19)
          .addScaledVector(
            away,
            raised ? -3.18 + 5.71 * back : -1.43 + 4.21 * back,
          );
        fulcrum.y -= (raised ? 2.43 : 2.98) + 0.902 * back;
        elbow.lerp(fulcrum, carry);
      }
      const edge = elbow.dot(away);
      const above = 1 - T.MathUtils.smoothstep(edge, 10.92, 13.22);
      const height = T.MathUtils.smoothstep(wrist.y, 0.37, 1.98);
      const minimum = Math.max(
        -3.92 + 6.17 * above * height,
        -0.98 + 2.86 * over,
      );
      // Share a tight bend with the elbow. A pole-only solve can fold
      // the forearm back across the wrist as the tile turns inward.
      // Rotate the forearm towards the carpus without letting it shrink.
      const fore = elbow.clone().sub(wrist);
      const length = fore.length();
      const strain = 1 - fore.normalize().dot(through);
      const longReach =
        seat === 2 ? 1 - T.MathUtils.smoothstep(behind, 0, 4.4) : 0;
      const give =
        (seat === 3 ? 0.423 : 0.337 + 0.047 * longReach) *
        (1 - T.MathUtils.smoothstep(behind, 9.52, 11.14)) *
        T.MathUtils.smoothstep(strain, 0.128, 1.331) *
        T.MathUtils.smoothstep(wrist.y, -0.41, 1.87) *
        T.MathUtils.smoothstep(length, 1.93, 4.57);
      fore.lerp(through, give).setLength(length);
      elbow.copy(wrist).add(fore);
      if (seat === 1) {
        // Tucking in for the end tile used to shorten the forearm
        // dramatically. Project the relaxed elbow towards the circle
        // where the upper arm and forearm of fixed length would meet.
        // Soften the constraint as the wrist comes to rest on the knee.
        const lower = 5.39,
          upper = 6.08;
        const along =
          (distance * distance + lower * lower - upper * upper) /
          (2 * distance);
        const height = Math.sqrt(Math.max(0.01, lower * lower - along * along));
        const radial = fore.addScaledVector(lateral, 0.47);
        radial.addScaledVector(axis, -radial.dot(axis));
        const weight =
          0.78 *
          unfold *
          T.MathUtils.smoothstep(distance, 1.17, 2.65) *
          (1 - T.MathUtils.smoothstep(behind, 11.72, 13.75)) *
          T.MathUtils.smoothstep(behind, 7.77, 10.27) *
          T.MathUtils.smoothstep(radial.length(), 0.24, 1.71) *
          (1 - T.MathUtils.smoothstep(distance, 10.57, 11.43));
        const projected = radial
          .setLength(height)
          .addScaledVector(axis, along)
          .add(wrist);
        // The seated chest moves forward during the reach. Keep
        // the elbow inside the chair, not fixed to the moving yoke.
        const room = 15.15 - projected.dot(away);
        projected.addScaledVector(
          away,
          0.5 * (room - Math.sqrt(room * room + 0.033)),
        );
        elbow.lerp(projected, weight);
        // When the palm passes outside the knee the elbow trails the
        // wrist, behind the shoulder. Keep the forearm from collapsing
        // onto the cuff as the normal seated pole folds inwards.
        const beside =
          T.MathUtils.smoothstep(behind, 10.66, 13.22) *
          T.MathUtils.smoothstep(wrist.dot(lateral), 3.44, 5.04) *
          T.MathUtils.smoothstep(wrist.y, -2.6, -0.53);
        if (beside > 0) {
          const trailing = shoulder
            .clone()
            .addScaledVector(away, Math.min(3.28, 16.04 - shoulder.dot(away)))
            .addScaledVector(lateral, 2.51);
          trailing.y -= 4.92 - 0.12 * wrist.y;
          elbow.lerp(trailing, beside);
        }
      }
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
    // The cloth covers the last portion of the hand model. Keep this
    // part straight along the carpus. Starting an elbow bend at the very
    // edge of the cuff lets the radius poke through the side on a lift.
    const covered = Math.min(inFrame ? 0.51 : 0.72, forearm * 0.46);
    const cuffEnd = wrist.clone().addScaledVector(through, covered);
    const sleeveDir = through;
    const lower = new T.CubicBezierCurve3(
      cuffEnd,
      cuffEnd
        .clone()
        .addScaledVector(
          sleeveDir,
          inFrame ? Math.min(1.15, (forearm - covered) * 0.288) : 1.35,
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
          ? (distance - covered) / (forearm - covered)
          : (distance - forearm) / (d - forearm);
      if (distance <= covered) {
        c.copy(wrist).addScaledVector(through, distance);
        dir.copy(through);
      } else {
        path.getPoint(u, c);
        path.getTangent(Math.max(0, u), dir);
      }
      if (cap > 0) c.addScaledVector(dir, 1.19 * Math.sin(cap));
      if (Math.abs(dir.dot(b)) > 0.997) b.set(1, 0, 0);
      a.crossVectors(b, dir).normalize();
      b.crossVectors(dir, a).normalize();
      const broad = knit[i]?.[1] ?? 1.06 + 0.54 * t + 0.06 * Math.sin(t * 5);
      if (frames && inFrame && i <= last && i % 3 === 0) {
        const id = last - i;
        // Only the visible garment has the knit and cuff lip. The
        // shadow proxy can keep its closed, slightly recessed end.
        const rim =
          (seat === 3 ? 0.949 : 0.888) +
          0.09 * T.MathUtils.smoothstep(distance, 0, 0.62);
        frames[id].set(c.x, c.y, c.z, Math.max(broad, rim));
        frames[id + 1].set(-dir.x, -dir.y, -dir.z, distance - forearm);
      }
      // Keep the transported sections above even when a dressed player
      // needs this mesh only in the height field.
      if (shadowOnly && i % 2 && i !== RINGS - 1) continue;
      // Keep the inner lip registered to the wrist. The outer knit
      // twists after the hand and bunches on the forearm as it stops.
      // Other players already get this response in their garment shader.
      const follow =
        seat === 0 && cloth
          ? T.MathUtils.smoothstep(distance, -0.06, 0.59) *
            (1 - T.MathUtils.smoothstep(distance, 1.04, 4.37))
          : 0;
      const twist = follow * (cloth?.y ?? 0);
      const bunch = follow * (cloth?.z ?? 0);
      const drift = follow * (cloth?.x ?? 0);
      const sag = follow * (cloth?.w ?? 0);
      for (let j = 0; j <= SIDES; j += shadowOnly ? 2 : 1) {
        const u = j / SIDES,
          phi = u * 2 * Math.PI + twist;
        const fold =
          distance * 4.35 +
          2.26 * Math.sin(phi + distance * 0.87) +
          1.58 * Math.sin(phi * 2.0 + 4.4) +
          0.29 * flex -
          1.7 * bunch;
        const ripple =
          0.091 * Math.cos(fold) +
          0.065 * Math.sin(fold * 1.74) +
          0.045 * Math.sin(distance * 8.6 + phi * 5);
        const slack =
          0.13 * Math.sin(distance * 1.94 + phi * 2) +
          0.078 * Math.cos(phi * 3 + distance * 0.167);
        // The free edge of the player's cuff sags below the wrist.
        // Twisting the wrist pulls its upper edge back along the arm.
        const cuff =
          seat === 0 ? 1 - T.MathUtils.smoothstep(distance, 0.49, 1.38) : 0;
        const cx = Math.cos(phi),
          sy = Math.sin(phi);
        const up = a.y * cx + b.y * sy;
        const drape =
          cuff *
          (0.071 * Math.sin(2 * phi + 0.69 - 0.74 * through.y) - 0.059 * up);
        const slip =
          cuff * (0.118 * up - 0.051 + 0.047 * Math.cos(3 * phi - through.y)) +
          drift * (0.74 - 0.33 * up);
        const radius =
          (broad +
            drape +
            0.081 * bunch * Math.sin(distance * 6.9 + 2 * phi) +
            (i >= 6 ? ripple + slack : 0) +
            0.033 * Math.cos(phi * 4 + distance * 0.7)) *
          Math.cos(cap);
        // Keep the hand scan under the cuff for an across-body sweep.
        // The first ring is the rolled-under lip inside the wrist.
        const r =
          seat === 0 && i > 0 && distance < 0.72
            ? Math.max(radius, 0.842 + 0.049 * Math.abs(cx))
            : radius;
        const cos = r * cx,
          sin = r * 0.94 * sy;
        const jn = i * (SIDES + 1) + j;
        this.p.setXYZ(
          jn,
          c.x + a.x * cos + b.x * sin + slip * dir.x,
          c.y +
            a.y * cos +
            b.y * sin +
            slip * dir.y -
            0.038 * cuff -
            0.62 * sag,
          c.z + a.z * cos + b.z * sin + slip * dir.z,
        );
        if (!shadowOnly) this.uv.setXY(jn, u, distance + cap);
      }
    }
    if (frames && inFrame) {
      // A straight arm stretches the elbow smooth. As it bends, store
      // the inner crook in each ring's transported basis. These spare
      // components let the shader bunch the inside and tension the back
      // of the sleeve without adding any per-vertex weights.
      const crook = wrist
        .clone()
        .sub(elbow)
        .normalize()
        .add(shoulder.clone().sub(elbow).normalize())
        .multiplyScalar(0.583);
      // Transport the shoulder seam along the curve. A separate world
      // 'up' at each ring would flip the seam at a vertical elbow.
      for (let id = 0; id < 48; id += 3) {
        const tangent = frames[id + 1];
        dir.set(tangent.x, tangent.y, tangent.z);
        if (!id && Math.abs(dir.dot(across)) > 0.914) across.set(0, 1, 0);
        outward.crossVectors(dir, across).normalize();
        across.crossVectors(outward, dir).normalize();
        const crease =
          (1 - T.MathUtils.smoothstep(Math.abs(tangent.w), 0.24, 2.79)) *
          T.MathUtils.smoothstep(id, 0, 6) *
          (1 - T.MathUtils.smoothstep(id, 33, 39));
        frames[id + 1].set(
          across.x,
          across.y,
          across.z,
          crease * crook.dot(across),
        );
        frames[id + 2].set(
          outward.x,
          outward.y,
          outward.z,
          crease * crook.dot(outward),
        );
      }
    }
    this.p.needsUpdate = true;
    if (!shadowOnly) {
      this.uv.needsUpdate = true;
      this.fitNormals();
    }
  }

  // The knit needs two UVs at the seam but only one lighting normal.
  // Take the circumferential and axial derivatives directly on the
  // rings, avoiding a triangle accumulation and a second normalisation
  // pass over the whole sleeve every time the wrist moves.
  private fitNormals() {
    if (!this.normals) {
      this.normals = new T.Float32BufferAttribute(
        new Float32Array(this.p.array.length),
        3,
      ).setUsage(T.DynamicDrawUsage);
      this.geometry.setAttribute("normal", this.normals);
    }
    const stride = 3 * (SIDES + 1),
      p = this.p.array,
      n = this.normals.array;
    for (let i = 0; i < RINGS; i++) {
      const row = i * stride;
      for (let j = 0; j < SIDES; j++) {
        const k = row + 3 * j;
        const left = j ? k - 3 : row + 3 * (SIDES - 1),
          right = k + 3;
        const up = i < RINGS - 1 ? k + stride : k,
          down = i ? k - stride : k;
        const a = p[right] - p[left],
          b = p[right + 1] - p[left + 1],
          c = p[right + 2] - p[left + 2];
        const x = p[up] - p[down],
          y = p[up + 1] - p[down + 1],
          z = p[up + 2] - p[down + 2];
        const nx = b * z - c * y,
          ny = c * x - a * z,
          nz = a * y - b * x;
        const length2 = nx * nx + ny * ny + nz * nz;
        if (length2 > 1e-16) {
          const scale = 1 / Math.sqrt(length2);
          n[k] = nx * scale;
          n[k + 1] = ny * scale;
          n[k + 2] = nz * scale;
        } else {
          // The closed shoulder cap converges to a single point.
          n[k] = i ? n[k - stride] : 0;
          n[k + 1] = i ? n[k + 1 - stride] : 1;
          n[k + 2] = i ? n[k + 2 - stride] : 0;
        }
      }
      const seam = row + SIDES * 3;
      n[seam] = n[row];
      n[seam + 1] = n[row + 1];
      n[seam + 2] = n[row + 2];
    }
    this.normals.needsUpdate = true;
  }
}
