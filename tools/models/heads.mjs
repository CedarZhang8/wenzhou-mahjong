import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { MeshoptSimplifier as simplify } from "meshoptimizer";
import { readMesh } from "./source.mjs";
const names = [
  "east-asian-man-head",
  "southeast-asian-man-head",
  "east-asian-woman-head",
];
const side = 640;
const meshOnly = process.env.MESH_ONLY === "1";
const plates = [],
  chunks = [];
function ramp(x, a, b) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Preserve the changing side profile as a head turns. A uniform error
// budget spends as much on the hidden pedestal as it does on a lip.
// Include the original surface normals near the lips, jaw and nose.
// Ramp the weight gradually so no ring of detail forms at the boundary.
function features(p, normals, uv) {
  const attrs = new Float32Array((p.length / 3) * 5);
  for (let i = 0; i < p.length / 3; i++) {
    const x = Math.abs(p[i * 3]),
      y = p[i * 3 + 1],
      z = p[i * 3 + 2];
    const lower = ramp(y, -0.685, -0.451) * (1 - ramp(y, 0.07, 0.39));
    const profile = ramp(z, 0.12, 0.49) * lower;
    const centre = 1 - ramp(x, 0.085, 0.285);
    const weight = profile * (0.41 + 0.59 * centre);
    for (let axis = 0; axis < 3; axis++)
      attrs[5 * i + axis] = normals[3 * i + axis] * weight;
    attrs[5 * i + 3] = uv[2 * i];
    attrs[5 * i + 4] = uv[2 * i + 1];
  }
  return attrs;
}
await simplify.ready;
for (const [i, id] of names.entries()) {
  const { positions: p, normals, uv, indices, albedo } = await readMesh(id);
  if (!meshOnly)
    plates.push({
      input: await sharp(albedo).resize(side, side).png().toBuffer(),
      left: 0,
      top: i * side,
    });
  // Trim the disconnected pedestal behind the neck.
  const base = [];
  for (let j = 0; j < indices.length; j += 3) {
    const tri = indices.subarray(j, j + 3);
    if (
      i === 1 &&
      tri.every((x) => p[x * 3 + 1] < -0.64 && p[x * 3 + 2] < -0.46)
    )
      continue;
    base.push(...tri);
  }
  const [ix] = simplify.simplifyWithAttributes(
    Uint32Array.from(base),
    p,
    3,
    features(p, normals, uv),
    5,
    [0.42, 0.42, 0.42, 0.16, 0.16],
    null,
    [4050, 3350, 4250][i] * 3,
    0.015,
    ["RegularizeLight"],
  );
  const [remap, n] = simplify.compactMesh(ix);
  const xyz = new Int16Array(n * 3),
    st = new Uint16Array(n * 2);
  for (let j = 0; j < remap.length; j++) {
    const k = remap[j];
    if (k >= n) continue;
    for (let a = 0; a < 3; a++)
      xyz[k * 3 + a] = Math.round(p[j * 3 + a] * 32767);
    st[k * 2] = Math.round(uv[j * 2] * 65535);
    st[k * 2 + 1] = Math.round((1 - (uv[j * 2 + 1] + i) / 3) * 65535);
  }
  console.log(id, n, "vertices", ix.length / 3, "triangles");
  chunks.push(new Uint16Array([n, ix.length]), xyz, st, Uint16Array.from(ix));
}
if (!meshOnly)
  await sharp({
    create: {
      width: side,
      height: side * 3,
      channels: 3,
      background: "#2b2826",
    },
  })
    .composite(plates)
    .webp({ quality: 86 })
    .toFile("client/art/heads.webp");
await writeFile(
  "client/art/heads.bin",
  Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.buffer))),
);
