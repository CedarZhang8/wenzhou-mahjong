export type TableViewpoint = { pitch: number; zoom: number; yaw: number };
export const views = [
  { name: "全桌", pitch: 25, zoom: 75, yaw: -7 },
  { name: "近桌", pitch: 33, zoom: 98, yaw: 0 },
  { name: "俯视", pitch: 68, zoom: 97, yaw: 0 },
];

export function viewPath(
  from: TableViewpoint,
  to: TableViewpoint,
  now: number,
  tracking: boolean,
) {
  const distance = Math.max(
    Math.abs(from.pitch - to.pitch) / 37,
    Math.abs(from.zoom - to.zoom) / 22,
    Math.abs(from.yaw - to.yaw) / 12,
  );
  const duration = tracking ? 86 : 96 + 322 * Math.min(1, distance);
  return { from, to, started: now, duration, tracking };
}

export function viewProgress(path: ReturnType<typeof viewPath>, now: number) {
  const t = Math.max(0, Math.min(1, (now - path.started) / path.duration));
  // Repeated slider input needs immediate velocity. A preset can ease
  // in as well as out. Both end exactly at the saved setting.
  return path.tracking ? 1 - (1 - t) ** 3 : t * t * (3 - 2 * t);
}
