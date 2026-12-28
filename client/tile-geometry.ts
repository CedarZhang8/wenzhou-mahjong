import * as T from "three";

// One indexed shell, including the lacquer backing. The rings describe the
// profile from the jade reverse to the print face, in actual table units.
export function tileShell(shadow = false) {
  const xyz: number[] = [],
    normals: number[] = [],
    triangles: number[] = [];
  // The coloured back and ivory body are pressed separately. A shallow
  // waist at the joint catches light from both directions as a tile turns.
  // [depth, inset from the rail, axial normal, radial normal].
  const rings = [
    [-0.24, 0.057, -1, 0],
    [-0.235, 0.029, -0.88, 0.48],
    [-0.218, 0.011, -0.57, 0.82],
    [-0.184, 0, 0, 1],
    [-0.164, 0.0007, 0.165, 0.986],
    [-0.151, 0.0068, 0, 1],
    [-0.135, 0.0005, -0.154, 0.988],
    [0.18, 0, 0, 1],
    [0.216, 0.01, 0.57, 0.82],
    [0.234, 0.03, 0.88, 0.48],
    [0.24, 0.065, 1, 0],
  ];
  // The two filtered height fields only need the contact patches and
  // silhouette. Save two rings on each to fund the three visible ones.
  const profile = shadow ? [rings[0], rings[3], rings[7], rings[10]] : rings;
  const steps = shadow ? 2 : 3,
    N = 4 * (steps + 1);
  for (const [j, [z, inset, nz, nxy]] of profile.entries()) {
    for (let corner = 0; corner < 4; corner++) {
      const x = corner === 0 || corner === 3 ? 0.33 : -0.33,
        y = corner <= 1 ? 0.48 : -0.48;
      for (let k = 0; k <= steps; k++) {
        const angle = ((corner + k / steps) * Math.PI) / 2,
          c = Math.cos(angle),
          s = Math.sin(angle);
        xyz.push(x + (0.09 - inset) * c, y + (0.09 - inset) * s, z);
        normals.push(nxy * c, nxy * s, nz);
        if (j > 0) {
          const a = (j - 1) * N + corner * (steps + 1) + k,
            b = (j - 1) * N + ((corner * (steps + 1) + k + 1) % N);
          triangles.push(a, b, a + N, b, b + N, a + N);
        }
      }
    }
  }
  const front = N * (profile.length - 1);
  for (let i = 1; i < N - 1; i++)
    triangles.push(0, i + 1, i, front, front + i, front + i + 1);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
  g.setIndex(triangles);
  return g;
}
