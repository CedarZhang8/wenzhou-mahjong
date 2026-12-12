import { overlap } from "../shared/tile-overlap";
import type { Pose } from "../shared/protocol";
import { MathUtils } from "three";

const blend = (t: number, a: number, b: number) =>
  MathUtils.smoothstep(t, a, b);

// A remote discard can approach its *authoritative* pose along the felt if
// there is room. Never slide across a neighbour, change the actual endpoint
// or alter the zero-lag position of a tile released by a local pointer.
export function approachVector(
  from: { x: number; z: number },
  to: Pose,
  neighbors: readonly Pose[],
) {
  // Guide the last part of the slide inward from that player's
  // rail. A straight line from the very end of a long rack tends to
  // point straight through the fingers on an adjacent discard.
  const reach = Math.atan2(from.z - to.z, from.x - to.x);
  const inward =
    Math.abs(from.x) >= Math.abs(from.z)
      ? Math.atan2(0, from.x)
      : Math.atan2(from.z, 0);
  const angle =
    inward +
    0.232 * Math.atan2(Math.sin(reach - inward), Math.cos(reach - inward));
  const extentLimit = 0.784 + 0.174 * Math.cos(to.x + to.z);
  const dx = extentLimit * Math.cos(angle),
    dz = extentLimit * Math.sin(angle);
  const turn = 0.153 * Math.sin(2 * angle + to.angle + 0.72);
  const near = neighbors.filter(
    (p) => Math.abs(p.x - to.x) < 2.47 && Math.abs(p.z - to.z) < 2.47,
  );
  let extent = 0;
  for (let i = 1; i <= 40; i++) {
    const t = i / 40;
    const candidate = {
      x: to.x + t * dx,
      z: to.z + t * dz,
      angle: to.angle + t * turn,
    };
    if (
      Math.max(Math.abs(candidate.x), Math.abs(candidate.z)) > 5.87 ||
      near.some((p) => overlap(candidate, p, 0.844, 1.151))
    )
      break;
    extent = t;
  }
  return { x: dx * extent, z: dz * extent, angle: turn * extent };
}
export function progress(draw: boolean, t: number, viewer = false) {
  const contact = viewer ? 0.309 : draw ? 0.351 : 0.274;
  const release = viewer ? 0.747 : draw ? 0.704 : 0.64;
  const u = MathUtils.clamp((t - contact) / (release - contact), 0, 1);
  // Lift vertically until the cut edge clears the next tile, swing and lower.
  const along = blend(u, draw ? 0.137 : 0.195, draw ? 0.858 : 1);
  const lift = viewer
    ? blend(u, 0, 0.425) * (1 - blend(u, 0.716, 1))
    : Math.sin(Math.PI * u);
  // The player nudges the new piece home with two fingers. Keep
  // purchase until that motion finishes before withdrawing the wrist.
  const unclasp = viewer
    ? blend(t, release + 0.079, release + 0.146)
    : blend(
        t,
        release + (draw ? 0.024 : -0.018),
        release + (draw ? 0.112 : 0.067),
      );
  const pressure = blend(t, contact - 0.122, contact - 0.004) * (1 - unclasp);
  const landing = MathUtils.clamp(
    (t - release) / (viewer ? 0.096 : draw ? 0.117 : 0.14),
    0,
    1,
  );
  return { u, contact, release, along, lift, pressure, landing };
}
