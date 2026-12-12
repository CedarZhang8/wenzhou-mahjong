import type { PerspectiveCamera } from "three";

// The camera and the pointer ray must share the same off-axis projection.
// Reserve physical headroom for the HUD, while keeping 17 tiles reachable.
export function frameTable(
  camera: PerspectiveCamera,
  w: number,
  h: number,
  pitch: number,
  zoom: number,
  yaw = 0,
  headroom = 0,
) {
  if (!w || !h) return;
  const angle = (pitch * Math.PI) / 180,
    s = Math.sin(angle),
    c = Math.cos(angle);
  const usable = Math.max(1, h - headroom);
  // At the widest setting fit the seated faces as well as the rack.
  // Blend to the usual table framing as the user zooms or looks down.
  const smooth = (t: number) => {
    const k = Math.max(0, Math.min(1, t));
    return k * k * (3 - 2 * k);
  };
  const wide = smooth((92 - zoom) / 17) * smooth((35 - pitch) / 10);
  const distance =
    22 +
    4.7 * wide -
    Math.min(6, Math.max(0, w / usable - 2.12) * 6) * (1 - wide);
  const pan = ((yaw - 0.95) * Math.PI) / 180,
    cos = Math.cos(pan),
    sin = Math.sin(pan);
  let halfWidth = 0,
    top = -Infinity,
    bottom = Infinity;
  for (const x of [-8.5, 8.5])
    for (const z of [-8.91, 9.25])
      for (const y of [0, 1.2]) {
        const rx = x * cos - z * sin,
          rz = z * cos + x * sin;
        const d = distance - rz * c - y * s;
        halfWidth = Math.max(halfWidth, Math.abs(rx / d));
        const py = (y * c - rz * s) / d;
        top = Math.max(top, py);
        bottom = Math.min(bottom, py);
      }
  let f =
    (Math.min((w * 0.496) / halfWidth, (usable * 0.976) / (top - bottom)) *
      zoom) /
    100;
  let roof = top;
  if (wide > 0) {
    let lateral = halfWidth;
    for (const [x, y, z] of [
      [-13.57, 11.51, 1.58],
      [13.57, 11.72, 1.58],
      [0, 12.31, -13.82],
    ]) {
      const rx = x * cos - z * sin,
        rz = z * cos + x * sin;
      const d = distance - rz * c - y * s;
      roof = Math.max(roof, (y * c - rz * s) / d);
      lateral = Math.max(lateral, Math.abs(rx / d));
    }
    const fit = Math.min(
      f,
      (w * 0.482) / lateral,
      (usable * 0.934) / (roof - bottom),
    );
    f += (fit - f) * wide;
  }
  let center = top * f + (usable - (top - bottom) * f) * 0.75 + headroom;
  if (wide > 0) {
    const lift =
      Math.max(0, headroom + 0.023 * usable + roof * f - center) * wide;
    center = Math.min(center + lift, h + bottom * f - 0.016 * usable);
  }
  camera.position.set(distance * c * sin, s * distance, distance * c * cos);
  camera.lookAt(0, 0, 0);
  camera.rotateZ(0.004);
  camera.fov = (Math.atan(h / (2 * f)) * 360) / Math.PI;
  camera.setViewOffset(w, h, 0, h / 2 - center, w, h);
  camera.updateMatrixWorld();
}
