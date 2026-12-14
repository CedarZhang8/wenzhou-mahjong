// Typed views on the shared scanned hand. Index, texture and bind-pose
// data are immutable. The resting wrist and the one that carries a piece
// use the very same geometry, but each supplies its own pose.
export function handData(buf: ArrayBuffer) {
  const [count, length] = new Uint32Array(buf, 0, 2);
  let off = 8;
  const index = new Uint16Array(buf, off, length);
  off += 2 * length;
  const uv = new Uint16Array(buf, off, 2 * count);
  off += 4 * count;
  const points = () => {
    const p = new Int16Array(buf, off, 3 * count);
    off += p.byteLength;
    return p;
  };
  const pose = () => {
    const position = points();
    const normal = new Int8Array(buf, off, 3 * count);
    off += normal.byteLength + (count % 2);
    return { position, normal };
  };
  const grip = pose();
  const loose = pose();
  const rest = points();
  const spread = pose();
  const fist = pose();
  const cylindrical = pose();
  if (off !== buf.byteLength) throw new Error("Unexpected hand data");
  return { count, index, uv, rest, grip, loose, spread, fist, cylindrical };
}

// The shirt cuffs below the table use a cheaper mesh with the same
// registration. It is never used for a hand that can pick up a tile.
export function foldedData(buf: ArrayBuffer) {
  const [count, length] = new Uint16Array(buf, 0, 2);
  const wrist = new Int16Array(buf, 4, 3 * count);
  const index = new Uint16Array(buf, 4 + 6 * count, length);
  const chart = new Int16Array(buf, 4 + 6 * count + 2 * length, 4 * count);
  if (chart.byteOffset + chart.byteLength !== buf.byteLength)
    throw new Error("Unexpected wrist data");
  return { count, wrist, index, chart };
}
