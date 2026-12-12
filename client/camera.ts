import type { PerspectiveCamera } from "three";

// Frame the playable envelope, including standing tiles and the front bevel.
// Solve the perspective limits instead of assuming a desktop aspect ratio.
export function frameTable(
  camera: PerspectiveCamera,
  w: number,
  h: number,
  pitch: number,
  zoom: number,
) {
  if (!w || !h) return;
  const a = (pitch * Math.PI) / 180,
    s = Math.sin(a),
    c = Math.cos(a);
  // On wide, shallow displays move closer to the hand before fitting both edges.
  const distance = 22 - Math.min(7, Math.max(0, w / h - 2.15) * 7);
  let halfWidth = 0,
    top = -Infinity,
    bottom = Infinity;
  for (const z of [-8.45, 8.78])
    for (const y of [0, 1.24]) {
      const depth = distance - z * c - y * s;
      halfWidth = Math.max(halfWidth, 8.35 / depth);
      const projected = (y * c - z * s) / depth;
      top = Math.max(top, projected);
      bottom = Math.min(bottom, projected);
    }
  const fit =
    (Math.min((w * 0.493) / halfWidth, (h * 0.955) / (top - bottom)) * zoom) /
    100;
  // Bias free space toward the far bank, leaving a small rim near the hand.
  const slack = h - (top - bottom) * fit;
  const center = top * fit + slack * 0.72;
  camera.position.set(0, s * distance, c * distance);
  camera.lookAt(0, 0, 0);
  camera.fov = (Math.atan(h / (2 * fit)) * 360) / Math.PI;
  camera.setViewOffset(w, h, 0, h / 2 - center, w, h);
  camera.updateMatrixWorld();
}
