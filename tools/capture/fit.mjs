// Offline fitting check. Replay the same vertex shader as the table into
// a transform-feedback buffer. No readback or extra pass ships to players.
export function measureSupport(scene, contact = false) {
  const { rig, uniforms } = scene.optics.guests;
  const mesh = scene.scene.children.find(
    (obj) => obj.material?.uniforms === uniforms,
  );
  const g = mesh.geometry,
    A = g.attributes;
  const gl = document.createElement("canvas").getContext("webgl2");
  const shader = (type, src) => {
    const obj = gl.createShader(type);
    gl.shaderSource(obj, "#version 300 es\nprecision highp float;\n" + src);
    gl.compileShader(obj);
    if (!gl.getShaderParameter(obj, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(obj));
    return obj;
  };
  const vs = shader(
    gl.VERTEX_SHADER,
    `
    #define attribute in
    #define varying out
    in vec3 position,normal;
    in vec2 uv;
    const mat4 viewMatrix=mat4(1.),projectionMatrix=mat4(1.);
    ${mesh.material.vertexShader}`,
  );
  const fs = shader(
    gl.FRAGMENT_SHADER,
    "out vec4 col;void main(){col=vec4(1.);}",
  );
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.transformFeedbackVaryings(program, ["world"], gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  for (const [name, a] of Object.entries(A)) {
    const loc = gl.getAttribLocation(program, name);
    if (loc < 0) continue;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, a.array, gl.STATIC_DRAW);
    gl.vertexAttribPointer(
      loc,
      a.itemSize,
      a.array instanceof Int16Array ? gl.SHORT : gl.FLOAT,
      a.normalized,
      0,
      0,
    );
    gl.enableVertexAttribArray(loc);
  }
  gl.enable(gl.RASTERIZER_DISCARD);
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, gl.createTransformFeedback());
  const buf = gl.createBuffer();
  const verts = new Float32Array(3 * A.position.count);
  gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buf);
  gl.bufferData(
    gl.TRANSFORM_FEEDBACK_BUFFER,
    verts.byteLength,
    gl.DYNAMIC_READ,
  );
  const at = (k) => gl.getUniformLocation(program, k);
  gl.uniform3f(at("present"), 1, 1, 1);
  const lean = uniforms.lean.value;
  gl.uniform4fv(at("lean"), lean.toArray());
  const hand = [],
    cup = [],
    tea = [];
  for (let i = 0; i < A.position.count; i++) {
    if (A.joint.getX(i) !== -1) continue;
    if (A.joint.getY(i) === 10) cup.push([i, 0, A.position.getY(i)]);
    if (A.joint.getY(i) === 11) tea.push(i);
    if (A.joint.getY(i) !== 3 || A.joint.getZ(i) < 0) continue;
    const x = A.sheet.getX(i),
      y = A.sheet.getY(i);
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
    hand.push([i, digit, y]);
  }
  const cloth = [],
    jaw = [];
  const ix = g.index.array;
  for (let i = 0; i < ix.length; i += 3) {
    if (A.joint.getX(ix[i]) !== -1) continue;
    const part = A.joint.getY(ix[i]);
    if (part === 0 || part === 5) cloth.push([ix[i], ix[i + 1], ix[i + 2]]);
    if (part === 1 || part === 6) jaw.push([ix[i], ix[i + 1], ix[i + 2]]);
  }
  // Sample the actual sleeve rather than assuming a fixed cuff
  // radius. The inside edge follows the wrist during both the
  // release and the later return to the cup.
  const cuff = new Map();
  for (let i = 0; i < A.position.count; i++) {
    if (
      A.joint.getX(i) !== -1 ||
      A.joint.getY(i) !== 2 ||
      A.joint.getZ(i) !== 1
    )
      continue;
    const u = A.joint.getW(i);
    if (u < 0.845) continue;
    if (!cuff.has(u)) cuff.set(u, []);
    cuff.get(u).push(i);
  }
  const sections = Array.from(cuff.values()).reverse();
  const wrist = hand.filter(([, , v]) => v < -0.55);
  const history = [];
  const fmt = (n) => +n.toFixed(3);
  const size = 436,
    pixels = 26;
  const depth = new Float32Array(size ** 2);
  const vx = (i) => -verts[3 * i + 2],
    vy = (i) => verts[3 * i + 1],
    vz = (i) => verts[3 * i] + 14.93;
  for (let i = 0; i <= (contact ? 238 : 840); i++) {
    const t = contact
      ? i < 125
        ? i / 30
        : 33 + (i - 125) / 26
      : i < 240
        ? i / 12
        : 20 + (i - 240) / 6;
    rig.update(t, lean);
    gl.uniform1f(at("tick"), t);
    gl.uniform3fv(
      at("locks"),
      rig.hair.tips.flatMap((v) => v.toArray()),
    );
    for (const key of [
      "expression",
      "attention",
      "nape",
      "sight",
      "ribs",
      "spine",
      "relaxed",
      "section",
      "support",
      "fabric",
      "cup",
      "ceramic",
      "handTurn",
      "relaxHand",
      "restCup",
      "grip",
      "surface",
    ]) {
      const val = uniforms[key].value;
      gl.uniform4fv(
        at(key),
        Array.isArray(val) ? val.flatMap((v) => v.toArray()) : val.toArray(),
      );
    }
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buf);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, A.position.count);
    gl.endTransformFeedback();
    gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, verts);
    if (gl.getError()) throw Error("Failed to read the pose");
    // Resolve the wrist along the centreline. Estimate the outer
    // surface in the direction of the skin from the matching ring.
    const centers = sections.map((loop) =>
      [vx, vy, vz].map((f) => loop.reduce((n, k) => n + f(k), 0) / loop.length),
    );
    let allowance = Infinity,
      inside = 0;
    for (const [p] of wrist) {
      const u = vx(p),
        v = vy(p),
        w = vz(p);
      for (let j = 1; j < sections.length; j++) {
        const [x, y, z] = centers[j - 1],
          b = centers[j];
        const a = b[0] - x,
          c = b[1] - y,
          d = b[2] - z;
        const t =
          ((u - x) * a + (v - y) * c + (w - z) * d) / (a * a + c * c + d * d);
        if (t < 0 || t > 1) continue;
        const px = x + t * a,
          py = y + t * c,
          pz = z + t * d;
        const i = u - px,
          k = v - py,
          l = w - pz,
          span = Math.hypot(i, k, l);
        let support = -Infinity;
        for (const q of sections[j]) {
          support = Math.max(
            support,
            (vx(q) - b[0]) * i + (vy(q) - b[1]) * k + (vz(q) - b[2]) * l,
          );
        }
        if (span > 0.001)
          allowance = Math.min(allowance, support / span - span);
        inside++;
        break;
      }
    }
    const x = (i) => (vx(i) + 8) * pixels;
    const y = (i) => (vy(i) + 5) * pixels;
    function clearance(triangles, points = hand) {
      depth.fill(-20);
      for (const [a, b, c] of triangles) {
        const px = x(a),
          py = y(a),
          ax = x(b) - px,
          ay = y(b) - py,
          bx = x(c) - px,
          by = y(c) - py;
        const det = ax * by - bx * ay;
        if (Math.abs(det) < 0.0001) continue;
        const left = Math.max(0, Math.ceil(Math.min(px, x(b), x(c))));
        const right = Math.min(size - 1, Math.floor(Math.max(px, x(b), x(c))));
        const low = Math.max(0, Math.ceil(Math.min(py, y(b), y(c))));
        const high = Math.min(size - 1, Math.floor(Math.max(py, y(b), y(c))));
        for (let j = low; j <= high; j++)
          for (let i = left; i <= right; i++) {
            const u = ((i - px) * by - (j - py) * bx) / det,
              v = (ax * (j - py) - ay * (i - px)) / det;
            if (u < 0 || v < 0 || u + v > 1) continue;
            const pos = i + j * size;
            depth[pos] = Math.max(
              depth[pos],
              (1 - u - v) * vz(a) + u * vz(b) + v * vz(c),
            );
          }
      }
      const near = [4, 4, 4, 4, 4];
      let hits = 0,
        closest = 4,
        position = [];
      for (const [i, d, y0] of points) {
        const p = Math.round(x(i)),
          q = Math.round(y(i));
        if (p < 0 || p >= size || q < 0 || q >= size) continue;
        const gap = vz(i) - depth[p + q * size];
        near[d] = Math.min(gap, near[d]);
        if (gap < -0.032) hits++;
        if (gap < closest) {
          closest = gap;
          position = [vx(i), vy(i), vz(i), d, y0].map(fmt);
        }
      }
      return { min: fmt(closest), byDigit: near.map(fmt), hits, position };
    }
    const points = Array.from({ length: 6 }, () => [
      Infinity,
      -Infinity,
      Infinity,
      -Infinity,
      Infinity,
      -Infinity,
      0,
      0,
      0,
      0,
    ]);
    for (const [i, d, y0] of hand) {
      const a = points[y0 < -0.38 ? 5 : d];
      if (y0 >= -0.38 && y0 < [0.802, 0.863, 0.756, 0.527, 0.377][d]) continue;
      const coords = [vx(i), vy(i), vz(i)];
      a[9]++;
      for (let k = 0; k < 3; k++) {
        a[k * 2] = Math.min(a[k * 2], coords[k]);
        a[k * 2 + 1] = Math.max(a[k * 2 + 1], coords[k]);
        a[6 + k] += coords[k];
      }
    }
    const tips = points.map((a) => a.slice(6, 9).map((x) => fmt(x / a[9])));
    const box = points.map((a) => a.slice(0, 6).map(fmt));
    const zDepth = cup.map(([i]) => vz(i));
    const low = Math.min(...cup.map(([i]) => vy(i)));
    const level = tea.map((i) => vy(i));
    // Signed point clearances in the seated frame. Sample the actual
    // shader output rather than the wrist or other proxy landmarks.
    const center = rig.tea.world;
    const seat = rig.spine[0];
    const axis = center
      .clone()
      .set(0, 1, 0)
      .applyQuaternion(rig.tea.ceramic)
      .applyAxisAngle(center.clone().set(1, 0, 0), seat.x)
      .applyAxisAngle(center.clone().set(0, 1, 0), seat.y)
      .applyAxisAngle(center.clone().set(0, 0, 1), seat.z);
    const distances = [4, 4, 4, 4, 4],
      closest = [];
    const tray = rig.tea.restCup;
    function track(index, gap, i, digit) {
      if (gap >= distances[index]) return;
      distances[index] = gap;
      closest[index] = [vx(i), vy(i), vz(i), digit];
    }
    for (const [i, d] of hand) {
      const x = vx(i),
        y = vy(i),
        z = vz(i);
      const dx = x + center.z,
        dy = y - center.y,
        dz = z - center.x - 14.93;
      const h = dx * axis.x + dy * axis.y + dz * axis.z;
      const r = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - h * h));
      const outer = Math.min(
        0.923 + (0.113 * h) / 3.19,
        0.704 + 0.69 * (h + 1.545),
      );
      track(0, Math.max(r - outer, h - 1.59, -1.545 - h), i, d);
      track(
        1,
        Math.max(
          Math.max(
            Math.abs(x - tray.x) - 1.41,
            Math.abs(z - tray.z - 0.2) - 1.5,
          ),
          y - tray.y - 0.13,
          tray.y - 0.204 - y,
        ),
        i,
        d,
      );
      track(2, Math.max(4.71 - z, y - 0.156, -0.72 - y), i, d);
      track(3, Math.max(5.65 - z, y - 1.26, -y), i, d);
    }
    for (const [i] of cup) {
      track(4, Math.max(4.71 - vz(i), vy(i) - 0.156, -0.72 - vy(i)), i, -1);
    }
    history.push({
      t: fmt(t),
      wrist: { allowance: fmt(allowance), samples: inside },
      gaps: distances.map(fmt),
      closest: closest.map((p) => p.map(fmt)),
      tips,
      box,
      cloth: clearance(cloth),
      jaw: clearance(jaw),
      cup: clearance(jaw, cup),
      lapel: clearance(cloth, cup),
      depth: fmt(Math.max(...zDepth)),
      base: fmt(low),
      water: fmt(Math.max(...level) - Math.min(...level)),
    });
  }
  rig.update(uniforms.tick.value, lean);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return history;
}
