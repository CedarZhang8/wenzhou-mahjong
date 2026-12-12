import fs from "node:fs";
import * as T from "three";
import { readMesh } from "./source.mjs";

const {
  positions: F,
  normals: N,
  indices: IX,
} = await readMesh("realistic-male-hand");
const vertices = Array.from({ length: F.length / 3 }, (_, i) =>
  new T.Vector3().fromArray(F, i * 3),
);
function spans(y, eps = 0.022) {
  let points = vertices.filter((v) => Math.abs(v.y - y) < eps);
  points.sort((a, b) => a.x - b.x);
  let ranges = [];
  for (let v of points) {
    let r = ranges.at(-1);
    if (!r || v.x > r.hi + 0.02) {
      r = { lo: v.x, hi: v.x, near: v.z, far: v.z };
      ranges.push(r);
    }
    r.hi = v.x;
    r.near = Math.max(r.near, v.z);
    r.far = Math.min(r.far, v.z);
  }
  return ranges
    .map((r) =>
      [r.lo, r.hi, (r.near + r.far) / 2, (r.near - r.far) / 2]
        .map((f) => Math.round(f * 1000))
        .join("/"),
    )
    .join(" ");
}
if (process.argv.includes("--scan")) {
  for (let y = -0.75; y <= 0.999; y += 0.05)
    console.log(Math.round(y * 100), spans(y));
  process.exit();
}

const vec = (...a) => new T.Vector3(...a);
const blend = (a, b, t) => T.MathUtils.smoothstep(t, a, b);
const radians = (a) => (a * Math.PI) / 180;
const chunks = [];
const indices = [],
  map = new Map();
for (let j = 0; j < IX.length; j += 3) {
  const abc = [IX[j], IX[j + 2], IX[j + 1]];
  if (abc.every((i) => vertices[i].y > -0.663)) {
    for (const i of abc) {
      if (!map.has(i)) map.set(i, map.size);
      indices.push(map.get(i));
    }
  }
}
const size = map.size;
const uv = new Uint16Array(size * 2);
for (const [src, dst] of map) {
  // Projection weights in the open scan, constant as the hand curls.
  // Hiding the UV boundaries inside the thumb web prevents a bright line.
  uv[dst * 2] = Math.round(
    32767.5 * (1 + T.MathUtils.clamp(N[src * 3 + 2], -1, 1)),
  );
  uv[dst * 2 + 1] = Math.round(
    32767.5 * (1 + T.MathUtils.clamp(N[src * 3], -1, 1)),
  );
}
console.log({ size, tri: indices.length / 3 });
chunks.push(
  new Uint32Array([size, indices.length]),
  new Uint16Array(indices),
  uv,
);
// Fit the skin once, on the modelling machine. UV seams are duplicate
// vertices of one continuous surface. Weld them for the distance solve,
// then transfer the smoothed frame to both copies without changing the UVs.
const welded = new Map();
const links = [],
  seams = new Uint16Array(size),
  edges = new Set(),
  base = [],
  slots = [];
for (const [src, dst] of map) {
  const p = vertices[src];
  const key = p
    .toArray()
    .map((n) => Math.round(n * 1e5))
    .join(".");
  if (!welded.has(key)) {
    welded.set(key, base.length);
    base.push(p);
    slots.push(dst);
  }
  seams[dst] = welded.get(key);
}
for (let i = 0; i < indices.length; i++) {
  const a = seams[indices[i]],
    b = seams[indices[i % 3 === 2 ? i - 2 : i + 1]];
  const key = Math.min(a, b) * size + Math.max(a, b);
  if (a === b || edges.has(key)) continue;
  edges.add(key);
  links.push([a, b, base[a].distanceTo(base[b])]);
}
function relax(positions, normals, holding = false) {
  const target = slots.map((i) =>
    vec()
      .fromArray(positions, 3 * i)
      .multiplyScalar(1 / 32767),
  );
  const posed = target.map((p) => p.clone());
  const delta = vec();
  for (let iter = 0; iter < 176; iter++) {
    // The web of the thumb can extend. The shafts and tips barely stretch.
    for (const [i, j, rest] of links) {
      const d = delta.subVectors(posed[i], posed[j]).length();
      const span = Math.min(rest * 1.27, Math.max(d, rest * 0.8));
      if (d === span || d < 1e-8) continue;
      delta.multiplyScalar(((d - span) * 0.425) / d);
      posed[i].sub(delta);
      posed[j].add(delta);
    }
    // The cup has a narrow foot and a small outward flare. At rest,
    // preserve a layer of skin between its wall and the finger bones.
    if (holding)
      for (let i = 0; i < posed.length; i++) {
        const p = posed[i],
          dy = -p.z - 0.247,
          dz = p.y + 0.294;
        const d = Math.hypot(dy, dz) || 1;
        const r = (0.923 + (0.158 - p.x) * 0.113) / 3.19;
        if (d < r) {
          const h = (r - d) / d;
          p.z -= h * dy;
          p.y += h * dz;
        }
      }
    if (iter < 31)
      for (let i = 0; i < posed.length; i++) posed[i].lerp(target[i], 0.024);
  }
  // Relax the transitional fan between the saddle joint and the
  // fingertip. Tangential smoothing in a small patch avoids the
  // angular web without thinning the free ends of the fingers.
  const neighbourhood = posed.map(() => []);
  for (const [a, b] of links) {
    neighbourhood[a].push(b);
    neighbourhood[b].push(a);
  }
  const smooth = posed.map((p) => p.clone());
  const mean = vec();
  for (let iter = 0; iter < (holding ? 8 : 23); iter++) {
    for (let i = 0; i < posed.length; i++) {
      const p = base[i],
        neighbors = neighbourhood[i];
      if (!neighbors.length) continue;
      const web =
        blend(0.009, 0.187, p.x) *
        blend(-0.39, -0.17, p.y) *
        (1 - blend(0.147, 0.361, p.y));
      const flex = blend(-0.3, 0.087, p.y) * (1 - blend(0.55, 0.75, p.y));
      // Ease the saddle of the thumb into the metacarpal. On a tight
      // grip its dorsal edge is exposed as the palm rotates. The cup
      // already has a separate constrained solution.
      const saddle = holding
        ? 0
        : blend(-0.036, 0.211, p.x) *
          blend(-0.446, -0.168, p.y) *
          (1 - blend(0.104, 0.331, p.y));
      const amount =
        iter < 8
          ? (0.47 * web + 0.047 * flex) * (iter % 2 === 0 ? 1 : 0.57)
          : (iter % 2 === 0 ? 0.623 : -0.297) * saddle;
      mean.set(0, 0, 0);
      for (const j of neighbors) mean.add(posed[j]);
      mean.divideScalar(neighbors.length);
      smooth[i].copy(posed[i]).lerp(mean, amount);
    }
    for (let i = 0; i < posed.length; i++) posed[i].copy(smooth[i]);
  }
  if (!holding) {
    // The first metacarpal sits under a continuous pad of tissue.
    // Round its dorsal corner and retain fullness in the adjacent web.
    // Work on welded positions before computing the new normals so
    // both sides of a seam and every in-between shape still coincide.
    for (let i = 0; i < posed.length; i++) {
      const p = base[i];
      const mound = Math.exp(
        -(((p.y + 0.054) / 0.142) ** 2) - ((p.x - 0.327) / 0.145) ** 2,
      );
      const web = Math.exp(
        -(((p.y - 0.123) / 0.108) ** 2) - ((p.x - 0.199) / 0.105) ** 2,
      );
      const skin = blend(-0.14, 0.075, p.z) * blend(0.015, 0.165, p.x);
      posed[i].x += (0.046 * mound - 0.026 * web) * skin;
    }
  }
  const vectors = base.map(() => vec());
  const u = vec(),
    v = vec();
  for (let i = 0; i < indices.length; i += 3) {
    const a = seams[indices[i]],
      b = seams[indices[i + 1]],
      c = seams[indices[i + 2]];
    const normal = u
      .subVectors(posed[b], posed[a])
      .cross(v.subVectors(posed[c], posed[a]));
    vectors[a].add(normal);
    vectors[b].add(normal);
    vectors[c].add(normal);
  }
  for (const n of vectors) n.normalize();
  for (let iter = 0; iter < (holding ? 2 : 6); iter++) {
    for (let i = 0; i < vectors.length; i++) {
      const ns = neighbourhood[i];
      mean.set(0, 0, 0);
      for (const j of ns) mean.add(vectors[j]);
      const p = base[i];
      const amount =
        iter < 2
          ? 0.42
          : 0.52 * blend(0.012, 0.21, p.x) * (1 - blend(0.13, 0.334, p.y));
      smooth[i].copy(vectors[i]).lerp(mean.normalize(), amount).normalize();
    }
    for (let i = 0; i < vectors.length; i++) vectors[i].copy(smooth[i]);
  }
  for (let i = 0; i < size; i++) {
    const j = seams[i];
    const n = u.fromArray(normals, 3 * i).normalize();
    if (vectors[j].dot(n) > -0.3) n.lerp(vectors[j], 0.77).normalize();
    for (let k = 0; k < 3; k++) {
      positions[3 * i + k] = Math.round(32767 * posed[j].getComponent(k));
      normals[3 * i + k] = Math.round(127 * n.getComponent(k));
    }
  }
}
function pose(g, release = 0) {
  const positions = new Int16Array(3 * size),
    normals = new Int8Array(3 * size);
  const tips = Array.from({ length: 5 }, () => []);
  const thumbRest = [
    vec(0.123, -0.145, -0.064),
    vec(0.29, 0.092, -0.042),
    vec(0.352, 0.3, 0.008),
    vec(0.423, 0.461, 0.024),
  ];
  const thumbBent =
    release === 2
      ? [
          thumbRest[0],
          vec(0.188, -0.17, -0.324),
          vec(0.158, -0.089, -0.546),
          vec(0.092, 0.063, -0.602),
        ]
      : release >= 2
        ? [
            thumbRest[0],
            vec(0.294, -0.008, -0.236),
            vec(0.276, 0.169, -0.343),
            vec(0.157, 0.261, -0.389),
          ]
        : [
            thumbRest[0],
            vec(0.316, -0.062, -0.246),
            vec(0.27, 0.066, -0.417),
            vec(0.135, 0.193, -0.452),
          ];
  const thumbRelax = [
    thumbRest[0],
    vec(0.355, -0.026, -0.219),
    vec(0.421, 0.117, -0.353),
    vec(0.411, 0.281, -0.372),
  ];
  const thumbTarget = thumbRelax.map((p, j) => p.clone().lerp(thumbBent[j], g));
  // Rotations at the metacarpal, proximal and distal joints.
  const fingers =
    release === 2
      ? [
          [0.299, 0.548, 0.736, 0.093, 23, 43, 26],
          [0.305, 0.573, 0.775, 0.098, 26, 42, 29],
          [0.277, 0.538, 0.724, 0.095, 26, 38, 26],
          [0.208, 0.404, 0.528, 0.05, 9, 35, 26],
        ]
      : release < 0
        ? [
            [0.299, 0.548, 0.736, 0.093, 20, 38, 14],
            [0.305, 0.573, 0.775, 0.098, 32, 42, 18],
            [0.277, 0.538, 0.724, 0.095, 43, 51, 20],
            [0.208, 0.404, 0.528, 0.05, 49, 49, 23],
          ]
        : release > 0
          ? [
              [0.299, 0.548, 0.736, 0.093, 48, 65, 29],
              [0.305, 0.573, 0.775, 0.098, 57, 79, 34],
              [0.277, 0.538, 0.724, 0.095, 62, 81, 39],
              [0.208, 0.404, 0.528, 0.05, 69, 79, 36],
            ]
          : [
              [0.299, 0.548, 0.736, 0.093, 35, 44, 15], // index
              [0.305, 0.573, 0.775, 0.098, 39, 51, 14], // middle
              [0.277, 0.538, 0.724, 0.095, 48, 56, 19],
              [0.208, 0.404, 0.528, 0.05, 55, 56, 21],
            ];
  for (const [src, dst] of map) {
    const p = vertices[src],
      { x, y, z } = p;
    const q = p.clone(),
      n = vec().fromArray(N, 3 * src);
    const digit =
      x > 0.205 + y * 0.061
        ? 4
        : x > 0.0
          ? 0
          : x > -0.154
            ? 1
            : x > -0.301
              ? 2
              : 3;
    // The relaxed scan has thin tapered tips. Model the fleshy pads in
    // bind space before articulating the distal joints. Keep the cuticles
    // on the same skin UVs when the hand closes.
    const [last, xc, zc, slope] = [
      [0.731, 0.091, 0.089, 0.052],
      [0.776, -0.086, 0.094, -0.009],
      [0.725, -0.238, 0.089, -0.086],
      [0.521, -0.41, 0.048, -0.29],
      [0.292, 0.347, 0.009, 0.393],
    ][digit];
    const pad = blend(last - 0.058, last + 0.116, y);
    q.x += (x - xc - (y - last) * slope) * pad * 0.185;
    q.z += (z - zc) * pad * 0.286;
    q.y -= Math.max(0, y - last) * pad * 0.103;
    // Vary the influence continuously along the web. A hard thumb /
    // palm boundary pulls a tiny triangle across the whole metacarpal.
    const web = blend(0.02, 0.214, y);
    const weight =
      blend(0.048 + 0.126 * web, 0.276 - 0.017 * web, x) *
      blend(-0.34, 0.056, y) *
      (1 - blend(0.056, 0.197, z) * (1 - web));
    if (weight > 0) {
      for (let j = 2; j >= 0; j--) {
        const a = thumbRest[j];
        const orig = thumbRest[j + 1].clone().sub(a).normalize();
        const goal = thumbTarget[j + 1].clone().sub(thumbTarget[j]).normalize();
        const next = new T.Quaternion().setFromUnitVectors(orig, goal);
        const w = [
          weight,
          blend(-0.004, 0.183, y) * weight,
          blend(0.242, 0.363, y) * weight,
        ][j];
        if (!w) continue;
        if (j > 0) {
          const prev = new T.Quaternion().setFromUnitVectors(
            thumbRest[j]
              .clone()
              .sub(thumbRest[j - 1])
              .normalize(),
            thumbTarget[j]
              .clone()
              .sub(thumbTarget[j - 1])
              .normalize(),
          );
          next.premultiply(prev.invert());
        }
        const turn = new T.Quaternion().slerp(next, w);
        q.sub(a).applyQuaternion(turn).add(a);
        n.applyQuaternion(turn);
      }
    }
    if (digit !== 4 && y > 0.028) {
      let digitWeight = 1;
      const [m, k, d, z0, a, b, c] = fingers[digit];
      if (digit === 0) digitWeight = 1 - blend(0.161, 0.231, x);
      for (const [at, angle, radius] of [
        [d, c - 10 * (1 - g), 0.081],
        [k, b - 30 * (1 - g), 0.123],
        [m, a - 19 * (1 - g), 0.146],
      ]) {
        const rotation = -radians(angle * digitWeight);
        if (
          release !== 2 &&
          digit < 2 &&
          Math.abs(rotation) > 1e-5 &&
          Math.abs(y - at) < radius
        ) {
          // Join the two phalanges with a circular arc tangent to both
          // shafts. Applying a fraction of the hinge rotation about a
          // fixed pivot instead produces a hard corner on the knuckle.
          // The arc meets the unmodified bones at both ends, keeping
          // the lengths and fingertip targets outside this band intact.
          const arc = (rotation * (y - at + radius)) / (2 * radius);
          const r = radius / Math.tan(rotation * 0.5);
          q.y -= y;
          q.z -= z0;
          q.applyAxisAngle(vec(1, 0, 0), arc);
          q.y += at - radius + r * Math.sin(arc);
          q.z += z0 + r * (1 - Math.cos(arc));
          n.applyAxisAngle(vec(1, 0, 0), arc);
          continue;
        }
        const tilt = rotation * blend(at - radius, at + radius, y);
        q.y -= at;
        q.z -= z0;
        q.applyAxisAngle(vec(1, 0, 0), tilt);
        q.y += at;
        q.z += z0;
        n.applyAxisAngle(vec(1, 0, 0), tilt);
      }
      const span = blend(m - 0.125, m + 0.32, y);
      const spread = [0.018, -0.003, 0.012, 0.015][digit];
      q.x += spread * span * g;
      if (release < 0) q.x += [0.053, 0.014, -0.002, -0.041][digit] * span;
      if (release === 2) q.x += [0.005, 0.027, 0.021, 0.039][digit] * span;
      else if (release > 0) q.x += [0.005, 0.014, 0.043, 0.061][digit] * span;
    }
    if (y > [0.812, 0.865, 0.785, 0.555, 0.388][digit])
      tips[digit].push(q.clone());
    // Mirror the left hand and use the Y-up convention of the game.
    const v = vec(-q.x, q.z, -q.y),
      nv = vec(-n.x, n.z, -n.y);
    positions.set(
      v.toArray().map((f) => Math.round(f * 32767)),
      dst * 3,
    );
    normals.set(
      nv.toArray().map((f) => Math.round(f * 127)),
      dst * 3,
    );
  }
  console.log(
    "grip",
    g,
    tips.map((points) => {
      let b = new T.Box3().setFromPoints(points);
      return [b.min.toArray(), b.max.toArray()].map((a) =>
        a.map((f) => Math.round(f * 1000)).join(","),
      );
    }),
  );
  relax(positions, normals, release === 2);
  chunks.push(positions, normals);
  if (normals.byteLength % 2 !== 0) chunks.push(new Uint8Array(1));
  return positions;
}
const curled = pose(1);
const open = pose(0);
const skin = new Int16Array(size * 3);
for (const [src, dst] of map)
  skin.set(
    vertices[src].toArray().map((v) => Math.round(v * 32767)),
    dst * 3,
  );
chunks.push(skin);

// A second pair of skinning targets allows each resting digit to
// straighten or fold against the palm independently of a tile grip.
pose(0, -1);
pose(1, 1);
// A cylindrical grip for the porcelain cup.
pose(1, 2);
fs.writeFileSync(
  "client/art/grasp.bin",
  Buffer.concat(chunks.map((c) => Buffer.from(c.buffer))),
);
// The five hands away from the camera use a coarser version of the same
// scan, welded in bind space so that a curled finger can't weld to a palm.
const clusters = new Map(),
  remap = new Uint16Array(size),
  rest = [],
  tri = [];
for (const [src, dst] of map) {
  const p = vertices[src];
  const key = p
    .toArray()
    .map((n) => Math.round(n * 22))
    .join("/");
  if (!clusters.has(key)) {
    clusters.set(key, rest.length);
    rest.push({ axis: vec(), bind: vec(), normal: vec(), n: 0 });
  }
  const point = rest[(remap[dst] = clusters.get(key))];
  const tension = T.MathUtils.clamp(0.48 - 0.44 * p.x + 0.48 * p.z, 0.22, 0.83);
  point.axis.add(
    vec()
      .fromArray(open, 3 * dst)
      .lerp(vec().fromArray(curled, 3 * dst), tension),
  );
  point.bind.add(p);
  point.normal.add(vec().fromArray(N, 3 * src));
  point.n++;
}
for (let i = 0; i < indices.length; i += 3) {
  const a = remap[indices[i]],
    b = remap[indices[i + 1]],
    c = remap[indices[i + 2]];
  if (a !== b && a !== c && b !== c) tri.push(a, b, c);
}
const small = new Uint16Array([rest.length, tri.length]);
const wrist = new Int16Array(
  rest.flatMap(({ axis, n }) => axis.divideScalar(n).toArray().map(Math.round)),
);
console.log("Resting hand", rest.length, tri.length / 3);
// Keep the same two skin projections as the detailed hand. Never use
// deformed position for these coordinates or a nail will drift as it curls.
const chart = new Int16Array(
  rest.flatMap(({ bind, normal, n }) => {
    bind.divideScalar(n);
    normal.normalize();
    return [bind.x, bind.y, normal.z, normal.x].map((k) =>
      Math.round(32767 * k),
    );
  }),
);
fs.writeFileSync(
  "client/art/palm.bin",
  Buffer.concat(
    [small, wrist, new Uint16Array(tri), chart].map((t) =>
      Buffer.from(t.buffer),
    ),
  ),
);
