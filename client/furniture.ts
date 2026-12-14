import * as T from "three";

// Mortised table apron, tapered legs and three bentwood side chairs.
// Append to the rail buffer, keeping all solid wood in one draw call.
export function addJoinery(
  p: number[],
  normal: number[],
  part: number[],
  idx: number[],
) {
  const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
  const y = V(0, 1, 0);
  const tube = (
    line: T.Vector3[],
    rx: number,
    ry: number,
    tag: number,
    radial = 9,
    shape = 1,
    end = 1,
  ) => {
    const initial = p.length / 3;
    let axis = V(0, 1, 0);
    const power = (n: number) => Math.sign(n) * Math.abs(n) ** shape;
    for (let i = 0; i < line.length; i++) {
      const d = line[Math.min(line.length - 1, i + 1)]
        .clone()
        .sub(line[Math.max(0, i - 1)])
        .normalize();
      if (Math.abs(axis.dot(d)) > 0.992) axis.set(0, 0, 1);
      const b = d.clone().cross(axis).normalize();
      axis = b.clone().cross(d).normalize();
      const fade = 1 + ((end - 1) * i) / (line.length - 1);
      for (let j = 0; j < radial; j++) {
        const phi = (j * 2 * Math.PI) / radial,
          c = Math.cos(phi),
          s = Math.sin(phi);
        const pt = line[i]
          .clone()
          .addScaledVector(axis, power(c) * rx * fade)
          .addScaledVector(b, power(s) * ry * fade);
        const n = axis
          .clone()
          .multiplyScalar(c / rx)
          .addScaledVector(b, s / ry)
          .normalize();
        p.push(...pt.toArray());
        normal.push(...n.toArray());
        part.push(tag);
        if (i) {
          const a = initial + i * radial + j,
            u = initial + i * radial + ((j + 1) % radial);
          idx.push(a - radial, u - radial, a, a, u - radial, u);
        }
      }
    }
    const bottom = initial + (line.length - 1) * radial;
    for (let j = 1; j < radial - 1; j++) {
      idx.push(
        initial,
        initial + j + 1,
        initial + j,
        bottom,
        bottom + j,
        bottom + j + 1,
      );
    }
  };
  for (let k = 0; k < 4; k++) {
    const at = (x: number, h: number, z: number) =>
      V(x, h, z).applyAxisAngle(y, (k * Math.PI) / 2);
    tube(
      [at(8.63, -0.65, 8.63), at(8.63, -4.16, 8.63), at(8.82, -16.99, 8.82)],
      0.77,
      0.77,
      24,
      12,
      0.19,
      0.57,
    );
    tube(
      [at(-8.59, -1.51, 8.56), at(8.59, -1.51, 8.56)],
      0.86,
      0.34,
      31,
      12,
      0.17,
    );
    tube([at(-8.61, -2.39, 8.6), at(8.61, -2.39, 8.6)], 0.126, 0.32, 32);
  }
  for (const side of [-1, 0, 1]) {
    const distance = side === 0 ? 15.97 : 15.11;
    const at = (x: number, h: number, z: number) =>
      V(x, h, z - distance).applyAxisAngle(y, (-side * Math.PI) / 2);
    tube(
      [at(0, -7.3, 0), at(0, -7.13, 0), at(0, -6.44, 0)],
      4.33,
      5.21,
      40,
      32,
      0.55,
    );
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) {
        tube(
          [at(3.86 * a, -6.95, 3.22 * b), at(4.67 * a, -17.1, 4.16 * b)],
          0.407,
          0.385,
          44,
          9,
          0.79,
          0.7,
        );
      }
      tube(
        [at(a * 4.18, -12.4, -3.91), at(a * 4.18, -12.4, 3.91)],
        0.211,
        0.201,
        44,
      );
      tube(
        [at(-4.19, -13.2, a * 3.82), at(4.19, -13.2, a * 3.82)],
        0.227,
        0.194,
        44,
      );
      tube(
        [
          at(a * 4.35, -7, -2.54),
          at(a * 4.88, 0.73, -3.06),
          at(a * 4.92, 3.07, -3.22),
        ],
        0.4,
        0.42,
        48,
      );
    }
    for (let j = -3; j <= 3; j++) {
      const x = j * 1.191,
        d = (x * x) / 20;
      tube(
        [
          at(x * 0.91, -6.74, -3.95 + d),
          at(x * 0.95, -4.32, -4.32 + d),
          at(x, 3.71, -5.07 + d),
        ],
        0.179,
        0.21,
        44,
        7,
      );
    }
    const crest = [];
    for (let j = -9; j <= 9; j++) {
      const x = j * 0.55;
      crest.push(
        at(
          x,
          3.02 + 1.41 * Math.sqrt(Math.max(0, 1 - (x / 5) ** 2)),
          -5.04 + (x * x) / 14.2,
        ),
      );
    }
    tube(crest, 0.58, 0.42, 49, 12, 0.65);
  }
}
