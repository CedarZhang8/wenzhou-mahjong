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
const plates = [],
  chunks = [];
await simplify.ready;
for (const [i, id] of names.entries()) {
  const { positions: p, uv, indices, albedo } = await readMesh(id);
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
    uv,
    2,
    [0.16, 0.16],
    null,
    3700 * 3,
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
await sharp({
  create: { width: side, height: side * 3, channels: 3, background: "#2b2826" },
})
  .composite(plates)
  .webp({ quality: 86 })
  .toFile("client/art/heads.webp");
await writeFile(
  "client/art/heads.bin",
  Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.buffer))),
);
