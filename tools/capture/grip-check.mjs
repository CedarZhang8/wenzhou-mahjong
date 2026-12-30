// Compare only the hand solver. Both implementations receive exactly
// the same input at every step. No browser, GPU, or room is used.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { Object3D, Vector3 } from "three";
import { Movements } from "../../client/movements.ts";
import { Fingers, positionHand } from "../../client/grasp.ts";
if (!process.argv[2])
  throw Error("Pass the reference implementation of client/grasp.ts");
const { Fingers: Original } = await import(
  pathToFileURL(resolve(process.argv[2]))
);
const data = readFileSync("client/art/grasp.bin"),
  buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
const ref = new Original(buf.slice(0)),
  newSkin = new Fingers(buf.slice(0));
const n = 137;
const hand = new Object3D();
const samples = [[], []];
let total = 0;
const hold = (
  pivot,
  side,
  yaw,
  curl,
  tilt,
  roll,
  mirror,
  _active,
  piece,
  force,
  t,
) => {
  positionHand(hand, pivot, side, yaw, tilt, roll, mirror);
  // Reverse execution order at each step to share cache warmup.
  const run = (obj, index) => {
    const start = performance.now();
    obj.curl(curl, hand, piece, force, t);
    samples[index].push(performance.now() - start);
  };
  if (total % 2) {
    run(newSkin, 1);
    run(ref, 0);
  } else {
    run(ref, 0);
    run(newSkin, 1);
  }
  for (const k of ["position", "normal", "contact"]) {
    const a = ref.geometry.attributes[k].array,
      b = newSkin.geometry.attributes[k].array;
    if (
      !Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(
        Buffer.from(b.buffer, b.byteOffset, b.byteLength),
      )
    )
      throw Error("difference " + k + " " + side + ":" + t);
  }
  total++;
};
for (const [side, draw, source, destination, from, to] of [
  [1, false, [-8.62, 0.57, 7.52], [-4.4, 0.24, 0.83], -Math.PI / 2, -1.26],
  [2, true, [7.18, 0.72, 4.71], [7.52, 0.57, -8.62], -Math.PI * 1.5, -Math.PI],
  [3, false, [8.62, 0.57, 7.52], [4.78, 0.24, 1.29], -Math.PI * 1.5, -1.29],
  [
    3,
    true,
    [7.18, 0.24, 4.71],
    [8.62, 0.57, 7.52],
    -Math.PI * 1.5,
    -Math.PI * 1.5,
  ],
  [
    1,
    true,
    [-7.18, 0.72, 4.71],
    [-8.62, 0.57, 7.52],
    -Math.PI * 0.5,
    -Math.PI * 0.5,
  ],
  [2, false, [7.52, 0.57, -8.62], [-0.32, 0.24, -1.76], -Math.PI, 0.73],
  [0, true, [-7.2, 0.72, 0.49], [7.52, 0.58, 8.62], -Math.PI * 0.5, 0],
  [0, true, [7.18, 0.24, 4.71], [7.52, 0.58, 8.62], -Math.PI * 1.5, 0],
]) {
  const action = new Movements({ hide() {}, hold });
  const duration = action.enqueue(
    {
      side,
      draw,
      target: "tile",
      from: new Vector3(...source),
      to: new Vector3(...destination),
      startYaw: from,
      endYaw: to,
      startTilt: draw ? Math.PI / 2 : 0,
      endTilt: draw ? (side === 0 ? -0.137 : 0) : -Math.PI / 2,
      neighbors: Array.from({ length: 7 }, (_, i) => ({
        x: destination[0] + ((i % 3) - 1) * 1.3,
        z: destination[2] + (i % 2 ? 1 : -1) * 1.42,
        angle: i * 1.91,
      })),
    },
    0,
  );
  for (let i = 0; i < n; i++) action.advance(duration * (i / n));
}
function measured(sample) {
  const a = sample.slice(40).sort((a, b) => a - b);
  const pct = (x) => +a[Math.floor(a.length * x)].toFixed(4);
  return {
    count: a.length,
    medianMs: pct(0.5),
    p90Ms: pct(0.9),
    p95Ms: pct(0.95),
    meanMs: +(a.reduce((sum, v) => sum + v, 0) / a.length).toFixed(4),
  };
}
if (total !== 8 * n) throw Error("Missing hand poses");
console.log(
  JSON.stringify(
    {
      equivalentPoses: total,
      vertices: newSkin.geometry.attributes.position.count,
      warmupPoses: 40,
      baseline: measured(samples[0]),
      candidate: measured(samples[1]),
    },
    null,
    2,
  ),
);
