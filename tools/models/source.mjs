import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
// Specific CC0 meshes used as inputs. Reject an upstream replacement before
// applying the anatomical landmarks and skinning calibrated for these meshes.
const digest = {
  "east-asian-man-head":
    "deb1173369cd5b089fa4403ae03342167f7b3c27352eed7f974bb93742766341",
  "southeast-asian-man-head":
    "99eaebe9f5c562ec2be0c8a818e8b482b5410fad5338778e50bceab5caf6268b",
  "east-asian-woman-head":
    "373de92bfaa82acf0bdb09fed8a9a92886f2f4e733c58d55532f628b40038d6e",
  "realistic-male-hand":
    "06bbdfe70c40e7b5885c7778204db0b72c46b3e6e06d98d77e51e019f9f72537",
};
export async function readMesh(slug) {
  const dir = process.env.MODEL_DIR;
  const file = dir
    ? await readFile(join(dir, slug + ".glb"))
    : Buffer.from(
        await (
          await fetch("https://mint.gg/free-3d-models/download/" + slug)
        ).arrayBuffer(),
      );
  if (createHash("sha256").update(file).digest("hex") !== digest[slug])
    throw Error("Unexpected mesh contents for " + slug);
  const len = file.readUInt32LE(12),
    doc = JSON.parse(file.subarray(20, 20 + len));
  const view = (i) => {
    const v = doc.bufferViews[i];
    return file.subarray(
      len + 28 + v.byteOffset,
      len + 28 + v.byteOffset + v.byteLength,
    );
  };
  const data = (i) => {
    const a = doc.accessors[i],
      v = view(a.bufferView);
    const Type = a.componentType === 5126 ? Float32Array : Uint32Array;
    return new Type(
      v.buffer,
      v.byteOffset + (a.byteOffset ?? 0),
      v.byteLength / 4,
    );
  };
  return {
    positions: data(0),
    normals: data(1),
    uv: data(2),
    indices: data(3),
    albedo: view(doc.images[0].bufferView),
  };
}
