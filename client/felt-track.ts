import type { Pose } from "../shared/protocol";
import { wrapAngle } from "./handling";

// Remote table positions arrive roughly every 90 ms. Carry velocity
// between consecutive samples with a bounded cubic. Stop exactly at the
// last confirmed pose if the player lets go or a packet is delayed.
export const slideMs = 150;
function limit(speed: number, distance: number) {
  if (speed * distance <= 0) return 0;
  // This bound keeps the entire cubic between the confirmed endpoints.
  return Math.abs(speed) < Math.abs(3 * distance) ? speed : 3 * distance;
}
export class FeltTrack implements Pose {
  x = 0;
  z = 0;
  angle = 0;
  private start = -Infinity;
  private from = { x: 0, z: 0, angle: 0 };
  private distance = { x: 0, z: 0, angle: 0 };
  private velocity = { x: 0, z: 0, angle: 0 };
  private progress(at: number) {
    return Math.max(0, Math.min(1, (at - this.start) / slideMs));
  }
  // Set the exact target separately on the final frame. In particular
  // the network's -pi..pi representation can differ by one full turn.
  sample(at: number) {
    const t = this.progress(at);
    if (t >= 1) return false;
    const u = t * t * (3 - 2 * t),
      h = t * (1 - t) * (1 - t);
    const a = this.from,
      d = this.distance,
      v = this.velocity;
    this.x = a.x + d.x * u + v.x * h;
    this.z = a.z + d.z * u + v.z * h;
    this.angle = a.angle + d.angle * u + v.angle * h;
    return true;
  }
  move(at: number, previous: Pose, x: number, z: number, angle: number) {
    const t = this.progress(at);
    const pose = this.sample(at) ? this : previous;
    this.start = at;
    const a = this.from,
      d = this.distance,
      v = this.velocity;
    const du = 6 * t * (1 - t),
      dh = (1 - t) * (1 - 3 * t);
    a.x = pose.x;
    a.z = pose.z;
    a.angle = pose.angle;
    const dx = x - a.x,
      dz = z - a.z,
      da = wrapAngle(angle - a.angle);
    v.x = limit(d.x * du + v.x * dh, dx);
    v.z = limit(d.z * du + v.z * dh, dz);
    v.angle = limit(d.angle * du + v.angle * dh, da);
    d.x = dx;
    d.z = dz;
    d.angle = da;
  }
}
