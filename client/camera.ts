import { type PerspectiveCamera, Vector3, type Vector4 } from "three";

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

// Measure subject motion in one camera. Storing projected coordinates would
// misinterpret every zoom, resize or camera cut as a one-frame hand swipe.
export class HandShutter {
  private readonly previous = new Vector3();
  private readonly head = new Vector3();
  private readonly motion = new Vector3();
  private owner: number | undefined;

  track(
    camera: PerspectiveCamera,
    side: number,
    point: Vector3 | undefined,
    dt: number,
    swipe: Vector4,
  ) {
    const continuous = this.owner === side && dt > 0 && dt < 110;
    this.owner = point ? side : undefined;
    if (!point) return false;
    if (!continuous) {
      this.previous.copy(point);
      return false;
    }
    const p = this.head.copy(point).applyMatrix4(camera.matrixWorldInverse);
    const depth = -p.z;
    const previous = this.previous.applyMatrix4(camera.matrixWorldInverse);
    if (depth <= camera.near || -previous.z <= camera.near) {
      this.previous.copy(point);
      return false;
    }
    p.applyMatrix4(camera.projectionMatrix);
    const d = this.motion
      .copy(p)
      .sub(previous.applyMatrix4(camera.projectionMatrix));
    this.previous.copy(point);
    const active = side >= 0;
    d.z = 0;
    d.multiplyScalar((active ? 6.75 : 8.25) / dt);
    if (active) {
      // A fixed fraction of the screen can smear a distant tile all
      // the way across its face. Measure the shutter in the plane of
      // the grip, where one tile is 0.84 units wide. The lens consumes
      // UV displacements (half of NDC) and can have an off-axis crop.
      const projection = camera.projectionMatrix.elements;
      const extent =
        2 * depth * Math.hypot(d.x / projection[0], d.y / projection[5]);
      const tileWidth = 0.84;
      const limit = 0.42 * tileWidth;
      if (extent > limit) d.multiplyScalar(limit / extent);
    }
    d.clampLength(0, active ? 0.026 : 0.036);
    if (d.lengthSq() <= (active ? 3e-6 : 1.06e-5)) return false;
    swipe.set(d.x, d.y, (1 + p.x) * 0.5, (1 + p.y) * 0.5);
    return true;
  }
}
