import { MathUtils } from "three";

// Seam landmarks in the two side views of the garments (1774 x 887).
// Each row is a cross section on the bent arm. The mapping turns through
// the crook to preserve the direction of the weave all the way to the cuff.
type Section = readonly [number, number, number, number];
const denim: Section[] = [
  [166, 118, 220, 107],
  [128, 178, 236, 176],
  [105, 228, 272, 227],
  [99, 314, 288, 308],
  [112, 419, 276, 416],
  [116, 492, 272, 484],
  [122, 562, 261, 539],
  [129, 621, 283, 566],
  [196, 685, 329, 610],
  [269, 755, 378, 675],
  [367, 801, 445, 727],
  [447, 847, 507, 783],
];
const wool: Section[] = [
  [1071, 144, 1131, 127],
  [1023, 207, 1138, 194],
  [1005, 257, 1168, 236],
  [1017, 321, 1161, 310],
  [1020, 402, 1161, 398],
  [1016, 472, 1148, 466],
  [1018, 548, 1143, 525],
  [1026, 606, 1155, 565],
  [1081, 677, 1199, 611],
  [1166, 746, 1260, 689],
  [1268, 814, 1331, 751],
  [1346, 857, 1396, 781],
];
const shirtsleeve: Section[] = [
  [508, 121, 527, 117],
  [535, 158, 544, 158],
  [548, 212, 560, 208],
  [561, 283, 572, 280],
  [572, 339, 593, 338],
  [572, 393, 601, 389],
  [565, 481, 608, 450],
  [571, 552, 634, 506],
  [588, 587, 653, 535],
  [643, 627, 693, 565],
  [691, 681, 731, 623],
  [715, 711, 775, 671],
];
const farKnit: Section[] = [
  [1361, 124, 1380, 121],
  [1394, 148, 1401, 147],
  [1402, 199, 1410, 202],
  [1412, 251, 1421, 247],
  [1426, 321, 1430, 318],
  [1436, 391, 1447, 389],
  [1422, 471, 1451, 450],
  [1418, 545, 1487, 497],
  [1438, 597, 1520, 536],
  [1473, 642, 1550, 578],
  [1528, 689, 1599, 627],
  [1588, 721, 1642, 686],
];
// y register, armhole, button band, far panel. The camera mainly sees
// the front and outer panels, with a separate map for the extending arm.
const shirt: Section[] = [
  [789, 272, 518, 587],
  [674, 399, 506, 550],
  [590, 302, 504, 541],
  [533, 293, 493, 545],
  [453, 301, 479, 551],
  [359, 319, 470, 556],
  [270, 306, 461, 555],
  [168, 245, 454, 531],
  [116, 205, 438, 501],
];
const sweater: Section[] = [
  [762, 1050, 1308, 1407],
  [669, 1268, 1326, 1416],
  [599, 1198, 1303, 1403],
  [550, 1174, 1283, 1380],
  [481, 1170, 1295, 1390],
  [387, 1189, 1307, 1411],
  [303, 1184, 1302, 1415],
  [196, 1127, 1291, 1400],
  [104, 1110, 1280, 1371],
];

function band(sections: Section[], progress: number) {
  const i = MathUtils.clamp(progress, 0, 1) * (sections.length - 1);
  const a = Math.min(Math.floor(i), sections.length - 2),
    t = i - a;
  return sections[a].map((start, j) =>
    MathUtils.lerp(start, sections[a + 1][j], t),
  );
}
export function sleeveUV(
  side: number,
  arm: number,
  progress: number,
  c: number,
  s: number,
) {
  const near = side === arm;
  const chart = side < 0 ? (near ? denim : shirtsleeve) : near ? wool : farKnit;
  const [x, y, r, h] = band(chart, progress);
  const q = 0.5 + 0.426 * s - 0.222 * c * arm;
  return [MathUtils.lerp(x, r, q) / 1774, 1 - MathUtils.lerp(y, h, q) / 887];
}

export function jacketUV(side: number, x: number, y: number, front: number) {
  const [v, l, m, r] = band(side < 0 ? shirt : sweater, (y + 5.2) / 12.29);
  const q = side * x * (0.232 + 0.041 * MathUtils.smoothstep(y, 4.41, 7.15));
  const u = MathUtils.lerp(
    m,
    q < 0 ? r : l,
    MathUtils.clamp(Math.abs(q) + 0.09 * (1 - front), 0, 1),
  );
  return [u / 1774, 1 - (v + 4 * x + 9 * (1 - front)) / 887];
}

// Shirt collar cut as two leaves. There is a stand inside the fold,
// a rounded roll at the top and an independently drooping point on
// either side of the placket. UVs sample denim away from the buttons.
export function collarLeaf(
  sign: number,
  first: number,
  tri: number[],
  add: (x: number, y: number, z: number, u: number, v: number) => void,
) {
  // sample along the circumference, then over the rolled edge
  const count = 37;
  const profile = [
    [-0.025, -0.72],
    [-0.039, -0.34],
    [-0.016, -0.118],
    [0, -0.024],
    [0.029, 0.012],
    [0.074, -0.004],
    [0.124, -0.035],
    [0.21, -0.08],
    [0.35, -0.18],
    [0.5, -0.326],
    [0.66, -0.51],
    [0.806, -0.697],
    [0.936, -0.894],
    [1, -1],
    [0.991, -1.062],
    [0.874, -1.13],
  ];
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    for (const [j, [w, fall]] of profile.entries()) {
      const t = Math.max(0, w);
      const notch = MathUtils.smoothstep(u, 0.697, 1);
      const front = MathUtils.smoothstep(u, 0.34, 1);
      const a =
        (sign < 0 ? 2.784 : 2.873) * u - t * (0.223 * notch + 0.049 * u);
      const sin = Math.sin(a),
        cos = -Math.cos(a);
      const corner = notch * t * t;
      const across = Math.sin(u * Math.PI);
      const bias = 0.045 * sign * front;
      const radius =
        1.407 +
        0.091 * front +
        0.029 * across +
        0.026 * Math.sin(a * 5) +
        w * (0.689 + 0.66 * across - 0.18 * front) +
        0.137 * corner +
        (sign < 0 ? 0.155 : 0.024) * t * front;
      const lift = 7.65 - 0.162 * across - 0.79 * front - 0.134 * notch + bias;
      const y =
        lift +
        fall * (0.869 + 0.068 * across + 0.013 * front) +
        0.086 * across * Math.sin(6 * a + 0.64 * sign) * t -
        0.421 * corner;
      const x = sign * radius * sin;
      const z =
        0.282 +
        radius * cos +
        0.289 * front +
        (sign < 0 ? 0.143 : 0.065) * corner +
        0.068 * across * t;
      add(x, y, z, u, j / (profile.length - 1));
      if (i && j) {
        const c = first + i * profile.length + j,
          d = c - profile.length;
        if (sign > 0) tri.push(d - 1, c - 1, d, d, c - 1, c);
        else tri.push(d - 1, d, c - 1, d, c, c - 1);
      }
    }
  }
}
