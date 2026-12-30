import * as T from "three";
import { fingerFeatures, profileRelief } from "./finger-features";
import { handData, foldedData } from "./hand-data";
import { hairAtNape, temple } from "./hair";
import { drapeVertex } from "./drape";
import { SkinSurface } from "./skin-surface";
import { teacup, aroundCup } from "./teacup";
import { footing, shoeRows } from "./footwear";
import { Posture } from "./posture";
import { registerPortrait } from "./portrait";
import laughing from "./art/laugh.webp";
import expressions from "./art/gaze.webp";
import wardrobe from "./art/portraits.webp";
import { focus } from "./daylight";
import { jacketUV, sleeveUV, collarLeaf } from "./garment";
import sleeves from "./art/elbows.webp";
import seated from "./art/garments.webp";
import portraits from "./art/heads.webp";
import mesh from "./art/heads.bin?url";
import palm from "./art/palm.bin?url";

// Dimensions are in the same table coordinates as the hands and wall.
// Local +z faces into the table, +x to the observer's right at the far seat.
const ringSize = 50;
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const pi = Math.PI;

type Section = [number, number, number, number];
type Seat = -1 | 0 | 1;

// Lateral cross-sections of the clothing and head, from hip to crown.
// y, centre z, transverse radius, anterior/posterior radius.
const jacket: Section[] = [
  [-6.26, -0.2, 2.87, 2.1],
  [-5.7, 0, 3.85, 2.75],
  [-4.9, 0.12, 4.04, 2.83],
  [-4.38, 0.14, 4.18, 2.95],
  [-4.17, 0.17, 4.12, 2.81],
  [-3.84, 0.14, 4.15, 3.02],
  [-2.68, 0.12, 4.07, 2.94],
  [-1.98, 0.08, 4.02, 2.82],
  [-1.76, 0, 3.93, 2.79],
  [-0.63, 0.04, 3.92, 2.8],
  [0.75, -0.03, 3.92, 2.78],
  [1.14, -0.04, 3.87, 2.73],
  [1.31, -0.03, 3.99, 2.84],
  [2.2, -0.04, 4.12, 2.77],
  [3.35, -0.03, 4.27, 2.72],
  [4.5, 0.05, 4.46, 2.44],
  [5.32, 0.14, 4.47, 2.22],
  [5.99, 0.24, 4.03, 1.98],
  [6.45, 0.48, 3.02, 1.9],
  [6.84, 0.605, 2.15, 1.75],
  [7.12, 0.67, 1.64, 1.6],
  [7.17, 0.69, 1.54, 1.52],
  [7.18, 0.69, 1.28, 1.3],
];
// Pattern pieces in the garment atlas, in 830 x 415 design coordinates.
// Follow the placket, rather than stretching a front view around the arms.
const fronts = [140, 415, 692] as const;
const cuffs = [
  [
    [91, 15, 31],
    [99, 10, 31],
    [121, 7, 33],
    [148, 6, 34],
    [176, 4, 36],
    [207, 4, 39],
    [232, 4, 37],
    [253, 4, 35],
    [282, 3, 34],
    [326, 3, 34],
    [369, 3, 35],
    [397, 3, 37],
  ],
  [
    [90, 289, 306],
    [103, 284, 306],
    [122, 282, 308],
    [151, 281, 309],
    [179, 280, 311],
    [204, 280, 312],
    [233, 280, 312],
    [260, 280, 314],
    [295, 280, 311],
    [326, 280, 308],
    [362, 279, 309],
    [397, 279, 314],
  ],
  [
    [83, 570, 589],
    [98, 563, 590],
    [124, 560, 591],
    [154, 557, 591],
    [180, 557, 592],
    [202, 557, 593],
    [239, 557, 594],
    [256, 557, 593],
    [285, 557, 591],
    [319, 557, 590],
    [365, 557, 590],
    [402, 557, 593],
  ],
];
const angular = (d: number, range: number) =>
  Math.exp((-d * d) / (range * range));
function build(buf: ArrayBuffer, hand: ArrayBuffer, source: ArrayBuffer) {
  const skinSurface = new SkinSurface();
  const resting = foldedData(hand);
  const full = handData(source);
  const sheet: number[] = [];
  const xyz: number[] = [],
    rgba: number[] = [],
    st: number[] = [],
    tri: number[] = [];
  let side: Seat = 0;
  const vertex = (
    p: T.Vector3,
    part: number,
    arm: number,
    u: number,
    v: number,
    w = 0,
  ) => {
    sheet.push(0, 0, 0, 0);
    xyz.push(p.x, p.y, p.z);
    rgba.push(side, part, arm, w);
    st.push(u / 830, 1 - v / 415);
  };
  // Closed tubes share the first and last vertices around each circumference.
  const ring = (
    i: number,
    samples: number,
    point: (angle: number, j: number) => void,
    reverse = false,
  ) => {
    const first = xyz.length / 3;
    for (let j = 0; j < samples; j++) {
      point((j * 2 * pi) / samples, j);
      if (i === 0) continue;
      const a = first + j,
        b = first + ((j + 1) % samples);
      if (reverse) tri.push(a - samples, b - samples, a, b - samples, b, a);
      else tri.push(a - samples, a, b - samples, b - samples, a, b);
    }
  };
  const body = (shape: Section[]) => {
    const sections = shape.flatMap((row, i) => {
      if (i === 0) return [row];
      const n = Math.max(2, Math.round((row[0] - shape[i - 1][0]) / 0.24));
      const prev = shape[i - 1];
      return Array.from({ length: n }, (_, j) =>
        row.map((k, m) => {
          const t = (j + 1) / n;
          if (m === 0) return T.MathUtils.lerp(prev[m], k, t);
          // Cubic silhouette between waist, shoulder and collar sections.
          const a = shape[Math.max(0, i - 2)][m],
            b = prev[m],
            c = k,
            d = shape[Math.min(shape.length - 1, i + 1)][m];
          return (
            b +
            0.5 *
              t *
              (c -
                a +
                t * (2 * a - 5 * b + 4 * c - d + t * (3 * b - 3 * c + d - a)))
          );
        }),
      );
    });
    for (const [i, [y, z, wide, thick]] of sections.entries()) {
      ring(i, ringSize, (a) => {
        const c = Math.cos(a),
          s = Math.sin(a);
        let x = c * wide,
          h = y,
          d = z + s * thick;
        const upper = T.MathUtils.smoothstep(y, 4.2, 7.14);
        const billow =
          (Math.sin(3.67 * y + 3 * s + 1.7 * c) + Math.cos(y * 2 + 7 * a)) *
          0.025;
        x += c * billow;
        d +=
          s * billow -
          (side === 0 ? 0.169 : 0.039) * angular(c, 0.18) * Math.max(0, s);
        h +=
          (0.025 * Math.sin(a * 3.1 + y) +
            0.068 * Math.cos(a * 2.0 + 2 * side)) *
          (1 - upper);
        d += Math.abs(side) * (0.12 - y * 0.071) * (1 - upper);
        h -= Math.max(s, 0) * (side === 1 ? 0.68 : 0.89) * upper;
        if (side < 0) {
          const fold = T.MathUtils.smoothstep(y, 5.11, 6.65);
          // Cut back the yoke inside the collar. Its two leaves can
          // lift independently of the shoulder without crossing it.
          const edge = T.MathUtils.smoothstep(s, -0.7, 0.71);
          const sideSeam = T.MathUtils.smoothstep(Math.abs(c), 0.055, 0.41);
          h -= fold * (0.156 + 0.191 * edge) * sideSeam;
          // Extend the inner stand beneath the two leaves. Through the
          // opening the viewer should see denim against the neck.
          const stand =
            T.MathUtils.smoothstep(y, 5.96, 7.14) *
            T.MathUtils.smoothstep(s, 0.31, 0.93);
          h += stand * (0.451 + 0.337 * T.MathUtils.smoothstep(c, -0.18, 0.44));
          d += stand * (0.136 + 0.16 * T.MathUtils.smoothstep(c, -0.17, 0.461));
          x *= 1 - 0.085 * fold;
          d -= fold * edge * (0.146 + 0.193 * sideSeam);
        }
        const u = fronts[side + 1] + x * 21.21;
        const low = side === 1 ? 45 : 57;
        const v =
          low +
          (7.18 - y) * 21.72 +
          (1 - upper) * 3 * Math.sin(a * 1.3 + y * 0.68);
        vertex(V(x, h, d), 0, 0, u, v);
        if (side) {
          const at = sheet.length - 4;
          [sheet[at], sheet[at + 1]] = jacketUV(side, x, y, s);
        }
      });
    }
  };
  const neckline = () => {
    // A folded, hollow edge. The front opening sits below the nape.
    if (side === -1) {
      for (const sign of [-1, 1])
        collarLeaf(sign, xyz.length / 3, tri, (x, y, z, u, v) => {
          vertex(V(x, y, z), 5, sign, 52 + 39 * u, 103 + 50 * v);
          sheet[sheet.length - 4] = u;
          sheet[sheet.length - 3] = v;
        });
      return;
    }
    const rib = side === 1;
    const lip = rib ? 0.064 : 0.36;
    const profile = rib
      ? [
          [6.29, 1.621],
          [6.42, 1.804],
          [6.54, 1.95],
          [6.653, 2.021],
          [6.764, 2.013],
          [6.85, 1.954],
          [6.932, 1.863],
          [7.05, 1.732],
          [7.143, 1.627],
          [7.211, 1.534],
          [7.247, 1.468],
          [7.238, 1.404],
          [7.205, 1.353],
          [7.136, 1.306],
          [6.96, 1.259],
          [6.67, 1.223],
        ]
      : [
          [6.76, 1.95],
          [7.01, 1.71],
          [7.18 + lip, 1.52],
          [7.22 + lip, 1.43],
          [7.18 + lip, 1.29],
          [6.95, 1.22],
        ];
    for (const [i, [height, r]] of profile.entries()) {
      ring(i, ringSize, (a) => {
        const c = Math.cos(a),
          s = Math.sin(a);
        const front = Math.max(s, 0),
          split = Math.pow(front, 7);
        const ripple = rib
          ? 0.061 * Math.sin(4 * a + 0.57) +
            0.021 * Math.sin(8.2 * a - i * 0.26)
          : 0;
        const h =
          height +
          (rib
            ? (0.437 - 0.193 * s) * T.MathUtils.smoothstep(height, 6.48, 7.16)
            : 0) -
          front * (rib ? 0.471 : 0.873) -
          split * (rib ? 0.061 : 0.17) +
          ripple * 0.71;
        // The lower ribs curve under the yoke. Anchor the cast-on
        // edge inside the chest even at full reach over the rack.
        const hem = rib ? 1 - T.MathUtils.smoothstep(i, 1, 6) : 0;
        const x = c * r * (rib ? 1.014 : 1),
          z =
            0.63 +
            s * r +
            (rib ? 0.097 * c : 0) -
            hem * front * (0.32 + 0.044 * c);
        const u = rib ? 692 + 34 * c : side === 0 ? 330 + 16 * c : 83 + 12 * c;
        const v = rib
          ? 55 - 0.396 * i
          : side === 0
            ? 79 - 1.9 * i
            : 72 - 1.6 * i;
        const collar = side === 0 ? Math.max(0, front - 0.67) * 3 : 0;
        vertex(
          V(x, h - 0.13 * collar - 0.117 * hem, z - 0.73 * collar),
          5,
          0,
          u,
          v,
        );
        if (rib) sheet[sheet.length - 4] = hem;
      });
    }
  };
  const tube = (
    curve: T.Vector3[],
    radius: number[],
    part: number,
    sign: number,
    map: (i: number, c: number, s: number, j: number) => [number, number],
    samples = 18,
    ratio = 1,
  ) => {
    let up = V(1, 0, 0);
    for (let i = 0; i < curve.length; i++) {
      const dir = curve[Math.min(i + 1, curve.length - 1)]
        .clone()
        .sub(curve[Math.max(i - 1, 0)])
        .normalize();
      if (Math.abs(up.dot(dir)) > 0.98) up.set(0, 0, 1);
      const ortho = dir.clone().cross(up).normalize();
      up = ortho.clone().cross(dir).normalize();
      ring(
        i,
        samples,
        (angle, j) => {
          const c = Math.cos(angle),
            s = Math.sin(angle);
          const rr =
            radius[i] *
            (part === 2
              ? 1 +
                0.026 * Math.cos(i * 0.4998 + angle * 2) +
                0.024 * Math.cos(3 * angle - 0.426 * i)
              : 1);
          const p = curve[i]
            .clone()
            .addScaledVector(up, c * rr)
            .addScaledVector(ortho, s * rr * ratio);
          const [u, v] = map(i, c, s, j);
          const along = i / (curve.length - 1);
          if (part === 2 && side) {
            const cap = 1 - T.MathUtils.smoothstep(along, 0.078, 0.38);
            // Smooth the slope from the neck to the shoulder point and
            // the transition from the deltoid to the upper sleeve.
            p.y -= cap * (0.091 + 0.28 * sign * c + 0.12 * s * s);
            p.z += cap * (0.126 * s + 0.079);
          }
          vertex(p, part, sign, u, v, along);
          if (part === 2) {
            const at = sheet.length - 4;
            if (side)
              [sheet[at], sheet[at + 1]] = sleeveUV(side, sign, along, c, s);
            sheet[at + 2] = c;
            sheet[at + 3] = s;
          }
        },
        true,
      );
    }
  };
  let offset = 0;
  function addHead() {
    const [count, length] = new Uint16Array(buf, offset, 2);
    offset += 4;
    const positions = new Int16Array(buf, offset, count * 3);
    offset += 6 * count;
    const uv = new Uint16Array(buf, offset, count * 2);
    offset += 4 * count;
    const index = new Uint16Array(buf, offset, length);
    offset += 2 * length;
    const first = xyz.length / 3;
    skinSurface.add(first, positions, index, true);
    const scale = side === 1 ? 3.51 : side === -1 ? 3.69 : 3.74;
    for (let i = 0; i < count; i++) {
      const p = V()
        .fromArray(positions, i * 3)
        .multiplyScalar(1 / 32767);
      const depth = registerPortrait(p, side, sheet);
      p.multiplyScalar(scale);
      // The scan ends in a sloped pedestal at the nape. Bring its back
      // edge inside the neck without narrowing the jaw or the hair.
      const high = side === 1 ? 9.28 : 9.46;
      const y = p.y + high;
      const nape =
        (1 - T.MathUtils.smoothstep(y, 7.39, 8.87)) *
        (1 - T.MathUtils.smoothstep(p.z, -0.13, 0.67));
      const throat =
        1 - T.MathUtils.smoothstep(y, 7.03, side === 1 ? 7.62 : 7.71);
      const rear = T.MathUtils.lerp(
        p.z,
        p.z * (side === 1 ? 0.49 : 0.79) + 0.06,
        nape,
      );
      const wisp =
        side === 1
          ? T.MathUtils.smoothstep(Math.abs(p.x), 0.31, 1.21) *
            (1 - T.MathUtils.smoothstep(y, 7.55, 8.73))
          : 0;
      p.x *= 1 - 0.54 * throat;
      let depthAt = 0.65 + T.MathUtils.lerp(rear, rear * 0.44 - 0.03, throat);
      if (side > 0) {
        // The source scan included a hard lock of hair under the
        // near ear. Tuck its base inside the neck, leaving the layered
        // geometry to describe the part of the bob below the ear.
        // The jaw slopes from the ear to the chin. Following that
        // line keeps a horizontal ledge from forming over the neck.
        const cheek = T.MathUtils.smoothstep(depthAt, 0.39, 1.72);
        const angle = 8.97 - 0.683 * cheek;
        const low = 1 - T.MathUtils.smoothstep(y, angle - 0.538, angle + 0.673);
        const back = 1 - T.MathUtils.smoothstep(depthAt, 1.214, 1.923);
        const d = Math.hypot(p.x, depthAt - 0.32);
        const root = 0.828 + 0.147 * cheek;
        const shrink = low * back * Math.max(0, 1 - root / Math.max(0.03, d));
        p.x *= 1 - shrink;
        depthAt -= (depthAt - 0.32) * shrink;
      }
      if (side <= 0) {
        // Continue the rear of the neck through the bottom of the
        // scan. A constant cross-section here would leave a saw cut
        // visible below the ear when the player glanced up.
        const radius = 1.22 + 0.306 * T.MathUtils.smoothstep(y, 7.12, 9.3);
        const d = Math.hypot(p.x, depthAt - 0.32);
        const join =
          (1 - T.MathUtils.smoothstep(depthAt, 0.19, 1.59)) *
          (1 - T.MathUtils.smoothstep(y, 7.93, 9.245));
        const factor = join * (radius / Math.max(0.12, d) - 1);
        p.x += p.x * factor;
        depthAt += (depthAt - 0.32) * factor;
      }
      xyz.push(p.x, y - 0.21 * throat + 0.228 * wisp, depthAt);
      rgba.push(side, 1, 0, depth);
      st.push(uv[i * 2] / 65535, uv[i * 2 + 1] / 65535);
    }
    for (const i of index) tri.push(first + i);
    // Sparse tapered locks follow the curved surface. They are attached
    // in bind space and move through the same hinge as the skull.
    const seed = (n: number) => {
      const a = Math.sin(n * 147.71 + side * 23) * 2323.88;
      return a - Math.floor(a);
    };
    const centre = V(0, 9.95, 0.27);
    const root = V(),
      a = V(),
      b = V(),
      tangent = V(),
      radial = V(),
      wide = V(),
      end = V();
    if (side > 0) {
      hairAtNape(xyz.length / 3, tri, vertex);
      temple(xyz.length / 3, tri, vertex);
    }
    for (let k = 0; k < length; k += 3) {
      if (seed(k) > 0.21) continue;
      root.fromArray(xyz, (first + index[k]) * 3);
      a.fromArray(xyz, (first + index[k + 1]) * 3);
      b.fromArray(xyz, (first + index[k + 2]) * 3);
      root.lerp(a, seed(k + 1) * 0.76).lerp(b, seed(k + 2) * 0.56);
      const bob =
        side > 0 &&
        root.y > 8.553 &&
        root.y < 10.71 &&
        root.z < 0.64 &&
        (root.x > 1.12 || root.z < -0.96);
      const short =
        side < 0 && root.y > 8.78 && root.y < 9.93 && root.z < -0.567;
      if (!short && !bob && (root.y < 11.69 || root.z > 1.45)) continue;
      const f = seed(k + 1234);
      const len = short
        ? 0.147 + f * 0.241
        : bob
          ? 0.136 + f * 0.319
          : 0.116 + 0.27 * f;
      radial.subVectors(root, centre);
      if (bob || short) radial.y *= 0.19;
      radial.normalize();
      const flow = seed(k + 1008) - 0.5;
      tangent.set(
        short ? -0.176 + flow * 0.28 : bob ? -0.18 : 0.81,
        -0.83,
        short ? 0.21 : -0.36 + flow * 0.65,
      );
      tangent.addScaledVector(radial, -radial.dot(tangent)).normalize();
      wide
        .crossVectors(radial, tangent)
        .normalize()
        .multiplyScalar(0.028 + 0.019 * seed(k + 360));
      root.addScaledVector(radial, short ? -0.024 : -0.035);
      const strand = xyz.length / 3;
      const pigment = seed(k + 314);
      for (let h = 0; h <= 2; h++) {
        const v = h * 0.5;
        end
          .copy(root)
          .addScaledVector(tangent, v * len)
          .addScaledVector(
            radial,
            (0.045 + f * 0.054) * Math.sin(v * 2.4) - 0.044 * v,
          )
          .addScaledVector(wide, flow * 1.93 * v * v);
        const taper = 1 - v * 0.73;
        vertex(
          a.copy(end).addScaledVector(wide, taper),
          7,
          pigment,
          seed(k) * 830,
          v * 415,
        );
        vertex(
          b.copy(end).addScaledVector(wide, -taper),
          7,
          pigment,
          seed(k) * 830,
          v * 415,
        );
        if (h) {
          const q = strand + h * 2;
          tri.push(q - 2, q - 1, q, q, q - 1, q + 1);
        }
      }
    }
  }
  for (const id of [-1, 0, 1] as Seat[]) {
    side = id;
    body(jacket);
    neckline();
    const throat = [
      V(0, 5.63, 0.24),
      V(0, 6.21, 0.28),
      V(0, 6.75, side === 1 ? 0.578 : 0.3),
      V(0, 7.34, side === 1 ? 0.473 : 0.32),
      V(0, 7.91, 0.321),
      V(0, 8.51, 0.315),
      V(0, 8.92, 0.411),
    ];
    const widths =
      side === 1
        ? [1.242, 1.218, 1.149, 1.045, 1.121, 1.134, 0.859]
        : [1.37, 1.36, 1.29, 1.236, 1.256, 1.233, 1.01];
    const column = new T.CatmullRomCurve3(throat).getPoints(24);
    tube(
      column,
      column.map((_, i) => {
        const j = Math.min(5, i >> 2);
        return T.MathUtils.lerp(widths[j], widths[j + 1], i * 0.25 - j);
      }),
      6,
      0,
      (_, c, s) => [fronts[side + 1] + 30 * c, 27 - 7 * s],
      40,
      1.026,
    );
    addHead();
    if (side === -1) teacup(xyz.length / 3, tri, vertex);
    for (const sign of [-1, 1]) {
      const a = (x: number, y: number, z: number) => V(x * sign, y, z);
      const away = side * sign < 0;
      const end = away ? -0.3 : 0.13;
      const thinking = side === -1 && away;
      const path = thinking
        ? [
            a(2.75, 5.98, 0.08),
            a(3.83, 5.36, 0.12),
            a(4.42, 4.69, 0.438),
            a(4.84, 3.58, 1.26),
            a(5.04, 2.84, 2.08),
            a(4.99, 1.76, 3.0),
            a(4.92, 1.13, 4.12),
            a(4.25, 1.34, 4.19),
            a(3.64, 1.95, 4.17),
            a(3.07, 2.94, 3.83),
            a(2.51, 4.12, 3.55),
            a(2.32, 4.47, 3.42),
          ]
        : [
            a(2.75, 5.98, 0.07),
            a(3.65, 5.215, 0.084),
            a(4.11, 4.62, 0.079),
            a(4.45, 3.72, 0.082),
            a(4.65, 2.46, -0.14),
            a(4.69, 1.03, -0.27),
            a(4.75, -0.09, 0.03),
            a(4.66, -0.97, 0.67),
            a(4.42, -1.62, 1.48),
            a(4.19, -1.92, 2.36),
            a(3.88, -2.06, 3.47),
            a(3.8, -2.08, 3.82),
          ];
      // Densify along the bent elbow. An animated fold needs more than
      // one ring per crest or the sleeve appears to change length.
      const radii =
        side === 1
          ? [
              0.66, 1.03, 1.165, 1.191, 1.194, 1.23, 1.248, 1.269, 1.166, 1.04,
              0.949, 0.827,
            ]
          : [
              0.56, 1.12, 1.38, 1.389, 1.327, 1.338, 1.376, 1.308, 1.246, 1.124,
              0.982, 0.857,
            ];
      const subdivisions = 5;
      const rings = (path.length - 1) * subdivisions;
      const arm = new T.CatmullRomCurve3(path).getPoints(rings);
      const sample = (i: number, values: number[]) => {
        const k = Math.min(Math.floor(i / subdivisions), values.length - 2);
        return T.MathUtils.lerp(values[k], values[k + 1], i / subdivisions - k);
      };
      const coords = cuffs[side + 1];
      const columns = [0, 1, 2].map((k) => coords.map((row) => row[k]));
      const texture = arm.map((_, i) =>
        columns.map((values) => sample(i, values)),
      );
      tube(
        arm,
        arm.map((_, i) => sample(i, radii)),
        2,
        sign,
        (step, c, s) => {
          const i = step / subdivisions;
          const [v, l, r] = texture[step];
          const u = T.MathUtils.lerp(
            l,
            r,
            0.5 + sign * (side ? 0.16 * c - 0.47 * side * s : 0.5 * c),
          );
          return [u, v + 2.4 * c + end * i];
        },
        32,
      );
      const patch =
        side === 1 ? [675, 396] : side === -1 ? [161, 395] : [414, 394];
      const foot = footing(side, sign);
      const shin = (t: number, y: number, fold = 0) =>
        V(
          T.MathUtils.lerp(sign * 3.27, foot.x, t) + fold * sign,
          y,
          T.MathUtils.lerp(8.32, foot.z, t) +
            0.31 * Math.sin(t * Math.PI) +
            fold,
        );
      tube(
        [
          // Round off the hip against the seat. The cloth gathers
          // between the arm and the front edge of the cushion.
          a(2.09, -4.74, -2.67),
          a(2.18, -4.69, -2.51),
          a(2.29, -4.67, -2.22),
          a(2.43, -4.65, -1.86),
          a(2.49, -4.64, -1.38),
          a(2.55, -4.69, -0.93),
          a(2.59, -4.62, -0.56),
          a(2.67, -4.66, -0.26),
          a(2.71, -4.66, 0.17),
          a(2.74, -4.63, 0.57),
          a(2.78, -4.61, 1.12),
          a(2.82, -4.65, 1.69),
          a(2.86, -4.64, 2.18),
          a(2.89, -4.66, 2.61),
          a(2.94, -4.67, 3.08),
          a(3.06, -4.61, 4.38),
          a(3.24, -4.61, 6.87),
          shin(0, -5.35),
          shin(0.25, -7.65),
          shin(0.51, -10.4),
          shin(0.81, -13.47),
          shin(0.86, -13.92, -0.046),
          shin(0.9, -14.33, 0.062),
          shin(0.933, -14.68, -0.05),
          shin(0.971, -15.02, 0.043),
          shin(1, -15.26),
          shin(1, -15.29),
        ],
        [
          0.035, 0.729, 1.271, 1.62, 1.878, 1.92, 2.024, 1.943, 2.13, 2.047,
          2.169, 2.207, 2.123, 2.208, 2.165, 2.113, 2.04, 1.94, 1.65, 1.56,
          1.22, 1.31, 1.18, 1.28, 1.17, 1.19, 0.67,
        ],
        4,
        sign,
        (i, c, s) => [patch[0] + c * 15, patch[1] + s * 14 + i * 0.31],
        22,
        0.93,
      );
      for (let i = 0; i < shoeRows.length; i++) {
        ring(i, 20, (a) => {
          vertex(V(...foot.section(i, a)), 4.25, sign, patch[0], patch[1]);
        });
      }
      const { count, index: palmTriangles } = thinking ? full : resting;
      const first = xyz.length / 3;
      if (thinking) skinSurface.add(first, full.rest, palmTriangles, false);
      const angle = -sign * (side ? 0.276 : 0.456);
      const d = V(),
        restPoint = V(),
        outward = V();
      const relief = (
        p: T.Vector3,
        pose: typeof full.grip,
        i: number,
        amount: number,
      ) => {
        if (amount)
          p.addScaledVector(
            outward.fromArray(pose.normal, 3 * i).normalize(),
            amount * 21955,
          );
        return p;
      };
      for (let i = 0; i < count; i++) {
        let shape = 0;
        if (thinking) {
          restPoint.fromArray(full.rest, 3 * i).multiplyScalar(1 / 32767);
          shape = profileRelief(
            restPoint.x,
            restPoint.y,
            restPoint.z,
            full.uv[2 * i] / 32767.5 - 1,
          );
          relief(
            d.fromArray(full.cylindrical.position, 3 * i),
            full.cylindrical,
            i,
            shape,
          );
        } else d.fromArray(resting.wrist, i * 3);
        d.multiplyScalar(1 / 32767);
        const local = V(
          (d.x - 0.052) * sign,
          d.y + 0.03,
          0.434 - Math.min(d.z, 0.526),
        ).multiplyScalar(side ? 3.11 : 3.42);
        if (thinking) {
          // Bind the grasp in cup coordinates. Reproject the finger
          // pads onto the rounded surface where they bear the load.
          aroundCup(local, d, restPoint);
        } else {
          local.applyAxisAngle(V(0, 0, 1), -0.27 * sign);
          local.applyAxisAngle(V(0, 1, 0), angle).add(a(3.81, -2.042, 3.67));
        }
        vertex(
          local,
          3,
          sign,
          830 * d.x,
          415 * (1 - (thinking ? restPoint.z : d.y)),
          -d.z,
        );
        const j = sheet.length - 4;
        if (thinking) {
          sheet[j] = restPoint.x;
          sheet[j + 1] = restPoint.y;
          sheet[j + 2] = full.uv[2 * i] / 32767.5 - 1;
          sheet[j + 3] = full.uv[2 * i + 1] / 32767.5 - 1;
        } else
          for (let k = 0; k < 4; k++)
            sheet[j + k] = resting.chart[4 * i + k] / 32767;
      }
      for (let i = 0; i < palmTriangles.length; i += 3) {
        const [a, b, c] = [
          palmTriangles[i],
          palmTriangles[i + 1],
          palmTriangles[i + 2],
        ];
        tri.push(
          first + a,
          first + (sign > 0 ? c : b),
          first + (sign > 0 ? b : c),
        );
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(st, 2));

  g.setAttribute("sheet", new T.Float32BufferAttribute(sheet, 4));
  g.setAttribute("joint", new T.Float32BufferAttribute(rgba, 4));
  g.setIndex(tri);
  g.computeVertexNormals();
  skinSurface.resolve(g.getAttribute("normal") as T.BufferAttribute);
  return g;
}

// Articulation in seat space. Breathing affects the rib cage and collar
// separately from the head, weight shifts and a forearm resting on a knee.
const lids = `
// Tangential slip on the porcelain, lifting of a fingertip away from
// the surface and vertical travel. Grip transfer starts in the small
// finger. A rider near the lip adjusts after, while the middle finger
// bears the weight. The shadow uses the same phase as the skin.
uniform float tick;
uniform vec4 relaxHand,restCup;
float motion(float t,float a,float b,float c,float d){
  return smoothstep(a,b,t)*(1.-smoothstep(c,d,t));
}
// Release load before the distal joints fully extend. Thumb opposition
// and the two central digits support the cup through the landing.
vec4 relaxDigits(){
  float t=mod(tick,37.41);
  return vec4(
     motion(t,1.484,1.879,35.129,35.492),
     motion(t,1.737,2.045,34.987,35.366),
     motion(t,1.655,1.958,34.834,35.273),
     motion(t,1.566,1.847,34.738,35.265)
   );
}
void adjustCup(out vec3 fore,out vec3 middle,out vec3 ring,out vec3 little){
  float t=mod(tick,37.41);
  float tip=motion(t,.713,1.213,1.371,1.917);
  float hook=motion(t,.124,.69,.973,1.426);
  // The rim is unloaded before the wrist bends. The middle pair keep
  // supporting the cup while the index finger slips up and regrips.
  float catchRim=motion(t,.278,.623,.729,1.118);
  float rock=motion(t,.814,1.113,1.167,1.607);
  // The index finds a lower hold just before weight transfers to
  // the tray. The shorter fingers bear the weight until it settles.
  float slide=motion(t,.826,1.128,1.367,1.713);
  float pull=motion(t,1.464,1.794,2.047,2.629);
  float slip=motion(t,1.562,1.822,2.157,2.38);
  float press=motion(t,1.453,1.709,1.851,2.26);
  float raise=motion(t,15.44,15.86,16.1,16.93);
  float breathe=.35*sin(2.96*tick+1.08)+.18*sin(4.2*tick-.77);
  fore=vec3(.117*hook+.208*catchRim-.126*slide+.116*pull-.053*press+.027*breathe+.1*raise,
            .038*hook+.268*catchRim+.074*pull+.052*raise,
            .084*hook+.156*catchRim-.072*slide+.109*pull-.061*press+.015*breathe);
  middle=vec3(-.11*hook+.139*tip+.037*pull-.103*slip,.038*slip,
              -.052*hook+.068*pull+.047*slip-.053*slide);
  ring=vec3(-.057*tip+.092*slip-.094*press+.012*breathe,.023*tip+.061*press,
            -.092*tip-.037*slip+.011*breathe);
  little=vec3(.114*tip+.12*rock+.103*slip-.045*press+.025*breathe,.108*tip+.143*rock+.081*slip+.047*raise,
              -.097*tip-.09*rock-.074*slip-.056*press-.031*breathe);
}
uniform vec4 expression[3],attention[3];
// A strip from the sternum to behind the ear and a shorter,
 // wider head from the clavicle. Keep their ends attached as the jaw
 // comes down; change their tension with rotation and lateral tilt.
 vec4 cervical(vec3 p,vec2 pose){
   float h=clamp((p.y-6.45)/2.31,.0,1.);
   float theta=atan(abs(p.x),p.z-.327);
   float twist=pose.y*sign(p.x);
   float down=smoothstep(.135,.469,pose.x);
   float lift=clamp(.41-.82*twist+.24*(1.-down),.111,.926);
   float path=.33+1.086*h+.216*h*h+twist*.26*sin(3.14*h);
   float cord=theta-path;
   float branch=theta-(.934+.683*h-.043*down);
   float taut=exp(-21.6*cord*cord);
   float broad=exp(-11.2*branch*branch);
   float high=smoothstep(6.42,7.21,p.y)*(1.-smoothstep(8.383,8.968,p.y));
   float stretch=(taut+(.846-.524*h)*broad)*high*(.49+.71*lift);
   float slope=(34.*cord*taut+(17.-10.*h)*branch*broad)*high*(.49+.71*lift);
   float crease=p.y-7.353+.143*sin(2.11*theta)+.103*theta+.123*twist+.037*down;
   float fold=down*exp(-216.*crease*crease)*smoothstep(.361,1.147,theta)*(1.-smoothstep(1.483,2.36,theta));
   return vec4(stretch,slope,fold,crease);
 }
vec2 eyeLocal(vec2 chart,float s){
  vec2 at=vec2(chart.x,1.-chart.y)*vec2(1536,1024);
  bool left=at.x<(s<-.5?347.:s>.5?1195.:768.);
  vec2 eye=s<-.5?(left?vec2(321.,257.):vec2(373.,251.)):
           s>.5?(left?vec2(1177.,270.):vec2(1231.,271.)):
           (left?vec2(720.,263.):vec2(818.,263.));
  float width=(s<-.5&&!left||s>.5&&left)?12.:22.;
  vec2 q=(at-eye)/vec2(width,s==0.?5.3:8.4);
  q.y+=.42*q.x*q.x;
  return q;
}
`;
const vertex =
  lids +
  drapeVertex +
  `
attribute vec4 joint;
attribute vec4 sheet;
uniform vec4 cup,grip,surface,ceramic,handTurn;
vec3 twist(vec4 q,vec3 p){
  return p+2.*cross(q.xyz,cross(q.xyz,p)+q.w*p);
}

uniform vec3 present,locks[7];
uniform vec4 nape;
uniform vec4 sight[3];
uniform vec4 ribs[3],spine[3],section[48],support,relaxed[69],wristCloth;
varying vec3 bind;
varying vec2 stress;
uniform vec4 lean;
varying vec2 cloth;
varying vec4 card;
varying vec3 world,n;
// Material and seat IDs are discrete. Perspective interpolation can
// put fragments of a cup in the shirt branch on software drivers.
flat varying vec2 article;
varying vec2 region;
varying float cavity;
vec3 rotate(vec3 v,vec3 a,float t){
  return v*cos(t)+cross(a,v)*sin(t)+a*dot(a,v)*(1.-cos(t));
}
float gesture(float t,float a,float b,float c,float d){
  return smoothstep(a,b,t)*(1.-smoothstep(c,d,t));
}
void main(){
  float s=joint.x;
  float seated=s<-.5?present.x:s>.5?present.z:present.y;
  float arm=joint.z,part=joint.y;
  bool sleeve=part>1.5&&part<3.5;
  bool propped=(sleeve&&arm>.5&&s<-.5)||part>=10.;
  float lifting=step(abs(s-(lean.x-2.)),.1)*lean.z;
  if(seated<.5||(part==3.&&arm*lean.y<.0&&lifting>.035)){
     gl_Position=vec4(0.,0.,2.,1.);
     return;
  }
  vec4 effort=ribs[int(s+1.)],yaw=spine[int(s+1.)];
  float breathing=effort.x,settle=effort.y,shift=effort.z,load=effort.w;
  float forward=yaw.x,rotateTorso=yaw.y;
  float t=mod(tick*(1.+s*.142)+4.*(s+1.),13.2);
  float clock=mod(tick,19.8);
  float lag=sin(3.6*tick+4.6*s+.9)*.095*abs(load);
  vec3 p=position;
  vec3 x=vec3(1,0,0),y=vec3(0,1,0),z=vec3(0,0,1);
  vec3 N=normal;
  bind=position;
  stress=vec2(0.);
  cavity=1.;
  if(part<3.5||part>4.5){
    if(part<.5||part==5.){
      float lung=smoothstep(-4.,.95,p.y)*(1.-smoothstep(4.,7.7,p.y));
      p.z+=.046*lung*p.z*breathing;
      p.x+=.014*lung*p.x*breathing;
      p.y+=.08*smoothstep(-4.,4.,p.y)*breathing;
      p.y+=.134*settle*p.x*smoothstep(-3.,5.,p.y);
      // Slack gathers in ridges at the waistband and under a rising
      // shoulder. The cloth normals and occlusion follow these folds.
      float hug=load*clamp(.215*p.x+.12,-1.,1.);
      float waist=1.-smoothstep(.1,3.74,abs(p.y-1.9));
      float seam=p.y-.27*p.x*load-.51*sin(.87*p.x+.2*p.z)+.27*p.z;
      float trap=seam-1.9+.82*hug+.29*breathing-.15*lag;
      float gather=exp(-2.4*trap*trap)-.75*exp(-7.*(trap-.7)*(trap-.7));
      // One shoulder lowers as its opposite elbow rises. The panel on
      // the compressed side piles up and the other side pulls straight.
      float breadth=waist*abs(load)*(.57+.43*clamp(-hug,-1.,1.));
      p+=N*(.32*gather*breadth);
      N.y+=breadth*1.19*(1.-2.*smoothstep(.34,.73,trap))*gather;
      p.y+=waist*.217*hug;
      p.z+=.31*lung*load+.19*lung*hug;
      float pull=(shift-.6*settle)*(.29*p.x+.19)+lifting*lean.y*.91+.83*hug+.24*load;
      float slack=lung*(.54+.31*abs(pull)+.19*abs(p.x))+.19;
      float arc=sin(p.x*.93+s*2.1+pull+.46*breathing);
      float ridge=3.27*p.y+1.43*arc+.71*p.x+pull*1.39+sin(p.y*1.31+.32*p.z);
      float second=4.65*p.x+1.11*p.y+.31*breathing+pull*.63;
      float amount=(.465-.34*smoothstep(1.8,4.8,p.y));
      float fold=(.104*sin(ridge)+.032*sin(2.*ridge+1.3))*amount;
      float fall=cos(second);
      fold+=.038*fall*(1.-.81*amount);
      float pressure=.7*pull+.33*breathing;
      p+=N*slack*fold;
      p.y+=.16*lung*pressure;
      p.x+=.105*lung*pressure*clamp(1.7*p.x,-1.,1.);
      p.y+=.14*shift*lung*p.x;
      p.z+=.19*lung*shift;
      // A soft fold can travel as the rib cage rotates while cloth at
      // the waistband remains pinned under the seated player's weight.
      // Hold the lower edge against the lap as a shoulder turns.
      float hem=smoothstep(-3.2,.9,p.y);
      stress=vec2(pull*lung,hem);
      float torsion=.126*(shift-.7*settle)*hem+.027*breathing*lung;
      p=rotate(p,y,torsion);
      N=rotate(N,y,torsion);
      float rib=3.8*p.y+1.61*sin(p.x*1.26+.8*s+.61*breathing)+.97*p.x+.77*sin(p.z+.73*tick);
      float crease=sin(rib)*lung*(.44+.35*abs(pressure));
      p+=N*.095*crease;
      N.y-=.39*cos(rib)*lung*(.42+.7*abs(pressure));
      cavity*=1.+.199*crease;
      N.y-=.34*slack*amount*(cos(ridge)+.57*cos(2.*ridge+1.3));
      N.x+=.17*sin(second)*slack*(1.-amount);
      cavity*=clamp(1.+slack*fold*1.51+.31*breadth*gather,.58,1.52);
      // The raised elbow tugs on the armhole and sends a diagonal
      // ridge towards the zip. Keep the far panel and the hem pinned.
      float armhole=position.x*sign(load);
      float snatch=smoothstep(-.4,3.2,armhole)*abs(load);
      float anchor=smoothstep(-1.6,2.9,position.y)*(1.-smoothstep(5.29,7.19,position.y));
      float bias=snatch*anchor;
      float cut=position.y-.49*armhole-2.23+.59*lag+.47*snatch+.13*breathing;
      float hill=exp(-8.2*cut*cut);
      float trough=exp(-12.3*(cut+.41)*(cut+.41));
      float seamLight=(hill-.87*trough)*bias;
      p.z+=.164*seamLight;
      p.y+=.72*bias+.162*seamLight;
      // Compression ripples from the moving shoulder blade. The ridges
      // taper out where the shirt is tucked under the waistband.
      float sway=gesture(clock,1.95,2.65,3.04,4.56);
      float grasp=s==0.?sway:s>.5?.79*gesture(clock,2.14,2.49,2.78,3.6):.0;
      float pin=smoothstep(-1.91,2.43,-position.x)*anchor*grasp;
      float pullLine=position.y+position.x*.48-1.74-.82*grasp;
      float layer=exp(-1.27*pullLine*pullLine);
      float ridgeArc=4.87*pullLine+.477*position.x+.79*position.z;
      float pullHeight=.165*cos(ridgeArc)+.058*sin(1.94*ridgeArc);
      p.z+=pin*(.374+pullHeight*layer);
      p.y+=pin*.72;
      p.x+=pin*(.192*position.x-.186);
      N.y+=pin*layer*(.831*sin(ridgeArc)-.46*cos(1.94*ridgeArc));
      cavity*=1.+pin*pullHeight*layer;
      if(!sleeve&&s>.5){
        // Knit rolls up at the bottom as the forearm brushes the hem.
        p.y+=.354*waist*grasp;
        float ribSide=smoothstep(-3.82,1.52,position.x)*smoothstep(-1.1,1.63,position.z);
        float shrug=gesture(clock,1.91,2.51,2.87,3.65);
        float neckLine=smoothstep(4.67,6.8,position.y);
        float squeeze=settle*.37-.5*shift+.29*breathing+.615*shrug;
        float slack=position.y-2.65+1.33*squeeze+.35*position.x+.26*sin(position.x*1.61);
        float arc=4.61*slack-.67*position.z;
        float roll=exp(-.326*slack*slack)*ribSide;
        float height=.146*cos(arc)+.075*cos(1.94*arc-.43);
        // The knit catches on the seat at the waist and on the
        // bent elbow at the side. Buckling propagates diagonally.
        p.z+=roll*height-.12*neckLine*shrug;
        p.y+=roll*.32*squeeze+neckLine*(.18*shrug-.11*shift)*clamp(.61*position.x,-1.,1.);
        p.x+=.163*roll*squeeze;
        // A handful of diagonal ridges meet at the bent arm. The
        // tension travels away from the elbow as it moves underneath.
        float receive=gesture(clock,1.11,1.728,1.94,2.91)-.73*gesture(clock,2.48,2.877,3.313,4.34);
        float clothFace=smoothstep(.21,1.57,position.z);
        float lap=clothFace*(1.-smoothstep(1.66,4.42,abs(position.y-1.44)));
        float creaseLine=position.y-.463*position.x-1.078+.817*receive+.267*breathing;
        float channel=exp(-2.741*creaseLine*creaseLine);
        float crest2=exp(-6.02*(creaseLine-.685)*(creaseLine-.685));
        float extend=lap*smoothstep(-2.97,1.57,position.x);
        p.z+=extend*(.164*crest2-.233*channel);
        p.y+=extend*(.308*receive+.112*channel);
        p.x+=.174*extend*receive;
        N.y+=extend*(.91*crest2*(creaseLine-.685)-1.38*channel*creaseLine);
        cavity*=1.+extend*(.197*crest2-.289*channel);
        stress.x+=extend*.94*receive;
        N.y+=roll*(.75*sin(arc)+.66*sin(1.94*arc-.43));
        cavity*=1.+1.69*roll*height;
        stress.x+=shrug*roll;
        // The ribbed band compresses on the same side as a shrug.
        // Pin the front centre so it cannot ride up with both shoulders.
        vec4 yoke=samplePanel(s,vec2(position.x*1.81,4.86));
        float sideBand=clamp(position.x*.531,-1.,1.);
        float loose=smoothstep(4.17,6.43,position.y);
        float tuck=(.241*shift-.286*shrug+.169*breathing)*sideBand;
        float chord=atan(position.x,position.z-.63);
        float stitch=sin(6.33*chord+1.19*yoke.w+.49*breathing);
        p.y+=loose*(tuck+.317*yoke.y+.065*stitch);
        p.x-=loose*(.128*yoke.x+.087*tuck);
        p.z+=loose*(.156*tuck+.119*yoke.z+.042*stitch);
        N.y+=loose*.186*stitch;
        cavity*=1.+loose*(.1*stitch-.183*tuck);
        float bias=1.-smoothstep(1.29,3.84,abs(position.x));
        float groove=position.y-5.711+.26*position.x+.57*tuck;
        float crest=sin(5.11*groove);
        float rollEdge=exp(-1.39*groove*groove)*bias*smoothstep(.032,1.98,position.z);
        p.z+=.147*rollEdge*crest;
        N.y-=.69*rollEdge*cos(5.11*groove);
        cavity*=1.+.201*rollEdge*crest;
      }
      p.x+=sign(load)*.412*bias;
      N.y+=(2.11*cut*hill-2.71*(cut+.41)*trough)*bias;
      cavity*=1.+.31*seamLight;
      // The shirt is pulled towards the propped elbow. When the
      // wrist lets go the tension relaxes back into a fold at the hem.
      if(s<-.5){
         float armSide=smoothstep(-1.7,3.86,position.x)*anchor;
         float tension=armSide*(1.-support.y+.38*support.z);
         float reaching=gesture(mod(tick,37.41),.651,1.384,1.753,2.319);
         float panel=armSide*smoothstep(.017,4.8,position.y);
         p.z+=panel*(.41*reaching-.277*relaxHand.y);
         p.x+=panel*(.199*reaching-.279*relaxHand.z);
         p.y-=panel*.374*reaching;
         p.z+=panel*.14*sin(3.9*position.y+.951*position.x-2.874*reaching);
         N.y-=panel*.29*cos(3.9*position.y+.951*position.x-2.874*reaching);
         float crease=position.y-.62*position.x-1.86-.63*support.y+.12*breathing;
         float ridge=cos(5.69*crease+.54*sin(1.52*position.x));
         float weight=exp(-.52*crease*crease)*armSide;
         p.y+=.46*tension+.16*weight*ridge;
         p.z+=.25*tension+.217*weight*ridge;
         N.y+=.94*weight*sin(5.69*crease);
         cavity*=1.+.37*weight*ridge;
         stress.x+=.59*tension;
         // The placket falls as the elbow comes down. A fold gathers
         // first at the waistband, then under the arm nearer the lens.
         float chest=smoothstep(.173,1.86,position.z);
         float side=1.-smoothstep(-3.86,.71,position.x);
         float pinned=chest*smoothstep(-2.83,-.51,position.y)*(1.-smoothstep(4.18,6.41,position.y));
         float drop=gesture(mod(tick,37.41),1.066,2.115,2.521,3.674);
         float creaseA=position.y-.415*position.x-1.02-.691*load+.38*shift-.472*drop;
         float creaseB=position.y+.214*position.x-.22-1.26*load+.281*breathing+.137*lag;
         float crestA=exp(-3.282*creaseA*creaseA);
         float crestB=exp(-6.19*creaseB*creaseB);
         float valley=exp(-7.061*(creaseB+.536)*(creaseB+.536));
         float gathered=pinned*side*(.53+.56*drop+.719*relaxHand.z);
         p.z+=gathered*(.193*crestA+.182*crestB-.112*valley);
         p.y-=pinned*(.269*relaxHand.z-.073*crestA+.123*shift);
         p.x+=gathered*.22*crestA;
         N.y+=gathered*(1.16*crestA*creaseA+2.12*crestB*creaseB-1.43*valley*(creaseB+.536));
         cavity*=1.+gathered*(.242*crestB-.417*valley+.114*crestA);
      }
      if(part<.5){
         vec4 panel=samplePanel(s,position.xy);
         float frontal=smoothstep(-1.83,1.68,position.z);
         float anchor=frontal*smoothstep(-2.73,-.36,position.y)*(1.-smoothstep(4.72,6.19,position.y));
         // A diagonal crease grows from the pinned seam where slack
         // piles up. It travels across the bias, not with the placket.
         float pull=position.y-.58*abs(position.x)-.62-.36*panel.x-.93*panel.y;
         float fold=5.42*pull+1.14*sin(position.x*1.42+.37*position.z)+1.52*panel.w;
         float width=1.-smoothstep(.34,2.47,abs(pull));
         float pinch=width*(.43+.53*panel.w);
         float tucks=anchor*pinch;
         float roll=sin(fold)+.41*sin(1.88*fold-.41);
         float slope=cos(fold)+.77*cos(1.88*fold-.41);
         p+=anchor*panel.xyz+N*tucks*.159*roll;
         p.y+=.115*tucks*roll;
         N.y-=.82*tucks*slope;
         N.x+=.42*tucks*slope*sign(position.x);
         cavity*=1.+.22*tucks*roll;
         stress.x+=anchor*(1.51*panel.w+panel.z);
      }
      float neckBand=smoothstep(5.,6.7,position.y);
      if(s<-.5){
        if(part==5.){
           float edge=smoothstep(.32,.89,sheet.y);
           float tip=edge*smoothstep(.39,.98,sheet.x);
           // The near collar point tips up as the shoulder slides
           // back. The far leaf is held by the seam near the scapula.
           float bend=gesture(mod(tick,37.41),1.763,2.525,2.963,4.133);
           float under=1.-smoothstep(-1.64,.291,position.x);
           float fold=bend*under*edge;
           p.z-=.172*fold;
           p.y+=fold*(.236-.136*sheet.x);
           p.x+=.19*tip*bend;
           N.z+=.53*fold;
           cavity*=1.-.213*fold;
           float slide=gesture(mod(tick,37.41),2.665,3.084,3.434,4.975);
           float angle=(.078*bend-.056*slide)*smoothstep(.09,.54,sheet.x)*edge;
           vec3 hinge=vec3(1.431*arm,7.34,.26);
           p=hinge+rotate(p-hinge,x,angle);
           N=rotate(N,x,angle);
           float drift=.18*breathing+.27*load+.15*shift+.43*(1.-support.y)*arm;
           p.y+=tip*drift*.39-.12*tip*support.z;
           p.x+=tip*drift*.118*arm;
           p.z+=tip*(.067*drift+.106*support.z*arm+.072);
           // The end of each leaf rests on the yoke. Only the roll
           // above it moves freely when the shoulder drops away.
           float seam=sheet.x;
           float outer=smoothstep(.18,.936,sheet.y);
           float attach=outer*smoothstep(.324,.913,seam);
           float depth=2.216-.057*position.x*position.x;
           float front=.083*breathing+.109*load+.063*shift;
           float ease=.039*sin(7.3*seam+1.74*bend);
           float top=position.y-.137*outer+.141*shift*position.x;
           p.y=mix(p.y,top+.027*bend+.081*slide+.054*drift,.89*attach);
           p.z=mix(p.z,depth+front+ease+.091*(1.-outer),attach*.89);
           p.x=mix(p.x,position.x+.106*shift+.042*slide,.69*attach);
           N.z+=attach*.432;
           float returnFold=smoothstep(.57,.96,seam)*smoothstep(.23,.639,sheet.y);
           p.y-=.188*returnFold;
           p.z-=returnFold*(arm>.5?.32:.094);
           cavity*=1.-.313*attach;
        }
      }
      if(s>.5){
         // The ribbed neck is sewn to the yoke. The weight of the
         // sweater gathers the front panel where it meets the lap.
         float hem=part==5.?sheet.x:0.;
         float band=part==5.?1.-.27*hem:smoothstep(4.19,6.74,position.y);
         float ease=.39+.08*band;
         p=mix(position,p,ease);
         N=normalize(mix(normal,N,ease));
         cavity=mix(1.,cavity,.56);
         float shoulder=clamp(.29*position.x,-1.,1.);
         float shrug=.51*gesture(clock,1.713,2.481,2.829,3.91);
         float higher=shoulder*(.208*settle-.287*shrug+.064*breathing);
         p.y+=band*(higher+.107*breathing+.086*shift+.156*attention[2].z);
         p.x+=band*(.119*shift-.085*load);
         p.z+=band*(.07*breathing-.117*shrug*shoulder);
         // The ribbing catches on the nape before the shoulder
         // follows. Its front edge is free to drape under the chin.
         float peak=smoothstep(5.37,7.28,position.y);
         float rear=1.-smoothstep(.08,1.88,position.z);
         float tug=(nape.y-.683*nape.z)*band;
         float give=nape.z*band;
         float seam=position.y+.49*position.x-.947*position.z-5.25-.62*tug;
         float fold=exp(-2.53*seam*seam)*give;
         p.y+=peak*(.437*tug-.293*give*shoulder+.137*rear*give-.113*nape.w);
         p.x-=peak*.253*tug;
         p.z+=peak*(.222*give-.389*tug)-.097*fold;
         p.y+=.108*fold;
         N.z+=.243*tug*rear;
         N.y+=.497*seam*fold;
         cavity*=1.-.187*fold;
         // The knit is pinned where the back of the neck meets
         // the opening, with slack over the near clavicle.
         if(part==5.){
           // A soft rim rolls inwards below the jaw and catches
           // unevenly at the back of the neck when the head turns.
           float a=atan(position.x,position.z-.63);
           // The hem below the chin yields as it comes back down.
           // The near shoulder stays planted, so the new crease dies
           // out at the side seam rather than moving the whole neck.
           float frontRib=smoothstep(.36,1.8,position.z);
           float tuck=frontRib*(.56*nape.w+.44*nape.z)*peak;
           float valley=position.y-6.827+.32*sin(a-.4)-.195*tuck;
           float seamFold=exp(-19.2*valley*valley)*tuck;
           p.y-=.217*tuck;
           p.z+=.176*tuck-.219*seamFold-hem*frontRib*(.058+.27*give);
           cavity*=1.-.25*seamFold;
           N.y-=3.6*valley*seamFold;
           float local=smoothstep(6.52,7.33,position.y+.26*cos(a));
           float slack=sin(3.*a-.57+.74*tug)+.37*cos(6.*a+.62*give);
           float depth=.056+.067*slack+.013*max(.0,cos(a+.41));
           p.xz-=vec2(sin(a),cos(a))*depth*local;
           p.y+=local*(.087*slack+.106*cos(a-.47)+.176*tug);
           float edge=cos(a+.24);
           p.z+=local*(.109+.193*edge+.214*tug-.107*give);
           p.y+=local*(.089*edge+.151*give*edge);
           // The weight of the chin folds down the near quarter of
           // the roll. Leave a small hollow under the jaw as it rises,
           // with the inside of the doubled rib in soft shadow.
           float quarter=exp(-2.67*(a-.646)*(a-.646));
           float chinLoad=clamp(.56+.34*nape.w+.33*nape.z-.29*tug,.12,1.);
           float notch=local*quarter*(.068+.164*chinLoad);
           p.y-=notch;
           p.x+=.26*notch;
           p.z+=.37*notch;
           N.x-=1.2*(a-.646)*notch;
           float underJaw=local*(.51*quarter+.49*frontRib);
           cavity*=1.-(.181+.292*chinLoad)*underJaw;
           cavity*=1.-.396*local*smoothstep(.03,.72,-dot(N.xz,vec2(sin(a),cos(a))));
           N.y+=.18*slack*local;
           cavity*=1.-.193*local*(1.-cos(a));
         }
         if(part<.5){
           float front=smoothstep(-.08,2.41,position.z);
           float draw=front*exp(-.21*(position.y-3.36)*(position.y-3.36));
           float foldLine=position.y-.516*position.x-2.61+.846*nape.z-.437*nape.y;
           float rumple=exp(-1.65*foldLine*foldLine);
           p.z+=draw*(.336*rumple+.128*nape.y);
           p.y+=draw*(.482*nape.y-.668*nape.z);
           cavity*=1.+draw*.217*rumple;
           N.y+=draw*1.92*foldLine*rumple;
           // The openwork panel lags behind the lifted shoulder.
           // Shorten and shade the inner fold as the arm falls.
           float acrossChest=position.y+.63*position.x-4.82-.355*shift+.24*tug;
           float tucks=draw*exp(-.87*acrossChest*acrossChest);
           float pullAcross=.39*breathing+.74*shrug-.79*tug+.34*settle;
           float foldAngle=5.37*acrossChest-2.37*pullAcross+.7*sin(position.x*2.);
           float relief=tucks*(.48+.34*pullAcross);
           p.z+=.241*relief*cos(foldAngle);
           p.y-=.247*tucks*pullAcross;
           N.y+=.81*relief*sin(foldAngle);
           N.x+=.37*relief*sin(foldAngle);
           cavity*=1.+.26*relief*cos(foldAngle);
         }
         float gather=peak*(1.-smoothstep(-.1,1.7,position.z));
         float roll=position.y+.044*position.z-.36*position.x-6.75+.71*tug;
         float flute=give*exp(-6.27*roll*roll);
         p.y+=gather*(.163*give-.116*tug)+.187*flute;
         p.z+=.156*gather-.144*flute;
         N.y+=flute*1.46*roll;
         cavity*=1.-.249*flute;
         if(part<.5){
            vec4 f=samplePanel(s,position.xy);
            float lap=(1.-smoothstep(1.43,4.52,abs(position.y-.244)))*smoothstep(-1.1,1.41,position.z);
            float diagonal=position.y+.38*position.x+.5*sin(1.42*position.x+f.z);
            float gather=diagonal-.484-.61*f.y-.381*f.w-.23*shrug;
            float wave=3.89*gather+.56*sin(.81*diagonal+.47*position.z);
            float arc=cos(wave)-.37*sin(wave*1.88);
            float ridge=sin(wave)+.69*cos(wave*1.88);
            float amplitude=(.443+.24*shift+.217*shrug+.26*f.w)*lap;
            p+=N*arc*.21*amplitude;
            N.y+=.76*ridge*amplitude;
            N.x+=.29*ridge*amplitude;
            cavity*=1.+.19*arc*amplitude;
            p.z+=.132*lap-.091*lung*breathing;
            p.y+=.155*lap*shrug;
         }
      }
      if(part<.5&&abs(s)>.5) {
        // Follow the motion of the pinned cloth panel rather than
        // dragging photographed folds over the torso. Gather towards
        // the sleeve along the bias. Fade towards the collar seam.
        vec4 q=samplePanel(s,position.xy);
        float nearby=smoothstep(-.81,3.04,s*position.x);
        float face=smoothstep(-1.3,1.322,position.z);
        float attachment=face*smoothstep(-2.671,-.36,position.y)*(1.-smoothstep(5.036,6.789,position.y));
        float pressure=clamp(.454*q.w+.179*abs(q.y),-.22,.58);
        float crest=position.y-.389*position.x*s-2.14+.414*sin(1.138*position.x+.224*position.z);
        float line=crest-.857*q.y+.318*q.x;
        float wave=4.116*line+.71*sin(1.48*line+.628*position.x);
        float ridge=sin(wave)-.368*cos(2.11*wave);
        float slope=cos(wave)+.778*sin(2.11*wave);
        float gain=attachment*(.055+max(-.038,.147*pressure))*(.4+.94*nearby);
        p+=q.xyz*(attachment*(s>.5?.944:.664));
        p+=N*gain*ridge;
        N.y-=gain*3.714*slope;
        cavity*=1.+1.61*gain*ridge;
        stress.x+=attachment*(.73*q.w+.44*q.z);
      }
      p.x-=neckBand*.18*load;
      p.y+=neckBand*.056*load*p.x;
      p.z+=lifting*.28*max(0.,-lean.y*p.x*.24);
      p.y+=lifting*.5*max(0.,-lean.y*p.x*.22)*smoothstep(-3.,5.,p.y);
    }else if(part<1.5||part>5.5||propped){
      vec3 neck=vec3(0,7.68,.64);
      float aim=-.117*cos(1.52*tick+s*2.)+.158*gesture(t,.77,1.17,1.97,2.35)-.19*gesture(t,5.2,5.78,7.21,7.6);
      vec4 look=attention[int(s+1.)];
      if(s<-.5)aim*=.58;
      aim+=look.y*(s>.5?-.142:s<-.5?.184:-.147);
      float dip=.274+.076*abs(s)+.052*sin(1.32*tick+s*.47)+.066*gesture(t,4.6,5.,5.21,5.62)+.12*lifting;
      dip-=look.y*.182;
      if(s>.5)dip+=.096*look.y-.044*nape.x+.069*nape.w;
      vec4 target=sight[int(s+1.)];
      float engaged=target.z;
      // Compensate for torso pitch instead of counting a forward
      // lean twice. The far player now follows the side of the wall
      // from which the visible tile is being lifted.
      aim=mix(aim,clamp(target.x-rotateTorso,-.46,.46),engaged);
      dip=mix(dip,clamp(target.y-forward,-.057,.53),engaged);
      if(s<-.5){
        dip=mix(dip,grip.z,grip.w);
        aim=mix(aim,grip.y,grip.w);
      }
      if(s>.5&&part==8.&&joint.z>1.){
        float free=smoothstep(1.47,1.7,joint.z);
        float edge=smoothstep(1.41,2.419,-position.z);
        vec3 offset=mix(locks[1],locks[2],.739);
        // Hair tied behind the neck responds after the head turns.
        // Anchor it at the elastic, with most motion at the tips.
        vec3 follow=mix(locks[2],locks[4],.42);
        float swing=.117*follow.z+.101*(nape.y-nape.x)+.032*nape.w;
        vec3 tie=vec3(0.,8.78,-1.529);
        p=tie+rotate(p-tie,x,swing*edge);
        N=rotate(N,x,swing*edge);
        p+=offset*(.532*edge+.107*free)+follow*.34*edge;
        p.z+=edge*.176*(nape.x-nape.z);
        p.y+=edge*(.19*(nape.y-look.y)+.053*nape.w);
        p.y+=offset.z*.311+.076*edge*look.z+.03*free*sin(4.8*tick+8.7*uv.x);
        p.x-=.082*look.y*edge;
      }else if(s>.5&&(part>=7.||part==1.)){
        // Transport the motion of the underlying locks, with separate
        // strand tips toward the rim. The parting stays on the scalp.
        float bob=smoothstep(1.19,1.77,abs(p.x));
        float ear=1.-smoothstep(8.17,9.4,p.y);
        float ends=(1.-smoothstep(7.46,10.08,p.y))*(1.-smoothstep(.55,1.46,p.z));
        ends=max(ends,bob*ear*(1.-smoothstep(1.32,1.73,p.z)));
        float u=part==8.?uv.x:clamp((atan(position.z-.18,position.x)+2.72)/3.13,.0,1.);
        float k=clamp(u*6.,.0,5.999);
        int i=int(k);
        vec3 sway=mix(locks[i],locks[i+1],fract(k));
        float tip=part>=8.?1.-uv.y:ends;
        float weight=part>=8.?tip*tip*(.712+.294*joint.z):.43*tip;
        if(part==9.){
           // Long sections at the temples slip over the ear. As a
           // head turn ends, these continue forward, then relax.
           float fine=joint.z;
           float lag=(.58-.36*uv.x)*tip*tip;
           float flutter=sin(4.77*tick-3.6*tip+fine*1.69);
           vec3 outer=mix(locks[5],locks[6],fine);
           p.z+=lag*(outer.z*.81-.083*look.y+.049*flutter+.071*look.w);
           p.y+=lag*(.14*length(outer)+.066*flutter);
           p.x+=lag*(outer.x*.54+.035+.041*flutter);
        }
        float flow=sin(12.*u+tick*3.17);
        float drift=weight*(.023+.022*flow+.172*length(sway));
        // Gravity holds the ends down while the jaw tilts up. The
        // unlocked part can slip out over the collar as the bob swings.
        float lengthwise=part>=8.?tip*tip:ends;
        float spread=.82+.27*sin(u*27.13);
        p+=sway*weight*spread;
        p.z+=lengthwise*(.91*(dip-.318)+.419*aim+.041*flow);
        p.y+=lengthwise*.104*look.z;
        // Short hairs tucked behind the ear move with it, longer
        // strands at the nape slide over the raised collar.
        if(part==8.){
           float rim=tip*tip*smoothstep(.029,.397,joint.z);
           float air=sin(5.*tick-u*7.41+joint.z*5.);
           float loose=smoothstep(.26,.63,joint.z);
           float trail=dot(sway,vec3(.368,.374,.84));
           float comb=sin(u*72.4-1.44*tip+3.51*joint.z);
           p.x+=rim*(.046*air+.082*sway.x+.043*comb);
           p.z+=rim*(.082*comb*loose+.48*trail+.039*look.w*loose);
           p.y+=rim*(.037*comb-.047*loose);
           p.z+=rim*(.281*locks[5].z+.036*air);
           p.y+=rim*(.129*abs(sway.z)+.024*air);
        }
        p.y-=lengthwise*.096*abs(aim);
        if(part>=8.){
           float low=1.-smoothstep(7.08,7.969,p.y);
           vec2 direction=normalize(p.xz-vec2(.0,.417));
           float reach=max(0.,1.506-length(p.xz-vec2(.0,.417)));
           p.xz+=direction*low*reach;
        }
        p.y+=weight*(.048*look.y+.046*flow+.19*length(sway));
        p.x+=drift*sin(4.31*tick-7.93*u);
        p.z+=drift*cos(2.85*tick+5.23*u)+.067*weight*look.w;
        N+=sway*weight*.63;
      }
      if(part==7.){
        // The ends lag slightly as the head turns.
        float tip=1.-uv.y;
        p.x+=.033*tip*tip*sin(tick*3.1+7.*joint.z+aim);
        p.z+=.046*tip*tip*sin(tick*1.71+joint.z*5.7+dip);
      }
      if(part==6.||(part==1.&&p.y<9.03&&p.z<1.43)){
        // Fan the neck into the top of the shoulder. The rear curve
        // flexes below the hairline and hollows behind the mastoid.
        float lower=1.-smoothstep(6.83,8.39,p.y);
        float back=1.-smoothstep(-.57,.382,p.z);
        if(s<-.5){
          float contour=(position.y-7.734)*1.112;
          p.z+=back*.176*exp(-contour*contour);
          p.z-=back*.084*exp(-2.54*(contour+.67)*(contour+.67));
        }
        float recess=smoothstep(7.,7.986,p.y)*(1.-smoothstep(8.06,8.92,p.y));
        float flex=dip-.28;
        float rear=back*(.54-.84*flex);
        p.z+=back*(.103*recess-(s>.5?.077:.449)*lower*lower)-.056*lower;
        p.x*=1.+(.06+.163*back)*lower*(s>.5?.31:1.);
        p.x+=aim*.28*recess;
        if(s>.5){
           // A soft hollow below the angle of the jaw, curved into
           // the shoulder on the side away from the camera.
           float mid=smoothstep(6.32,7.55,position.y)*(1.-smoothstep(7.68,8.72,position.y));
           p.x*=1.-.079*mid;
           p.z+=.078*mid*back-.112*mid*(1.-back);
           N.y+=.33*mid*(position.y-7.6);
        }
        N.y+=rear*(lower-.53*recess);
        if(s<-.5){
           float gulp=motion(mod(tick,37.41),.793,1.023,1.14,1.593);
           float bump=exp(-9.71*(position.y-7.116-.34*gulp)*(position.y-7.116-.34*gulp));
           float throat=smoothstep(.94,1.74,position.z);
           p.z+=throat*bump*(.038+.147*gulp);
           p.y+=throat*gulp*.158;
           float floor=smoothstep(6.21,7.42,position.y);
           float field=floor*(1.-smoothstep(8.15,8.8,position.y));
           float sinew=position.z-.27+.748*(position.y-8.1)-.24*aim;
           float line=exp(-12.*sinew*sinew)*field*smoothstep(.38,1.06,abs(position.x));
           p.x+=sign(position.x)*line*(.068+.143*abs(aim));
           p.z-=.028*line;
           N.z+=.95*line*sinew;
           float furrow=position.y-7.783+.195*position.z+.144*aim;
           float fold=exp(-58.*furrow*furrow)*field*back;
           p.z+=fold*(.049-.098*flex);
           N.y-=5.1*furrow*fold;
        }
      }
      if(s>.5&&(part==1.||part==6.)){
         stress=vec2(dip,aim);
         vec4 shape=cervical(position,stress);
         vec2 normalPlane=normalize(vec2(position.x,position.z-.327)+vec2(.0001));
         p.xz+=normalPlane*(.127*shape.x-.052*shape.z);
         if(part==6.) {
           // Rotate the upper attachment with the head. Only the
           // lowest section follows the collar.
           float up=smoothstep(6.51,8.406,position.y);
           float settle=gesture(clock,1.77,1.93,2.13,2.417)+.62*max(.0,nape.w);
           float throat=1.-smoothstep(.26,.912,abs(normal.x));
           p.z+=.087*settle*throat+.068*look.y*up;
           p.y+=.079*up*(look.y-.46*look.z)+.101*settle*(1.-up);
           float shoulder=1.-smoothstep(6.23,7.63,position.y);
           p.x*=1.+.076*shoulder;
           p.z+=.115*up-.146*(.465-up)*dip;
           p.z-=.121*shoulder;
           float bridge=smoothstep(6.5,7.32,position.y)*(1.-smoothstep(7.32,8.5,position.y));
           float beneath=smoothstep(-.15,.91,position.z);
           p.z+=.148*bridge*beneath;
           p.x*=1.+.076*bridge*beneath;
           N.y-=.212*beneath*bridge;
         }
      }
      if(s>.5&&part==1.){
        // Rotate the mandible about the hinge under the ear. A
        // restrained smile lifts the cheeks after the lips part.
        float jaw=(1.-smoothstep(7.99,8.71,position.y))*smoothstep(.49,1.87,position.z);
        float gap=.036*look.z+.032*(nape.x-nape.y)+.011*breathing+.027*nape.w;
        // Round the transition from the mandible to the soft throat
        // below the ear as she looks down.
        float underside=jaw*(1.-smoothstep(7.46,8.21,position.y));
        p.y-=.087*underside*(1.-smoothstep(.84,1.84,position.z));
        float chin=smoothstep(1.58,2.19,position.z)*(1.-smoothstep(8.08,8.54,position.y));
        p.y+=.045*chin;
        p.x*=1.+.116*chin;
        p.z-=.058*chin;
        N.y-=.184*underside;
        vec3 hinge=vec3(0.,8.92,.361);
        p=hinge+rotate(p-hinge,x,gap*jaw);
        N=rotate(N,x,gap*jaw);
        p.z+=jaw*.081*(nape.x-nape.z);
      }
      if(part==1.){
        vec4 mood=expression[int(s+1.)];
        vec2 lid=eyeLocal(sheet.xy,s);
        float cover=exp(-.64*dot(lid,lid));
        float lip=(1.-smoothstep(.42,.93,abs(position.y-(s<-.5?8.46:8.24))))*smoothstep(1.53,2.15,position.z);
        p.y-=.066*mood.x*cover+.053*mood.z*lip;
        p.z+=.032*mood.z*lip;
        p.x+=.021*mood.z*lip;
        if(s<-.5){
           vec2 diff=(position.xy-vec2(.0,8.391))*vec2(2.07,4.3);
           float pressure=exp(-dot(diff,diff))*smoothstep(1.92,2.69,position.z)*grip.w;
           p.z+=.028*pressure;
           p.y-=.054*pressure;
           N.y-=.39*pressure*diff.y;
           cavity-=.32*pressure;
           // Pursed lips release before the jaw settles. Take in the
           // cheek a little with the sip, then follow it with a swallow.
           float phase=mod(tick,37.41);
           float close=motion(phase,.187,.423,.49,.778);
           float relax=motion(phase,.543,.81,.87,1.337);
           float gulp=motion(phase,.814,1.11,1.184,1.572);
           float edge=exp(-10.*position.x*position.x);
           float pressLip=smoothstep(2.051,2.78,position.z)*edge;
           float mouth=position.y-8.501;
           float lower=1.-smoothstep(-.071,.049,mouth);
           float pucker=pressLip*exp(-14.*mouth*mouth);
           p.z+=.127*pucker*(grip.w+.27*close-.419*relax);
           p.x*=1.-.066*lip*grip.w;
           p.y+=lower*pressLip*(.063*close-.142*relax+.072*gulp);
           p.z+=gulp*.083*exp(-5.*(position.y-7.713)*(position.y-7.713));
           p.y+=.042*lip*grip.w;
           p.x*=1.-.057*lip*(grip.w+.35*relax);
           N.y+=pressLip*(close-.538*relax)*.281;
        }
        // Lift both mouth corners and the cheek as one continuous area.
        float sideLip=smoothstep(.094,.673,abs(position.x));
        p.y+=look.z*.091*lip*sideLip+.107*look.x*cover;
        p.z+=look.z*.068*exp(-3.3*pow(abs(position.y-8.72),2.))*sideLip;
        p.z-=look.z*.038*lip;
        p.x+=look.z*.046*lip*sign(position.x);
        p.y+=.036*look.x*exp(-.056*dot(lid,lid));
        // Brow and malar pad move independently of the jaw. Register
        // this deformation in face space, including the nasolabial fold.
        vec2 face=vec2(sheet.x,1.-sheet.y)*vec2(1536.,1024.);
        vec2 cheek=(face-(s>.5?vec2(1283.,315.):s<-.5?vec2(283.,307.):vec2(768.,321.)))/vec2(52.,58.);
        if(abs(s)<.5)cheek.x=abs(cheek.x)-1.21;
        float raised=look.z*exp(-dot(cheek,cheek));
        if(s==0.){
          // The near cheek gathers first. Close the lower lid a little
          // on that side before opening either corner of the mouth.
          float side=smoothstep(-.42,.42,position.x);
          float start=look.z*(1.-look.z);
          float halfSmile=start*(side-.46);
          raised*=(1.04+.37*side);
          p.y+=.134*halfSmile*lip+.123*raised*exp(-.24*dot(lid-vec2(.0,1.4),lid-vec2(.0,1.4)));
          p.x+=.076*halfSmile*lip*sign(position.x);
          p.z+=.107*halfSmile*lip;
        }
        vec2 brow=(lid+vec2(.0,3.84))*vec2(.61,.43);
        float above=(1.-.45*mood.x)*exp(-dot(brow,brow));
        p.y+=.114*raised+.045*above*(look.y-.44*look.z+.125*mood.y);
        p.x+=sign(position.x)*.064*raised;
        p.z+=.092*raised+.041*above*look.y;
        N.y+=.24*raised*cheek.y+.088*above*look.y;
        float laugh=smoothstep(.41,.94,look.z);
        float nose=smoothstep(1.66,2.44,position.z);
        float freeJaw=(1.-smoothstep(7.87,8.424,position.y))*nose;
        if(s>.5){
          // The lower teeth rotate with the jaw. Let the pad outside
          // the mouth bunch under the lower eyelid before it relaxes.
          float mandible=(1.-smoothstep(7.72,8.49,position.y))*smoothstep(.31,1.85,position.z);
          vec3 pivot=vec3(.0,8.795,.432);
          // One corner moves first in a restrained, closed-mouth
          // smile. Let the jaw settle later as the cheek releases.
          float late=nape.x-nape.y;
          float nearSide=smoothstep(-.671,.34,position.x);
          float asym=look.z*(1.-look.z)*(.24+nearSide);
          float tighten=smoothstep(.1,.68,look.z);
          p.y+=.127*asym*lip-.042*late*lip;
          p.x+=.052*asym*lip;
          p.z-=.097*asym*lip;
          float gape=(.049*laugh+.027*tighten-.033*mood.z+.024*late)*mandible;
          p=pivot+rotate(p-pivot,x,gape);
          N=rotate(N,x,gape);
          vec2 centre=(face-vec2(1261.,331.))/vec2(65.,61.);
          float pad=exp(-dot(centre,centre))*(look.z+.231*mood.z);
          // Lips meet first and gather on the cheek side. Keep
          // this small compared with the turn about the jaw hinge.
          float press=(mood.z*(1.-.756*look.z)-.076*late)*lip;
          p.z+=.132*press;
          p.y+=.096*press*(1.-2.*smoothstep(8.12,8.38,position.y));
          p.x-=.071*press*sideLip;
          float ridge=(face.x-1244.+.59*(face.y-323.))/18.;
          float crease=exp(-ridge*ridge)*pad;
          // The cheek rises towards the outside corner of the eye.
          // Narrow the eye from below without pulling up the brow.
          vec2 rim=(lid-vec2(.52,2.13))*vec2(.56,.375);
          float underEye=exp(-dot(rim,rim))*tighten*(1.-mood.x);
          p.x+=.136*pad-.052*crease+.028*underEye;
          p.y+=.14*pad+.041*laugh*sideLip*lip+.087*underEye;
          p.z+=.093*underEye;
          N.y+=.303*underEye*rim.y;
          cavity*=1.-.13*underEye*rim.y;
          p.z-=.131*pad+.067*laugh*sideLip*lip;
          N.y+=.31*pad*centre.y+.11*ridge*crease;
          cavity*=1.-.24*crease+.092*pad;
        }
        float open=s>.5?.029:.073+.043*sin(13.57*tick+.92*s);
        p.y-=freeJaw*open*laugh;
        p.z-=freeJaw*open*.579*laugh;
        float lowerLid=exp(-.24*dot(lid-vec2(.0,1.67),lid-vec2(.0,1.67)));
        p.y+=laugh*(.094*lowerLid+.109*raised-.039*above);
        p.x+=.046*sign(position.x)*laugh*lip;
        p.z+=.124*raised*laugh;
      }
      if(part==1.||part>=7.){
        vec3 axis=vec3(.0,7.68,.64);
        float incline=s*.046*look.y-.048*look.z+.021*look.z*sin(7.62*tick);
        p=axis+rotate(p-axis,z,incline*smoothstep(7.04,8.61,p.y));
        N=rotate(N,z,incline*smoothstep(7.04,8.61,p.y));
        aim+=.044*expression[int(s+1.)].y*(s<-.5?1.-grip.w:1.);
      }
      float hinge=part>=8.?smoothstep(6.66,8.34,p.y):propped?.74*smoothstep(4.08,8.17,p.y):smoothstep(6.89,8.12,p.y);
      if(s>.5){
         // Bending at the base of the neck moves the jaw on an arc,
         // leaving a small second rotation around the ear. Pin the
         // lower rings of the neck to the shoulder.
         float h=part==6.?smoothstep(6.28,8.615,position.y):hinge;
         float swivel=.087*(nape.y-look.y)-.022*nape.w;
         vec3 jointRoot=vec3(0.,6.614,.379);
         p=jointRoot+rotate(p-jointRoot,x,h*swivel);
         N=rotate(N,x,h*swivel);
         p.z+=h*(.205*(nape.x-nape.z)+.092*nape.w);
         p.x-=h*.227*nape.x;
         if(part==6.){
           float hollow=exp(-4.8*(position.y-7.85)*(position.y-7.85));
           float rear=1.-smoothstep(-.697,.18,position.z);
           p.z+=rear*(.116+.057*nape.x)*hollow;
           p.z+=rear*.162*(1.-h);
           p.x*=1.+.098*(1.-h)-.061*hollow;
           hinge=h*h;
         }
      }
      float pitch=propped?dip-.35:dip;
      p=neck+rotate(rotate(p-neck,x,pitch*hinge),y,aim*hinge);
      p.z+=.16*hinge;
      if(part==6.&&s>.5) {
         // Fit the insertion to the inside of the ribbed opening.
         // Preserve the sternomastoid above the seam and move the
         // lower rings with the garment near the shoulder.
         float pin=1.-smoothstep(6.69,7.929,position.y);
         vec2 centre=vec2(-.129*nape.y,.639+.203*nape.z-.153*nape.y);
         vec2 dir=p.xz-centre;
         float radius=length(dir);
         float inset=1.082-.077*smoothstep(6.419,7.58,position.y);
         p.xz-=dir*(pin*max(.0,1.-inset/max(radius,.01)));
      }
      N=rotate(rotate(N,x,pitch*hinge),y,aim*hinge);
      p.y+=.08*breathing*hinge;
      if(propped){
        float path=support.x;
        float flare=support.z;
        float flex=part==3.?1.:joint.w;
        if(part==3.||part>=10.){
          p=position;
          N=normal;
          if(part==11.){
            // Two short, crossing residual waves on the longer tilt.
            // Light sees the derivative, not only the average level.
            float a=6.37*p.x+4.06*p.z+37.54*tick;
            float b=3.08*p.x-6.58*p.z-31.1*tick;
            float small=min(.0136,surface.w*.105);
            p.y+=surface.z+dot(p.xz,surface.xy)+small*(sin(a)+.47*sin(b));
            vec2 slope=surface.xy+small*(cos(a)*vec2(6.37,4.06)+.47*cos(b)*vec2(3.08,-6.58));
            N=normalize(vec3(-slope.x,1.,-slope.y)+normal*.118);
          }else if(part==3.){
             vec3 indexMove,middleMove,ringMove,littleMove;
             adjustCup(indexMove,middleMove,ringMove,littleMove);
             float pad=smoothstep(.217,.692,sheet.y);
             float little=1.-smoothstep(-.334,-.284,sheet.x);
             float ring=1.-smoothstep(-.172,-.139,sheet.x);
             float middle=1.-smoothstep(-.026,.017,sheet.x);
             float thumb=smoothstep(.17,.241,sheet.x);
             vec3 shift=mix(mix(mix(indexMove,middleMove,middle),ringMove,ring),littleMove,little);
             float curve=smoothstep(.144,.647,sheet.y+.132*little)*(1.-thumb);
             float distal=smoothstep(.43,.751,sheet.y+.132*little);
             vec4 opening=relaxDigits();
             float rollOff=mix(mix(mix(opening.x,opening.y,middle),opening.z,ring),opening.w,little);
             float releaseThumb=motion(mod(tick,37.41),1.339,2.111,34.696,35.466);
             float open=mix(rollOff,releaseThumb,thumb);
             float loose=open*(1.-.576*relaxHand.z);
             float arc=curve*shift.x*(1.-open);
             // Pivot the heel of the palm below the knuckles.
             float hinge=1.-smoothstep(-.41,.193,sheet.y);
             p.y-=.377*hinge;
             N=rotate(N,z,-.21*hinge);
             p=rotate(p,y,arc);
             N=rotate(N,y,arc);
             float lift=curve*shift.y*(.12+.88*distal)*(1.-open);
             p.xz*=1.+lift;
             p.y+=curve*(shift.z+(.104*little-.044)*lift)*(1.-open);
             // Roll the fingertips off the cylinder one knuckle at a
             // time. The thumb opens against them on the far side.
             float opposition=smoothstep(.141,.282,sheet.x)*smoothstep(-.183,.151,sheet.y);
             // Anatomical hinges from the tips back to the palm. Moving
             // each pivot with its parent keeps the phalanx lengths.
             float finger=1.-thumb;
             float along=sheet.y+.138*little;
             // Uncurl the distal and base joints first. The middle
             // phalanges take most of the angular travel but arrive later.
             float outer=1.-middle;
             float tipAngle=(.216+.068*outer-.055*little)*smoothstep(.65,.802,along)*smoothstep(.0,.732,open);
             tipAngle+=.628*lift*smoothstep(.604,.791,along);
             float midAngle=(.525-.125*ring+.074*outer)*smoothstep(.43,.654,along)*smoothstep(.14,.941,open);
             float baseAngle=(.237-.052*little)*smoothstep(.149,.443,along)*smoothstep(.022,.838,open);
             float curl=smoothstep(.278,.973,relaxHand.y+.163*ring-.115*outer);
             // As the palm comes off the cup, the index clears the lip,
             // while the shorter fingers settle towards the palm earlier.
             float freePalm=smoothstep(.045,.837,relaxHand.y)*(1.-smoothstep(.084,.89,relaxHand.z));
             float bend=finger*(1.-curl*(.166+.231*middle+.188*ring+.093*little));
             float reach=freePalm*(.38*outer+.183*middle-.279*ring-.172*little);
             midAngle+=reach*smoothstep(.41,.623,along);
             baseAngle+=.41*reach*smoothstep(.163,.447,along);
             tipAngle-=freePalm*.126*smoothstep(.56,.77,along);
             vec3 hingeD=vec3(-1.065+.29*little,0.,.314+.213*little);
             vec3 hingeP=vec3(-.832+.263*little,0.,.836+.097*little);
             vec3 hingeM=vec3(-.107+.019*little,0.,1.172-.085*little);
             p=hingeD+rotate(p-hingeD,y,tipAngle*bend);
             p=hingeP+rotate(p-hingeP,y,midAngle*bend);
             p=hingeM+rotate(p-hingeM,y,baseAngle*bend);
             vec3 hingeT=vec3(.979,.984,-.659);
             vec3 thenar=vec3(1.249,1.057,.202);
             float fold=smoothstep(.185,.894,relaxHand.y);
             float tuck=smoothstep(.017,.73,relaxHand.z);
             float engage=smoothstep(.229,.361,sheet.y)*thumb;
             float clear=smoothstep(.36,.933,open)*(1.-smoothstep(.29,.91,relaxHand.z));
             // Tendon recoil begins only once the thumb is clear. The
             // distal joint folds in later than the base of the thumb.
             float adduct=smoothstep(.132,.682,relaxHand.y)*(1.-smoothstep(.211,.896,relaxHand.z));
             float distalThumb=smoothstep(.41,.87,relaxHand.y)*(1.-smoothstep(.16,.773,relaxHand.z));
             float thumbTip=engage*(-.386*loose+.23*fold-.12*tuck-.342*clear+.364*distalThumb);
             float abduction=(-.29*loose+.468*fold+.218*tuck+.539*adduct)*opposition;
             float rotateIn=(-.131*loose-.38*fold-.091*tuck+.149*freePalm+.294*adduct)*opposition;
             p=hingeT+rotate(p-hingeT,y,thumbTip);
             p=thenar+rotate(rotate(p-thenar,y,abduction),x,rotateIn);
             N=rotate(rotate(N,y,thumbTip+abduction+bend*(tipAngle+midAngle+baseAngle)),x,rotateIn);
             float gapSide=.088*outer-.063*ring-.052*little;
             float liftTip=loose*finger*curve*(gapSide-.125*curl*(1.-middle));
             p.y+=liftTip+freePalm*finger*distal*(.049*outer-.036*ring-.042*little);
             float signedRadius=length(p.xz);
             vec2 radial=p.xz/signedRadius;
             float wall=.923+.113*p.y/3.19;
             float press=1.-smoothstep(.014,.385,signedRadius-wall);
             float squash=(1.-open)*pad*(1.-smoothstep(.0,.154,signedRadius-wall));
             p.xz+=radial*max(-.046*squash,wall-.003-signedRadius)*(1.-relaxHand.y);
             cavity*=1.-.58*press*(1.-open);
          }
          if(part==3.){
            p=relaxed[66].xyz+twist(handTurn,p-vec3(2.28,-.084,.92));
            N=twist(handTurn,N);
            // As a curled fingertip slides clear, resolve the last
            // few millimetres against the porcelain in its own frame.
            if(relaxHand.y>.00001 && relaxHand.y<.958){
               vec3 q=twist(vec4(-ceramic.xyz,ceramic.w),p-cup.xyz);
               float d=length(q.xz);
               float gap=d-(.923+.113*q.y/3.19);
               vec2 correction=q.xz/max(d,.001)*max(.0,-gap);
               p+=twist(ceramic,vec3(correction.x,0.,correction.y));
            }
          }else{
            p=cup.xyz+twist(ceramic,p);
            N=twist(ceramic,N);
          }
          if(part==3.&&sheet.y<-.29){
             // Round the transition where the wrist turns into the
             // sleeve. The forearm and metacarpals have separate axes.
             // The cross-section is measured BEFORE the heel rotates.
             // In this space its centre is at +.326, not the lowered
             // wrist centre. Transfer each radius to the sleeve frame.
             float join=1.-smoothstep(-.498,-.294,sheet.y);
             vec3 axis=normalize(cross(relaxed[67].xyz,relaxed[68].xyz));
             vec3 radial=position-vec3((.247-sheet.y)*3.19,.326,.841);
             radial=twist(handTurn,radial);
             vec3 ring=radial-axis*dot(radial,axis);
             ring*=min(.646,length(radial)*1.021)/max(length(ring),.001);
             float along=(sheet.y+.469)*3.19;
             vec3 center=relaxed[66].xyz+axis*along;
             p=mix(p,center+ring,join);
             N=normalize(mix(N,normalize(ring+vec3(.00001)),.8*join));
             cavity*=1.-.57*join;
          }
        }else{
           float at=flex*21.999;
           int j=3*int(at);
           float f=fract(at);
           vec4 curve=mix(relaxed[j],relaxed[j+3],f);
           vec3 U=mix(relaxed[j+1].xyz,relaxed[j+4].xyz,f);
           vec3 V=mix(relaxed[j+2].xyz,relaxed[j+5].xyz,f);
           float cuff=smoothstep(.868,.98,flex);
           float crease=sin(flex*37.5+1.7*sheet.w+1.03*sheet.z);
           float lag=gesture(clock,.857,1.156,1.262,1.711)-.71*gesture(clock,6.93,7.34,7.71,8.11);
           float drag=smoothstep(.43,.964,flex);
           float twist=drag*(.38*path+.34*lag+.21*flare-.603*relaxHand.y+.399*relaxHand.z);
           vec2 seam=mat2(cos(twist),sin(twist),-sin(twist),cos(twist))*sheet.zw;
           N=normalize(U*seam.x+V*seam.y);
           float fullness=.056*sin(36.3*flex+1.52*seam.x+2.6*seam.y-1.94*lag)
             +.048*cos(18.4*flex+seam.x*2.3+path*1.82);
           vec3 armAxis=normalize(cross(U,V));
           float compression=sin(3.14159*drag);
           float creaseHeight=smoothstep(.772,.957,flex)*(1.-cuff);
           float seamEdge=(smoothstep(.963,.982,flex)-smoothstep(.982,1.,flex));
           p=curve.xyz+N*(curve.w+fullness+.08*seamEdge+.14*creaseHeight*lag+.053*cuff);
           p+=armAxis*drag*(-.132*lag+.094*seam.x+.088*seam.y*path);
           p.y-=.126*lag*drag+.063*cuff;
           cavity*=1.-.38*seamEdge+.36*creaseHeight;
           // The wrist is free of the weight before the whole arm
           // drops. The loose sleeve slides towards the hand and then
           // catches on the wrist bone as the forearm turns over.
           float slip=sin(3.14159*relaxHand.y);
           float pull=slip-.64*sin(3.14159*relaxHand.z);
           float caught=smoothstep(.568,.932,flex);
           float sweep=flex*52.+2.37*seam.x+1.55*seam.y+1.81*pull;
           float roll=cos(sweep)+.376*cos(1.61*sweep);
           p+=armAxis*caught*(.177*slip+.096*pull*seam.y);
           p+=N*caught*(.091*roll*pull-.049*slip);
           N=normalize(N+armAxis*caught*pull*.407*sin(sweep));
           cavity*=1.+.274*caught*roll*pull;
           float effort=smoothstep(.16,.56,flex)*(1.-smoothstep(.68,.92,flex));
           float phase=flex*45.7+2.29*normal.x+1.82*normal.y-1.4*path+1.23*flare;
           phase+=compression*(2.28*lag+1.42*path+1.31*seam.y);
           float accordion=cos(phase*1.33)+.49*sin(2.21*phase);
           p+=.078*compression*accordion*N;
           p+=.082*effort*armAxis*crease*path;
           cavity*=clamp(1.+.214*accordion*compression,.74,1.26);
           float fold=cos(phase)+.43*cos(phase*1.68);
           p+=.073*effort*fold*N;
           N.y+=.31*effort*sin(phase);
           cavity*=1.+.18*effort*fold;
           stress=vec2((.46+.54*path)*effort+.93*lag*compression,flex);
        }
      }
    }else{
      float flex=part>2.5?1.:joint.w;
      float fidget=gesture(t+arm*.65,.72,1.44,2.58,3.64)-.53*gesture(t,6.77,7.58,8.22,9.28);
      float tuck=gesture(t+arm*.71,2.2,2.91,3.55,4.72)-.65*gesture(t-arm*.53,8.94,9.54,9.94,10.72);
      float tension=fidget*(1.13+arm*.255)+.29*breathing+.77*settle+.39*tuck;
      vec3 shoulder=vec3(4.*arm,5.52,.0);
      if(part>2.5){
        // The index straightens first, the thumb tucks in and the
        // remaining fingers follow the curl of the palm a little later.
        // The weights are in the scan's own frame, before either mirror.
        float across=uv.x;
        float thumb=1.-smoothstep(-.31,-.17,across);
        float fingers=smoothstep(.05,.48,joint.w);
        float index=(1.-smoothstep(-.032,.044,across))*(1.-thumb);
        float last=smoothstep(.115,.376,across);
        float cycle=clock-.28*across;
        float tap=gesture(cycle,1.25,1.49,1.65,1.83)-.67*gesture(cycle,1.86,2.09,2.235,2.44);
        float point=gesture(cycle,1.16,1.64,2.22,2.63);
        float close=gesture(cycle,1.84,2.31,2.54,3.06);
        float wave=.24*sin(3.68*tick+across*6.23+arm);
        float contact=(1.-abs(s))*step(.0,arm);
        float phase=contact*(-.32*tap*index-.09*point*index-.23*point*last-.22*close+.16*thumb);
        float bend=-(wave+phase)*fingers;
        vec3 knuckle=vec3(3.15*arm,-1.87,4.91);
        p=knuckle+rotate(p-knuckle,x,bend);
        N=rotate(N,x,bend);
        p.x+=arm*fingers*(.13*sin(4.71*tick+.72*arm+6.52*across)+.21*thumb*point-.17*last*close);
        p.y-=abs(s)*(.054+.51*fingers);
      }
      // Lift the forearm first, let the elbow follow and finally settle
      // the cuff against the knee. Each seat moves at its own pace.
      float phase=mod(tick*(1.+.171*s)+2.78*(1.-s)+.61*(1.+arm),12.3);
      float shrug=gesture(phase,.57,1.44,1.72,2.79)+.43*gesture(phase,3.06,3.47,3.84,4.48)-.32*gesture(phase,5.96,6.54,7.36,8.47)+.82*gesture(phase,8.21,9.45,9.84,10.85);
      float lateral=gesture(phase,.91,1.72,2.49,3.72)-.67*gesture(phase,4.53,5.24,5.68,6.59)+.84*gesture(phase,9.08,9.74,10.15,11.34);
      if(s>.5){
        float anchored=1.-smoothstep(.34,.83,flex);
        float release=gesture(phase,3.37,3.78,4.29,5.1);
        shrug*=.72-.514*anchored;
        lateral*=.676-.448*anchored;
        tuck*=.73-.311*anchored;
        fidget*=.78-.254*anchored;
        tension*=.84-.309*anchored;
        shrug+=.244*(1.-anchored)*release;
      }
      float transfer=arm*load*(1.-.26*abs(s));
      float compressed=max(0.,transfer);
      float extended=max(0.,-transfer);
      float bend=smoothstep(.409,.728,flex);
      // A forearm can move on its own while the upper arm stays by the
      // torso. The outside of an elbow stretches as the inside gathers.
      shrug+=1.15*compressed-.47*extended;
      lateral+=1.21*compressed+.56*extended;
      tension+=.32*transfer;
      float reach=abs(s)>.5?.187:.364;
      float curl=-(.435*shrug+.11*tension)*bend*reach;
      float swivel=arm*(-.156*lateral+.065*fidget-.104*compressed)*bend;
      vec3 hinge=vec3(4.67*arm,-.75,.47);
      p=hinge+rotate(rotate(p-hinge,x,curl),y,swivel);
      N=rotate(rotate(N,x,curl),y,swivel);
      if(part<2.5){
        float crook=sin(3.14159*flex);
        float stress=tension*(.13+.86*crook)+.45*shift*arm+.56*tuck;
        // The elbow can move independently of the rib cage while the
        // forearm rests. Bias travel outwards to clear the side rail.
        p.x+=arm*(.41*tuck+.23*fidget)*crook;
        p.y+=(.28*tuck-.17*shift)*crook;
        p.z-=(.56*tuck+.18*settle)*crook;
        float adjust=gesture(clock,2.17,2.62,2.98,3.79)*(s==0.?1.:s>.5?.693:0.);
        float narrow=adjust*smoothstep(.14,.43,flex)*(1.-smoothstep(.69,1.,flex));
        p.x+=arm*narrow*(arm<0.?.89:-.33);
        p.y+=narrow*(arm<0.?.74:-.29);
        p.z+=narrow*(arm<0.?1.01:-.36);
        float compression=smoothstep(.21,.47,flex)*(1.-smoothstep(.68,.96,flex));
        p.z-=.53*compressed*compression;
        p.y+=.47*compressed*compression;
        p.x+=arm*compression*(.65*compressed-.27*extended);
        float tuckLine=flex*31.3+1.77*normal.x+2.91*normal.z+1.73*compressed+1.04*lateral;
        float ridge=2.57*narrow*normal.x+flex*47.+1.28*p.z+.84*p.x+.82*sin(2.4*p.x)+1.17*stress;
        ridge+=.99*shrug-1.81*lateral*crook+.9*sin(p.z*1.3+stress);
        float fold=cos(ridge)+.44*cos(ridge*2.+.63);
        float pleat=sin(ridge*.47-1.53*stress+2.03*p.x);
        float strain=.6+shrug*crook+.32*lateral;
        if(s>.5){
           // The elbow drags the sweater across the upper arm. Cloth
           // bunches into a diagonal fold, then falls slack again.
           float turn=nape.y-.818*nape.z;
           float slope=flex-.231-.093*normal.z+.059*nape.z;
           float face=smoothstep(.014,.297,flex)*(1.-smoothstep(.67,.924,flex));
           float gathers=exp(-68.*slope*slope);
           p.z+=face*(.173*nape.z-.132*turn);
           p.x+=arm*.078*gathers*nape.z;
           p.y+=face*(.191*turn-.091*nape.z);
           p+=N*(.163*gathers*sin(41.*slope)*nape.y);
           N.y-=.745*gathers*cos(41.*slope)*nape.y;
        }
        p+=N*(fold*(.024+.038*crook)+pleat*strain*.079);
        p.y+=.165*stress*crook;
        // Keep the seam out of a straight cut when the elbow bends.
        float shoulderEase=1.-smoothstep(.14,.29,flex);
        if(s>.5){
           // The armhole is tucked under a dropped shoulder. Flatten
           // the section facing the torso and let the outer seam hang.
           float anchor=1.-smoothstep(.115,.43,flex);
           float farArm=step(arm,0.);
           p.x-=arm*.34*farArm*(1.-smoothstep(.28,.65,flex));
           p.y-=.149*farArm*anchor;
           p.z-=.197*farArm*anchor;
           float inside=max(0.,-arm*normal.x);
           float hanging=sin(3.14159*smoothstep(.09,.5,flex));
           p.x-=arm*(.34*anchor+.195*hanging);
           p.z+=.21*anchor+.158*hanging-.18*anchor*inside;
           p.y+=.295*anchor+.17*anchor*inside;
           p.x+=arm*hanging*(.096*shrug+.136*lateral);
           p.y-=hanging*(.26*compressed+.16*shrug+.148*lateral);
           p.z-=.136*hanging*(lateral-compressed);
           // Round the sleeve head under the yoke. The shoulder
           // settles first, then the loose fold travels down the arm.
           float seamArc=1.-smoothstep(.0,.284,flex);
           float lagging=sin(3.14159*smoothstep(.048,.449,flex));
           float drapeLine=flex*26.+1.45*normal.z-1.92*nape.z+1.37*shrug;
           float releaseFold=lagging*(.33+compressed*.33+.47*nape.z);
           float outside=max(.0,arm*normal.x);
           p.y-=.146*outside*seamArc;
           p.x-=arm*.164*outside*seamArc;
           p+=N*.162*releaseFold*cos(drapeLine);
           N.y+=.194*seamArc*outside-.573*releaseFold*sin(drapeLine);
           fold+=1.72*releaseFold*cos(drapeLine);
        }
        p.y-=.137*shoulderEase*normal.z;
        p.z+=.155*shoulderEase*normal.z;
        N.y+=.32*crook*sin(ridge);
        N.z+=.29*pleat*strain;
        float bunch=sin(tuckLine)-.42*sin(2.*tuckLine+.61);
        float drape=compression*(.21+.52*compressed+.21*shrug);
        p+=N*drape*(.131*bunch);
        N.y-=drape*.58*cos(tuckLine);
        p.y+=.14*drape*normal.z;
        cavity=clamp(1.+fold*(.044+.157*crook)+.15*pleat*strain+.27*bunch*drape,.53,1.52);
      }
      stress=vec2((.56*shrug+.41*tension-.38*transfer)*sin(flex*3.14159),flex);
      p-=shoulder;
      float flare=arm*(.062*tension-.028*cos(tick+arm));
      p=rotate(p,z,flare);
      p=rotate(p,x,-.083*tension*reach);
      N=rotate(rotate(N,z,flare),x,-.083*tension*reach);
      p+=shoulder;
      float cap=1.-smoothstep(.09,.36,flex);
      // Sew the armhole to the shoulder. The seam follows the yoke
      // while the elbow moves separately lower down.
      p.y+=mix(.15*breathing+.35*settle*arm,.08*breathing+.387*settle*arm,cap)*(1.-flex);
      p.x+=cap*arm*.143*abs(load);
      p.z+=cap*(.067*breathing+.103*load);
      if(part==2.){
         vec4 panel=samplePanel(s,vec2(arm*3.93,5.96-flex*11.4));
         float upper=1.-smoothstep(.12,.69,flex);
         p+=panel.xyz*upper*.89;
         if(arm*s>.5){
           // The armhole follows the shoulder. A resting elbow
           // resists that pull, gathering slack above the cuff.
           float hold=sin(3.14159*smoothstep(.037,.859,flex));
           float tension=clamp(panel.w*.58-.662*panel.y,-.46,.74);
           float crease=36.*flex+.719*position.z+.971*normal.x+2.84*tension;
           float free=(.28+.33*tension)*hold;
           p+=N*free*(.166*cos(crease)+.053*cos(crease*1.93+.33));
           p.y-=.318*hold*tension;
           p.z+=.272*hold*panel.x;
           N.y-=hold*.372*(sin(crease)+.191*sin(crease*1.93+.33));
           cavity*=1.+.196*free*cos(crease);
         }
         float bunch=sin(52.*flex+1.83*sheet.z+2.642*panel.w+.526*panel.y);
         float compress=upper*(1.-cap)*panel.w;
         p+=N*.14*bunch*compress;
         N.y-=.52*compress*bunch;
         cavity*=1.+.31*bunch*compress;
         stress.x+=.72*compress;
         vec3 embedded=position+vec3(.13*load,.08*breathing+.39*arm*settle,.081*breathing);
         p=mix(p,embedded,(s>.5?.26:.65)*cap);
      }
      if(s<-.5&&arm<-.5&&part==2.) {
         // The elbow stays on the thigh while the player leans
         // forward. The fabric shortens near the inside seam.
         float pull=gesture(mod(tick,37.41),1.738,2.459,2.861,4.137);
         float slack=gesture(mod(tick,37.41),2.696,3.103,3.799,4.86);
         float free=smoothstep(.038,.37,flex)*(1.-smoothstep(.633,.944,flex));
         float press=flex-.419+.055*pull-.036*slack+.048*normal.z;
         float seam=exp(-104.*press*press)*free;
         float ridge=cos(48.*press+.74*normal.x);
         float light=sin(48.*press+.74*normal.x);
         p.z-=free*(.466*pull-.253*slack);
         p.x-=free*(.093*pull+.055*slack);
         p.y+=free*(.24*pull-.137*slack);
         p+=N*.105*seam*ridge;
         N.y-=seam*.472*light;
         cavity*=1.+.28*seam*ridge;
         stress.x+=.96*pull*free;
         float descend=gesture(mod(tick,37.41),.511,1.243,1.499,2.248);
         float roll=.51*pull-.687*slack-.42*descend;
         float seamSlip=sin(29.*flex-2.1*descend+.51*normal.x+2.4*normal.z);
         float pinch=descend*free*(1.-smoothstep(.44,.76,flex));
         p.y-=.253*pinch;
         p+=N*.124*pinch*seamSlip;
         cavity*=1.+.34*pinch*seamSlip;
         float upper=1.-smoothstep(.079,.543,flex);
         p.z-=.362*roll*upper;
         p.y+=.365*roll*upper+.208*slack*free;
         p.x-=.216*upper*max(0.,-normal.x);
         float ripple=position.y+.78*position.z-4.63+.636*roll;
         float stressed=exp(-2.43*ripple*ripple)*upper;
         p+=N*stressed*.075*cos(6.4*ripple);
         N.z+=.688*stressed*sin(6.4*ripple);
         cavity*=1.+.252*stressed*cos(6.4*ripple);
      }
      p.z+=(.21*fidget+.32*lateral)*smoothstep(.28,.85,flex);
      p.y+=(.39*fidget+.24*lateral)*flex*reach;
      p.x+=arm*(.24*shrug+.31*lateral)*smoothstep(.22,.57,flex);
    }
    // Transfer the glance into the thorax around the upper spine.
    // Head, ribbed collar and armhole share this motion, while the
    // outer elbow and the waist remain seated. The loose front panel
    // responds to the slower turn of the shoulder blade.
    if(s>.5) {
      float upper=smoothstep(1.27,6.21,position.y);
      float brace=nape.y-nape.z;
      float angle=-upper*(.051*nape.y+.056*nape.z+.013*nape.w);
      float turn=-upper*(.059*nape.z-.053*brace);
      vec3 jointBase=vec3(0.,2.8,-.69);
      p=jointBase+rotate(rotate(p-jointBase,x,angle),y,turn);
      N=rotate(rotate(N,x,angle),y,turn);
      float tension=clamp(.28*position.x,-1.,1.);
      float roll=upper*(.269*nape.y-.179*nape.z+.15*brace);
      p.y+=roll*(.55+.57*tension);
      if(part<.5||part==2.){
         float stretch=smoothstep(1.4,4.39,position.y)*(1.-smoothstep(5.36,6.7,position.y));
         float slope=position.y+.422*position.x-5.2+.4*nape.y-.863*nape.z;
         float side=exp(-1.989*slope*slope)*stretch;
         float ridge=cos(5.7*slope+1.36*position.z);
         p+=N*side*ridge*(.143*nape.z+.124*brace);
         N.y+=side*.831*sin(5.7*slope+1.36*position.z)*nape.z;
         cavity*=1.+.194*side*ridge*nape.z;
      }
    }
    if(s<-.5&&!propped&&(part<.5||part==2.)){
      // A forearm on the lap resists the upper body's tilt. Slack
      // travels back up from the waist after the cup is set down.
      float push=gesture(mod(tick,37.41),2.034,2.635,2.991,3.786);
      float move=gesture(mod(tick,37.41),2.593,3.237,3.643,4.566);
      float across=1.-smoothstep(-3.58,.4,position.x);
      float high=smoothstep(-1.6,3.56,position.y);
      float slack=position.y+.61*position.z-.29*position.x-4.82-1.18*push+.782*move;
      float gather=exp(-.54*slack*slack)*across;
      float piston=.171*push-.413*move;
      p.z+=high*across*piston;
      p.y-=across*high*(.32*push-.191*move);
      p+=N*gather*(.16*push+.065*move)*cos(5.34*slack);
      N.y+=.839*gather*sin(5.34*slack)*push;
      cavity*=1.+.271*gather*push*cos(5.34*slack);
    }
    vec3 hip=vec3(0,-4.7,0);
    float weight=propped?1.:smoothstep(-5.7,-1.3,p.y);
    if(sleeve&&!propped)weight*=part>2.5?.17:1.-joint.w*.83;
    p=hip+rotate(rotate(p-hip,x,forward*weight),y,rotateTorso*weight);
    float rock=yaw.z;
    p=hip+rotate(p-hip,z,rock*weight);
    N=rotate(N,z,rock*weight);
    p.x+=yaw.w*weight;
    N=rotate(rotate(N,x,forward*weight),y,rotateTorso*weight);
  }
  if(part==4.){
     // Trousers bunch below the hip crease as the player shifts.
     // The seat and the soles stay planted independently of the spine.
     float seat=(1.-smoothstep(2.61,5.71,p.z))*smoothstep(-7.12,-5.67,p.y);
     float pull=settle-.58*shift+.52*load+.16*breathing;
     float crease=4.8*(p.z+.52*p.y+.164*arm*p.x-.416*pull)+.76*sin(4.*p.y);
     p+=N*seat*(.072*sin(crease)+.023*cos(2.17*crease));
     p.x+=seat*.188*pull;
     p.z+=seat*.24*shift;
     p.y=max(-6.59,p.y-.134*seat*pull);
     N.z-=.274*seat*cos(crease);
     cavity*=1.+.201*seat*sin(crease);
     stress.x=pull;
  }
  if(s>.5){
     float torso=part==4.?smoothstep(-13.7,-5.,position.y):part==4.25?.0:1.;
     p.y-=.84*torso;
     if(part==1.||part>=7.)p.y-=.336;
     if(part==6.)p.y-=.14*smoothstep(6.62,8.395,position.y);
     if(part!=1.&&part<7.)p.x*=1.-.112*torso;
  }
  if(part==12.){p=position+restCup.xyz;N=normal;}
  if((part<.5||part==5.)&&lifting>.0){
    // A seated player can lean over the rail, but the fabric below
    // the ribs is compressed behind the rail and the standing tiles.
    float chest=mix(5.29,4.31,abs(s))+
      1.07*smoothstep(.04,.868,p.y)+4.32*smoothstep(1.231,2.82,p.y);
    float slack=chest-p.z;
    float contact=smoothstep(.0,.24,lifting);
    p.z-=contact*.5*(sqrt(slack*slack+.036)-slack);
    N.y-=.315*contact*(1.-smoothstep(-.21,.39,slack));
  }
  if(propped&&part==2.){
    // The wood supports this elbow. Flatten the nap above the rail
    // and hold the cloth clear of the backs of the closest row.
    float below=1.-smoothstep(.02,1.03,p.y);
    float limit=5.931+3.87*smoothstep(1.28,2.174,p.y)-1.491*below+.92*smoothstep(1.23,2.62,-p.y);
    float upright=limit-p.z;
    p.z=limit-.5*(upright+sqrt(upright*upright+.047));
    cavity*=.64+.36*smoothstep(.145,.746,p.y);
  }
  if(sleeve&&!propped){
    // Stop the forearm before it can cross the apron. The fingertips can
    // continue beneath the table, at knee height. Soften before contact.
    float gap=mix(5.42,4.38,abs(s));
    if(part>2.5)gap+=smoothstep(1.41,2.45,-p.y)*1.94;
    float slack=gap-p.z;
    p.z=gap-.5*(slack+sqrt(slack*slack+.19));
  }
  float a=-s*1.5707963;
  world=rotate(p,y,a)+vec3(14.93*s,0.,(abs(s)-1.)*15.92);
  n=rotate(N,y,a);
  cloth=uv;card=sheet;
  if(part==2.&&arm*lean.y<.0&&lifting>.035){
    // Carry the garment itself through the reach. Each ring retains
    // its own UVs and cuff height, including in between the two poses.
    float along=joint.w;
    float arc=along*14.92;
    int k=min(14,int(floor(arc)))*3;
    float f=fract(arc);
    vec4 center=mix(section[k],section[k+3],f);
    vec4 h=mix(section[k+1],section[k+4],f);
    vec4 v=mix(section[k+2],section[k+5],f);
    vec3 horizontal=h.xyz;
    vec3 radial=v.xyz;
    vec3 surface=horizontal*sheet.z+radial*sheet.w;
    vec3 normal2=normalize(surface+vec3(.0,.000001,.0));
    float pace=smoothstep(.042,1.,lifting);
    float fold=52.*along+1.63*sheet.z+1.18*sheet.w+1.41*lean.w;
    float cuff=smoothstep(.86,.96,along);
    float ripples=.054*sin(fold)+.037*sin(fold*1.87+2.23*sheet.w)
        +.079*cos(14.6*along+3.02*sheet.z+1.31*lean.w);
    // Compression is on the inside of the elbow. Carry the ridge a
    // little way around the arm and stretch the outside of the knit.
    float bend=(h.w*sheet.z+v.w*sheet.w)*(1.-cuff);
    float pinch=smoothstep(-.38,.82,bend)*length(vec2(h.w,v.w))*(1.-cuff);
    float gather=along*76.+1.17*sheet.z-1.736*sheet.w+3.28*bend+.82*lean.w;
    float bunched=sin(gather)-.32*sin(2.*gather+.69);
    ripples*=1.+.54*min(.0,bend);
    // Wool gathers into deeper folds on the inside of the elbow. Let
    // the crease open as the elbow extends, before the cuff catches up.
    float wool=s>.5?1.:0.;
    float gatherDepth=pinch*(1.+wool*.48);
    ripples+=gatherDepth*(.155*bunched-.097);
    float volume=(1.-.13*max(.0,s))*(center.w+ripples*(1.-.76*cuff));
    // Continue the shirt over the shoulder. The first rings tuck
    // under the yoke, the outer seam stays rounded as the elbow rises.
    float cap=smoothstep(.0,.171,along);
    float seam=1.-smoothstep(.095,.394,along);
    vec3 lateral=vec3(1.-abs(s),0.,s)*arm;
    float outside=dot(normal2,lateral);
    volume*=(.675+.325*cap)*(1.+.116*seam+.067*outside*seam);
    vec3 destination=center.xyz+normal2*volume;
    destination+=seam*(vec3(0.,.21,.0)+lateral*(.14+.09*outside));
    normal2=normalize(normal2+seam*vec3(.0,.183,.0));
    vec3 elbowAxis=normalize(cross(horizontal,radial));
    destination+=elbowAxis*pinch*.077*cos(gather);
    normal2=normalize(normal2-elbowAxis*gatherDepth*.725*(cos(gather)-.64*cos(2.*gather+.69)));
    // The forearm is already on its way back when the loose cloth
    // catches up. Torquing the section carries the weave with it.
    float hem=smoothstep(.42,.966,along);
    float drag=(s>.5?1.:.64)*hem;
    float twistAngle=wristCloth.y*drag;
    destination=center.xyz+rotate(destination-center.xyz,elbowAxis,twistAngle);
    normal2=rotate(normal2,elbowAxis,twistAngle);
    float recoil=drag*(1.-.91*cuff);
    float wave=along*45.+sheet.z*1.286+sheet.w*1.86-wristCloth.z*4.36;
    destination+=elbowAxis*drag*wristCloth.x*(1.47-.88*cuff);
    destination+=normal2*recoil*wristCloth.z*.107*sin(wave);
    destination.y-=recoil*wristCloth.w;
    normal2=normalize(normal2-elbowAxis*recoil*wristCloth.z*.39*cos(wave));
    ripples+=.164*recoil*wristCloth.z*sin(wave);
    float blend=smoothstep(.035,.64-.45*along,lifting)*(.82+.18*pace);
    blend=mix(blend,smoothstep(.035,.235,lifting),smoothstep(.81,.965,along));
    // A band around the wrist flattens across the tendons and drapes
    // below them. The low point follows gravity as the forearm rolls.
    float lowEdge=max(0.,-normal2.y);
    float rib=smoothstep(.813,.976,along);
    float knuckle=sheet.z*sheet.z-sheet.w*sheet.w;
    float under=sheet.w+.37*sheet.z;
    float axialSlip=dot(normal2,section[45].xyz-section[39].xyz);
    float biasCut=(s>.5?.038:.092)*knuckle+.057*sheet.z*sheet.w;
    float hang=lowEdge*(.089+.066*wristCloth.z);
    float rimRoll=smoothstep(.918,.966,along)-smoothstep(.966,1.,along);
    float pleat=sin(39.*along+sheet.z*1.54+sheet.w*2.12-wristCloth.z*1.3);
    float raised=(s>.5?.014:.038)*rimRoll;
    destination+=normal2*(rib*(biasCut+hang)+raised*(1.+pleat*.61));
    if(s<.5){
      // A diagonal placket rides over the wrist bone. Return its last
      // edge inwards instead of leaving a bright open tube around skin.
      float notch=sheet.z*.154+sheet.w*.136+.062*knuckle;
      float overhang=(s<-.5?-.048:.052)+.106*under+.127*lowEdge+notch;
      destination+=elbowAxis*rib*(overhang+.15*axialSlip+.119*wristCloth.z);
      float inside=smoothstep(.96,1.,along);
      destination-=normal2*.118*inside;
      normal2=normalize(normal2+elbowAxis*(.43*rimRoll+.78*inside));
      ripples+=rimRoll*(.092+.134*pleat)-.599*inside;
      if(s<-.5){
        // The placket side of the open shirt cuff settles lower than
        // the side with the fastening. Roll the facing back inwards,
        // leaving a fine lit welt and a darker lining behind it.
        float gusset=smoothstep(.52,.98,dot(vec2(.79,-.61),sheet.zw));
        float welt=smoothstep(.903,.949,along)-smoothstep(.949,.982,along);
        float bunch=sin(along*53.+1.87*sheet.z+.53*sheet.w-1.66*wristCloth.z);
        float behind=smoothstep(.724,.848,along)*(1.-smoothstep(.887,.954,along));
        float loose=behind*(1.-.66*lowEdge);
        destination+=elbowAxis*rib*(.143+.109*sheet.z-.146*gusset+.053*pleat);
        destination+=normal2*(.066*welt-.067*inside+.124*bunch*loose);
        normal2=normalize(normal2+elbowAxis*(.112*welt-.411*loose*bunch));
        ripples+=.147*welt-.153*gusset*rib+.153*loose*bunch;
      }
    }
    destination.y-=rib*(.073+.048*lowEdge);
    normal2=normalize(normal2-elbowAxis*rimRoll*(.24*pleat+.16*under));
    if(s>.5){
      // One edge of the ribbed cuff catches at the wrist bone as
      // the other slips towards the hand. Drop a soft fold behind it.
      vec3 axis=normalize(cross(horizontal,radial));
      float bias=.123*sheet.z-.093*sheet.w+.046*sheet.z*sheet.w;
      float pull=.26*lean.w+.74*pace;
      float crease=(along-.891)*55.+sheet.z*1.94+sheet.w*1.44-2.91*pull-1.92*wristCloth.z;
      float ridge=sin(crease)+.36*sin(2.37*crease);
      float zone=smoothstep(.683,.852,along)*(1.-smoothstep(.91,.979,along));
      float lip=smoothstep(.945,.981,along)*(1.-smoothstep(.982,1.,along));
      // Compare the sleeve tangent with the wrist. The knit stretches
      // along the back of a bend and collects at its inside. Let the
      // bottom of the ribbing dip independently of the wrist rotation.
      vec3 elbowLine=normalize(section[36].xyz-section[30].xyz);
      vec3 carpus=normalize(section[45].xyz-section[39].xyz);
      float inside=clamp(dot(normal2,carpus-elbowLine),-1.,1.);
      float squeeze=max(inside,0.);
      float hanging=max(-normal2.y,.0);
      float outside=max(-inside,.0);
      float slack=(.46+.77*squeeze-.413*outside)*zone;
      float tuck=(along-.818)*51.+2.9*inside+.786*sheet.z-1.24*wristCloth.z;
      float pullback=.135*inside+.138*wristCloth.z*sheet.w+.087*hanging;
      destination+=axis*cuff*(.94*bias+.085*sheet.w*pull-.189-pullback+.092*knuckle);
      destination+=normal2*(slack*(.111*sin(tuck)-.072*cos(1.76*tuck))+.037*inside*inside*cuff);
      destination.y-=.045*drag*(.46+hanging);
      normal2=normalize(normal2-axis*slack*(.417*cos(tuck)+.394*sin(1.76*tuck)));
      ripples+=slack*(.199*sin(tuck)-.236*cos(1.76*tuck))-.24*squeeze*zone;
      destination+=normal2*(-.066*lip+.109*zone*ridge-.038*zone);
      normal2=normalize(normal2-.38*zone*axis*cos(crease));
      ripples+=.216*zone*ridge-.62*smoothstep(.984,.999,along);
    }
    world=mix(world,destination,blend);
    n=normalize(mix(n,normal2,blend));
    cavity=mix(cavity,1.+ripples*.92-.126*cuff,blend);
    stress.x+=blend*(.73-.68*lean.w)*sin(3.14159*along);
    card.z=along*blend;
  }else if(part==2.)card.z=propped&&lean.z<.035?joint.w*.84:0.;
  if(propped&&part==3.)stress=vec2(1.,float(lean.z<.035));
  if(part==10.||part==11.)stress.y=float(lean.z<.035&&restCup.w<.988);

  article=vec2(part,s);
  region=vec2(position.y,part==1.?joint.w:arm);
  if(part==2.)region.y=sheet.z;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;
const fragment =
  focus +
  lids +
  fingerFeatures +
  `
uniform sampler2D textile,faces,portrait,elbows,palmColor,expressions,laugh;
uniform vec3 cupWorld;
varying vec3 bind;
varying vec2 stress;
varying vec2 cloth;
varying vec4 card;
varying vec3 world,n;
// Material and seat IDs are discrete. Perspective interpolation can
// put fragments of a cup in the shirt branch on software drivers.
flat varying vec2 article;
varying vec2 region;
varying float cavity;
void main(){
  vec3 N=normalize(n);
  vec3 v=normalize(cameraPosition-world);
  float part=article.x;
  float s=article.y;
  vec3 rgb=texture2D(textile,cloth,.0).rgb;
  if(abs(s)>.5&&(part<.5||part==2.)){
    vec3 fabric=texture2D(elbows,card.xy,-.29).rgb;
    // Retain weave and seam detail, suppress the stationary shadows of
    // broad folds in a reference swatch as the real panel bends.
    float stressAmount=smoothstep(.19,.91,abs(stress.x));
    vec3 wash=texture2D(elbows,card.xy,2.29).rgb;
    vec3 tint=s>.5?vec3(.529,.429,.321):vec3(.040,.051,.088);
    vec3 relative=clamp(tint/(wash+.025),vec3(.65),vec3(1.58));
    fabric*=mix(vec3(1.),relative,s>.5?.44+.231*stressAmount:.38*stressAmount);
    float amount=part==2.?.932:.86*smoothstep(-4.6,-2.31,region.x);
    float face=part==2.?1.:smoothstep(-.38,.56,-s*N.x);
    rgb=mix(rgb,fabric*(s<-.5?.913:.82),amount*(.58+.42*face));
    if(s>.5&&part==2.){
      // The broad cable of the sleeve ends before the narrow cuff.
      // Angle in the garment's local section keeps the fine ribs
      // running from elbow to wrist as the hand pronates.
      float rows=smoothstep(.789,.899,stress.y);
      float border=smoothstep(.891,.942,stress.y);
      float azimuth=atan(card.w,region.y);
      float phase=azimuth*33.+2.32*stress.y+.37*sin(azimuth*4.-stress.y*19.);
      float visibility=1.-smoothstep(1.51,4.54,fwidth(phase));
      float stitch=cos(phase)+.31*cos(2.*phase+.4);
      vec3 roving=vec3(.364,.298,.234)*(1.+.158*stitch*visibility);
      float course=311.*stress.y+.814*sin(phase)+.661*cos(azimuth*4.);
      float links=sin(phase*.457+.916*sin(course*.33))*sin(course);
      float weave=1.-smoothstep(1.8,4.1,fwidth(course));
      roving*=1.+weave*(.112*cos(course)+.051*links);
      vec3 spun=clamp(fabric/(wash+.014),vec3(.67),vec3(1.39));
      roving*=mix(vec3(1.),spun,.647-.217*border);
      roving*=1.-.241*exp(-pow(abs((stress.y-.91)*83.),2.));
      rgb=mix(rgb,roving,rows*(.53+.316*border));
    }
  }
  if(part>.5&&part<1.5){
    vec3 base=texture2D(faces,cloth).rgb;
    vec3 front=texture2D(portrait,card.xy).rgb;
    vec3 above=texture2D(portrait,card.zw).rgb;
    vec4 mood=expression[int(s+1.)];
    vec2 q=eyeLocal(card.xy,s);
    float eye=1.-smoothstep(.59,1.08,dot(q,q));
    if(eye>.001){
      float iris=eye*(1.-mood.x);
      vec2 stepUV=vec2(1./1536.,1./1024.);
      front=mix(front,texture2D(portrait,card.xy-stepUV*vec2(3.19*mood.y,0.)).rgb,iris);
      float edge=1.-smoothstep(.61,.91,abs(q.x));
      float lash=1.-.64*exp(-26.*(q.y-.46)*(q.y-.46))*edge;
      vec3 lid=texture2D(portrait,card.xy-stepUV*vec2(.0,10.)).rgb;
      front=mix(front,lid*lash*1.16,mood.x*eye);
    }
    vec4 look=attention[int(s+1.)];
    // Fit expression details to the base scan by the corners of the
    // eyes and lips. Preserve the glasses, ears and hairline.
    vec2 chart=vec2(card.x,1.-card.y)*vec2(1536.,1024.);
    vec2 delta=s<-.5?vec2(8.,-20.):s>.5?vec2(-7.,-20.):vec2(-3.,-28.);
    vec2 at=card.xy+delta/vec2(1536.,-1024.);
    vec3 gaze=texture2D(expressions,at,-.33).rgb;
    float lidArea=1.-smoothstep(.58,1.6,length(vec2(q.x*.79,q.y*(s==0.?.44:.37))));
    float brow=1.-smoothstep(.42,1.25,length((q+vec2(.0,3.74))*vec2(.57,.294)));
    front=mix(front,gaze,brow*look.y*.82);
    float open=look.x*(1.-mood.x)*lidArea;
    front=mix(front,gaze,open);
    vec2 lipCenter=s<-.5?vec2(328.,361.):s>.5?vec2(1226.,373.):vec2(768.,364.);
    vec2 lipScale=s==0.?vec2(76.,43.):vec2(49.,34.);
    float lips=1.-smoothstep(.55,1.4,length((chart-lipCenter)/lipScale));
    vec2 offset=s<-.5?vec2(-1.,512.):s>.5?vec2(6.,510.):vec2(6.,509.);
    vec3 amused=texture2D(expressions,card.xy+offset/vec2(1536.,-1024.),-.34).rgb;
    vec2 cheek=chart-lipCenter;
    cheek.x=s>.5?cheek.x-65.:s<-.5?cheek.x+61.:abs(cheek.x)-62.;
    float fold=1.-smoothstep(.29,1.15,length((cheek+vec2(.0,28.))/vec2(64.,69.)));
    float grin=look.z;
    if(s==0.){
      float side=smoothstep(717.,819.,chart.x);
      grin*=.64+.32*side;
    }
    front=mix(front,amused,grin*max(lips,.96*fold));
    // Lower lids lift as the cheeks rise.
    front=mix(front,amused,look.z*.64*lidArea*(1.-open)*(1.-mood.x));
    // Tension at the outer corner and a crease below the lower lid
    // appear before the teeth. Register those to the lids separately
    // from the moving lips, both in the same three-dimensional cheek.
    float joy=smoothstep(.19,.934,look.z);
    if(joy>.0){
       vec2 shiftUp=s<-.5?vec2(16.,-19.):s>.5?vec2(-14.,-26.):vec2(.0,-25.);
       vec2 shiftDown=s<-.5?vec2(12.,519.):s>.5?vec2(.0,518.):vec2(5.,512.);
       vec2 upper=card.xy+shiftUp/vec2(1536.,-1024.);
       vec2 lower=card.xy+shiftDown/vec2(1536.,-1024.);
       vec3 squint=mix(texture2D(laugh,lower,-.39).rgb,texture2D(laugh,upper,-.39).rgb,
           look.x*(1.-mood.x));
       float area=1.-smoothstep(.59,1.19,length(vec2(q.x*.41,q.y*.192)));
       front=mix(front,squint,joy*area*(s==0.?.646:.97)*(1.-mood.x));
       vec2 under=s>.5?vec2(18.,506.):s<-.5?vec2(-1.,506.):vec2(7.,503.);
       vec2 high=s>.5?vec2(3.,-25.):vec2(3.,-28.);
       vec3 smileDown=texture2D(laugh,card.xy+under/vec2(1536.,-1024.),-.49).rgb;
       vec3 smileUp=texture2D(laugh,card.xy+high/vec2(1536.,-1024.),-.49).rgb;
       vec3 smile=mix(smileDown,smileUp,abs(s)*look.x);
       float corner=1.-smoothstep(.39,1.24,length((cheek+vec2(.0,47.))/vec2(57.,64.)));
       float mouth=1.-smoothstep(.69,1.44,length((chart-lipCenter)/lipScale));
       float jaw=s>.5?smoothstep(.608,.981,grin)*.793:smoothstep(.509,1.,grin)*(s<-.5?.783:.924);
       front=mix(front,smile,max(jaw*mouth,.87*corner*joy*(1.-area)));
       if(s>.5){
         vec2 cheekbone=(chart-vec2(1256.,305.))/vec2(39.,31.);
         float malar=exp(-dot(cheekbone,cheekbone));
         float crease=(q.y-2.23+.31*q.x)/.55;
         float wrinkle=exp(-crease*crease-.7*q.x*q.x);
         front*=1.+joy*(.143*malar-.211*wrinkle);
       }
    }
    if(s<-.5){
        float phase=mod(tick,37.41);
        float kiss=1.-motion(phase,.318,.736,36.32,37.31);
        float press=motion(phase,.241,.436,.562,.826);
        float release=motion(phase,.577,.793,.919,1.419);
        vec2 p=(chart-vec2(333.,363.))/lipScale;
        float lower=smoothstep(-.03,.13,p.y);
        float area=exp(-1.94*p.x*p.x-2.83*p.y*p.y);
        vec2 slip=vec2((kiss+.36*press)*8.1*p.x,lower*(-6.4*release+3.6*press)+3.3*kiss);
        vec3 shut=texture2D(portrait,card.xy+slip/vec2(1536.,-1024.)).rgb;
        front=mix(front,shut,area*max(max(kiss,press),release));
        front*=1.-area*(.307*release*smoothstep(-.2,.04,p.y)*(1.-smoothstep(.025,.282,p.y)));
    }
    float coverage=1.-smoothstep(.218,.481,min(front.r,min(front.g,front.b)));
    float highCoverage=1.-smoothstep(.33,.48,min(above.r,min(above.g,above.b)));
    float weight=coverage*smoothstep(-.256,.242,region.y);
    float high=smoothstep(.196,.55,v.y);
    float crown=smoothstep(9.1,11.92,region.x);
    float scalp=1.-smoothstep(.065,.19,base.r);
    float root=1.-smoothstep(.255,.56,min(base.r,min(base.g,base.b)));
    vec3 neck=mix(vec3(.212,.111,.068),vec3(.336,.212,.156),.5+.39*s);
    vec3 fallback=mix(neck,base*vec3(.83,.735,.644),root);
    rgb=mix(fallback,front,weight);
    float under=1.-smoothstep(7.36,8.18,region.x);
    rgb=mix(rgb,above,highCoverage*max(high,crown*.87*(1.-weight))*max(scalp,crown));
    rgb=mix(rgb,neck,under*.58);
    if(s>.5){
       float atEar=smoothstep(-.62,.691,bind.z);
       float follicle=sin(127.*bind.y-36.*bind.z+2.1*cos(8.*bind.z));
       float hairline=8.835+.446*atEar+.043*follicle;
       float sideburn=1.-smoothstep(hairline-.279,hairline+.123,bind.y);
       float overlap=smoothstep(.317,.987,bind.x)*(1.-smoothstep(1.24,1.719,bind.z));
       float warmth=smoothstep(.018,.936,bind.z);
       vec3 blendTone=vec3(.172,.092,.064)*(.709+.453*warmth+.035*follicle);
       rgb=mix(rgb,blendTone,overlap*sideburn*(1.-smoothstep(.012,.149,rgb.r)));
    }
    if(s<-.5){
      // The temple is broad and softly lit. Across the hairline the
      // projected colours change much more quickly than the normals.
      float temple=smoothstep(9.99,10.37,bind.y)*(1.-smoothstep(10.83,11.93,bind.y))
           *smoothstep(.37,1.16,bind.z)*(1.-lidArea);
      vec3 skull=normalize(vec3(bind.z-.48,(bind.y-9.952)*.73,-bind.x));
      N=normalize(mix(N,skull,temple*.72));
      rgb=mix(rgb,texture2D(portrait,card.xy,.6).rgb,temple*.85*coverage);
    }
    float window=dot(N,normalize(vec3(11.,13.,-13.)-world));
    float diffuse=.527+.28*smoothstep(-.64,.94,window);
    float skin=smoothstep(.013,.091,rgb.r-rgb.b);
    float highlight=pow(max(0.,dot(N,normalize(v+normalize(vec3(3.,9.,-11.)-world)))),19.);
    // Soft fill from the window reflected by the table and clothing
    // brings the shaded cheek closer to the hands above the cloth.
    float bounce=.066+.115*max(0.,s)+.04*max(0.,-s);
    rgb*=1.+skin*bounce*(.83-.17*window);
    rgb+=skin*vec3(.028,.025,.024)*highlight;
    float rim=pow(1.-clamp(dot(N,v),.0,1.),3.);
    float jaw=smoothstep(6.63,9.21,region.x);
    rgb*=cavity*diffuse*(.52+.48*jaw)*vec3(1.,.97,.925);
    rgb+=vec3(.032,.031,.027)*rim*(.28+.72*max(.0,window));
  }else if(part>7.5){
    float sheen=pow(smoothstep(.45,.96,abs(dot(N,v))),2.);
    float lock=sin(cloth.x*92.+cloth.y*1.63+sin(cloth.x*34.));
    float arc=sin(cloth.y*5.36+1.96*cloth.x+.3*lock);
    float band=exp(-6.7*(arc-.196)*(arc-.196));
    float dye=.0031+.0044*region.y+.0023*sheen+.00131*lock+.0041*band*sheen;
    float phase=cloth.x*333.+region.y*31.+cloth.y*2.;
    float strand=.92+.22*sin(phase)*(1.-smoothstep(1.65,3.18,fwidth(phase)));
    rgb=vec3(1.03,.97,1.)*dye*strand;
    if(part==9.){
       // The fine tips transmit scattered cheek light. Fade the fibre
       // contrast below a pixel instead of punching holes in the skin.
       float edge=1.-smoothstep(.04,.74,cloth.y);
       rgb*=1.03+.57*sheen+.21*lock;
       rgb+=vec3(.039,.022,.014)*edge;
    }
    if(part==8.&&region.y>1.){
      float nap=sin(cloth.x*312.+41.*cloth.y+region.y*366.);
      rgb*=.794+.115*nap+.141*sin(3.61*cloth.y+71.*cloth.x);
    }
  }else if(part>6.5){
    rgb=vec3(.005,.004,.0045)+vec3(.013,.011,.009)*region.y;
    if(s<-.5)rgb+=.046*pow(region.y,3.);
    rgb*=.65+.53*cloth.y;
  }else if(part>5.5){
    float jaw=smoothstep(6.3,8.16,region.x);
    float across=s==0.?N.x:N.z;
    float facing=s==0.?N.z:-s*N.x;
    float angle=clamp(.7*across+.63*facing*s,-1.,1.);
    vec2 throatUV=vec2(121.+18.*angle,mix(275.,209.,jaw));
    if(s>.5)throatUV=vec2(940.+18.*angle,mix(315.,283.,jaw));
    if(s==.0)throatUV=vec2(538.+36.*angle,mix(316.,295.,jaw));
    vec3 tone=texture2D(portrait,vec2(throatUV.x/1080.,1.-throatUV.y/720.)).rgb;
    float under=jaw*max(0.,facing);
    float tendon=1.-.18*exp(-36.*(angle-.32*s)*(angle-.32*s));
    rgb=tone*tendon*(.26+.29*jaw)*(1.-.72*under);
    rgb*=.61+.39*smoothstep(6.64,7.32,region.x+.53*facing);
    if(s>.5){
      float throat=atan(bind.x,bind.z-.32);
      float line=bind.y-7.12+.57*max(.0,cos(throat));
      float shade=smoothstep(-.124,.293,line);
      float muscle=throat-.72-.4*(bind.y-7.);
      float slope=exp(-16.*muscle*muscle);
      float groove=exp(-31.*(muscle+.21)*(muscle+.21));
      float fold=sin(bind.y*28.41+1.61*throat+.79*sin(4.*throat));
      vec3 neck=mix(vec3(.144,.077,.052),vec3(.227,.126,.092),.51+.42*N.y);
      rgb=mix(neck,rgb,.478);
      float lip=exp(-28.2*line*line);
      float sideLight=smoothstep(.27,1.37,throat)*(1.-smoothstep(1.64,2.11,throat));
      float nape=1.-smoothstep(7.48,8.733,bind.y+.23*bind.z);
      float underHair=1.-.39*(1.-nape)*sideLight;
      float base=smoothstep(6.79,7.11,bind.y+.42*max(.0,cos(throat)));
      rgb*=(.551+.472*shade)*(1.-.383*lip)*underHair*(.65+.35*base);
      rgb*=1.+.24*slope-.23*groove+.054*fold;
      rgb*=1.-.56*smoothstep(.97,2.3,throat)*smoothstep(7.11,7.88,bind.y);
    }
  }else if(part>4.5){
    rgb*=s>.5?vec3(.55,.53,.48):vec3(.77,.76,.73);
    if(s<-.5){
      float hem=card.y-.774;
      float border=min(abs(hem),abs(3.2*(card.x-.971)));
      float thread=cos(321.*card.x+83.*card.y);
      float seam=exp(-727.*border*border)*(.84+.28*thread);
      float roll=smoothstep(.13,.47,card.y);
      rgb*=.37+.632*roll;
      rgb*=1.-.51*smoothstep(.852,.953,card.y);
      rgb+=seam*vec3(.013,.014,.016);
      rgb*=1.+.096*cos(134.*card.y+56.*card.x);
    }
    if(s>.5){
       float w=atan(bind.x,bind.z-.63);
       float column=66.*w+.26*sin(11.*w)+.58*bind.y;
       float warp=cos(column)+.25*cos(column*2.);
       float rough=1.-smoothstep(1.91,5.44,fwidth(column));
       vec3 yarn=vec3(.328,.268,.209);
       rgb=mix(yarn,rgb,.361)*cavity*(.978+.179*rough*warp);
       N=normalize(N+.14*rough*sin(column)*vec3(-sin(w),.26,cos(w)));
       float r=length(vec2(bind.x,bind.z-.63));
       rgb*=.59+.41*smoothstep(1.2,1.53,r);
       rgb*=1.-.27*exp(-124.*(r-2.15)*(r-2.15));
    }

  }else if(part<.5){
    float neck=1.-smoothstep(0.,3.,abs(region.x-6.5));
    rgb*=1.-.28*neck;
    if(s>.5){
      // Remove lighting baked into the photographed yarn. The stitch
      // spacing belongs to the cut panel, the creases to the moving mesh.
      vec3 swatch=texture2D(elbows,card.xy,-.77).rgb;
      vec3 mean=texture2D(elbows,card.xy,2.57).rgb;
      vec3 yarn=vec3(.344,.281,.217)*clamp(swatch/max(mean,vec3(.02)),vec3(.67),vec3(1.36));
      float across=atan(bind.x*.748,bind.z-.04);
      float shoulder=smoothstep(4.45,6.8,bind.y);
      float columns=across*66.7+.42*bind.y+.62*sin(2.83*across+.42*bind.y)+.31*sin(bind.x*3.);
      float visible=1.-smoothstep(1.84,4.83,fwidth(columns));
      float rib=cos(columns)+.39*cos(columns*2.-.28);
      float stitch=sin(44.*bind.y+2.6*abs(sin(.5*columns))+.283*columns);
      vec3 tangent=normalize(vec3(-sin(across),.08,cos(across)));
      N=normalize(N+visible*.183*tangent*sin(columns));
      yarn*=.97+.124*visible*rib+.043*stitch*visible;
      float sleeve=smoothstep(1.21,3.89,abs(bind.x))*(1.-smoothstep(1.68,2.74,bind.z));
      float fold=1.-smoothstep(.11,.947,abs(bind.y-6.19-.12*bind.x));
      yarn*=1.-.24*sleeve*(1.-shoulder)-.16*fold;
      rgb=mix(yarn,rgb*.734,.228+.24*shoulder);
    }
    if(s<-.5){
       float side=smoothstep(.17,1.54,abs(bind.x));
       float peak=6.34-.79*smoothstep(.19,2.39,bind.z);
       float shadow=exp(-4.26*(peak-bind.y)*(peak-bind.y));
       rgb*=1.-.67*side*shadow;
       float under=(1.-side)*smoothstep(4.86,6.063,bind.y);
       rgb=mix(rgb,vec3(.012,.014,.024),under*.86);
    }
  }else if(part<2.5){
    rgb*=s>.5?.71:.99;
  }else if(part<3.5){
    vec3 skin=mix(vec3(.309,.164,.116),vec3(.513,.279,.194),.46+.45*s);
    vec2 q=vec2(384.+590.*card.x-2.83*card.w,596.-590.*card.y)/vec2(1536.,1024.);
    vec3 back=texture2D(palmColor,q,-.62).rgb;
    vec3 palmInk=texture2D(palmColor,vec2(1.-q.x,q.y),-.62).rgb;
    vec3 pores=mix(palmInk,back,smoothstep(-.62,.49,card.z));
    float mask=smoothstep(.06,.17,pores.r-pores.b);
    skin=mix(skin,pores*(.66+.15*s),mask*.78);
    float ridges=sin(124.*card.y+.69*sin(44.*card.x));
    float tip=.761-.164*(1.-smoothstep(-.37,-.25,card.x))-.288*smoothstep(.23,.38,card.x);
    float nails=smoothstep(.05,.6,card.z)*smoothstep(tip-.055,tip+.008,card.y);
    float crease=(1.-smoothstep(.01,.066,abs(card.y+.074*card.x-.493)));
    skin*=.982+.22*min(.0,ridges)*crease;
    skin=mix(skin,vec3(.571,.342,.279),nails*.755);
    vec3 face=normalize(cross(dFdx(world),dFdy(world)));
    N=normalize(mix(N,face,.48));
    rgb=skin*(.51+.49*max(.0,N.y))*(.947+.054*ridges);
    rgb=mix(rgb,vec3(dot(rgb,vec3(.28,.64,.08))),.22);
    rgb*=.88;
    rgb*=.82+.18*smoothstep(4.33,5.13,region.x);
    rgb*=.83+.17*abs(dot(N,v));
    if(stress.x>.5){
      // The hand near the chin is seen in profile. It shares the scan,
      // nail boundaries and joint landmarks of the hand on the table.
      vec3 p=vec3(card.xy,cloth.y);
      float bed=cuticle(p);
      float polish=1.-smoothstep(.81,1.14,bed);
      float joint=skinCrease(p,vec3(.084,.545,.114))+skinCrease(p,vec3(-.08,.57,.114))
          +skinCrease(p,vec3(-.236,.54,.107))+skinCrease(p,vec3(-.39,.408,.065));
      float knuckle=skinCrease(p,vec3(.081,.326,.139))+skinCrease(p,vec3(-.071,.341,.143))
         +skinCrease(p,vec3(-.211,.315,.137))+skinCrease(p,vec3(-.36,.232,.079));
      float ridge=sin(183.*p.y+1.57*cos(p.x*38.)+p.z*1.54);
      float inside=max(.0,-card.z);
      float vein=exp(-pow(abs(p.x+.055-.18*p.y-.043*cos(9.*p.y))*41.,2.));
      skin=mix(vec3(.297,.167,.127),pores*vec3(.613,.726,.806),mask*.874);
      // The nail bed is pink at the sidewall and has a short pale
      // free edge. Bone and skin transmit more red near the pad.
      float endY=mix(.83,.89,1.-smoothstep(-.032,.006,p.x));
      endY=mix(endY,.793,1.-smoothstep(-.184,-.14,p.x));
      endY=mix(endY,.597,1.-smoothstep(-.353,-.288,p.x));
      endY=mix(endY,.416,smoothstep(.183,.267,p.x));
      float edge=smoothstep(.023,.058,p.y-endY);
      vec3 nail=mix(vec3(.616,.334,.254),vec3(.827,.702,.547),edge);
      skin=mix(skin,nail,polish*.914);
      float dip=exp(-302.*(p.y-endY+.098)*(p.y-endY+.098));
      float mottling=sin(p.x*181.+p.y*122.)*.032+cos(53.*p.y+17.*p.x)*.054;
      skin*=(1.+mottling)*mix(vec3(1.),vec3(1.139,.948,.929),dip);
      skin*=1.-.18*dip*smoothstep(.29,.889,ridge);
      skin*=1.-.37*exp(-pow(5.3*abs(bed-1.03),2.));
      skin*=1.-.27*vein*(1.-smoothstep(.14,.32,p.y));
      skin*=mix(vec3(1.),vec3(.99,.92,.86),min(1.,joint+knuckle*.61));
      skin*=1.-.463*joint*smoothstep(.13,.845,ridge)-.151*inside;
      float fold=cos(151.*p.y+sin(p.x*38.)+.574);
      skin*=1.+.26*knuckle*fold;
      skin*=1.+.089*(joint+knuckle);
      // Keep the valleys between the individual digits dark even
      // when the back of the hand faces the window.
      float cleft=abs(fract((p.x+.155)*6.426)-.5);
      skin*=1.-.35*smoothstep(.202,.464,cleft)*smoothstep(.091,.34,p.y)*(1.-smoothstep(.403,.574,p.y));
      skin*=1.-.24*(1.-smoothstep(.0,.131,abs(p.y-.256)));
      if(dot(N,v)<0.)N=-N;
      N=normalize(mix(N,face,.26));
      float side=pow(1.-clamp(dot(N,v),.0,1.),2.);
      vec3 key=normalize(vec3(.84,.62,-.97));
      float flash=pow(max(0.,dot(N,normalize(v+key))),18.);
      float shadow=.41+.47*smoothstep(2.57,7.04,world.y);
      rgb=skin*(.668+.343*N.y+.118*side)*(.607+.393*shadow);
      rgb*=cavity*(.93+.068*ridge*joint+.121*max(0.,-N.x));
      float pad=1.-smoothstep(.045,.19,p.z);
      rgb*=1.+.107*pad*sin(132.*p.y+2.43*cos(41.*p.x)+p.z*18.);
      rgb=mix(rgb,vec3(dot(rgb,vec3(.28,.641,.079))),.167);
      rgb+=vec3(.126,.11,.095)*flash*(.637+1.028*polish);
      rgb+=vec3(.028,.012,.004)*dip*max(.0,-N.x);
      rgb+=vec3(.024,.008,.005)*side;
    }
  }
  if(part<.5||part==2.){
    // Compare area elements in the tailored and worn garments.
    // When two patches converge, a crease forms across the line of
    // compression. A pulled patch relaxes and its lighting flattens.
    vec3 areaNormal=cross(dFdx(world),dFdy(world));
    vec3 creaseNormal=normalize(areaNormal);
    vec3 restNormal=cross(dFdx(bind),dFdy(bind));
    float ratio=length(areaNormal)/max(.000001,length(restNormal));
    float compression=clamp(1.-ratio,-.48,.6);
    float tight=clamp(.22+.68*abs(stress.x)+.93*compression,.0,1.);
    float crook=part==2.?sin(3.14159*stress.y):1.-smoothstep(2.4,5.,abs(bind.y-.36));
    float warp=part==2.?stress.y*43.2+1.92*bind.z+1.44*sin(2.6*bind.x+.36*bind.y)
        :3.8*bind.y+.74*bind.x+1.5*sin(.79*bind.x+.35*bind.z);
    float bend=warp+1.68*stress.x+.52*sin(warp*.43+bind.x);
    float seam=cos(bend)+.37*cos(1.78*bend+.43);
    float pocket=sin(bend)+.51*sin(1.78*bend+.43);
    float depth=crook*tight*(s>.5?.156:.23)*(1.-smoothstep(.59,2.46,fwidth(bend)));
    N=normalize(mix(N,creaseNormal,.21+.21*tight));
    N+=depth*pocket*vec3(.27,.95,.29);
    N=normalize(N);
    rgb*=1.+seam*depth*.73;
    rgb*=cavity;
    float occlusion=1.-smoothstep(.0,.48,min(abs(N.x),abs(N.z)));
    rgb*=.975+.025*occlusion;
    if(s>.5){
      float course=cloth.x*1061.+1.1*sin(cloth.y*25.)+.457*stress.x;
      float fade=1.-smoothstep(1.62,4.51,fwidth(course));
      float rib=cos(course)*fade;
      N=normalize(N+.047*rib*vec3(.412,.69,.53));
      rgb*=1.+.038*rib;
    }
  }
  if(s>.5&&(part==1.||part==6.)){
    // Continue the skin below the ear across the two meshes. In this
    // strip, using a shared tissue normal prevents a highlight at the cut.
    float ear=smoothstep(.32,1.03,bind.x);
    float throat=smoothstep(6.45,7.32,bind.y)*(1.-smoothstep(8.53,9.102,bind.y));
    float near=1.-smoothstep(.954,1.92,bind.z);
    float bridge=throat*near;
    float forward=clamp(1.3*(bind.z-.035),0.,1.);
    vec4 tissue=cervical(bind,stress);
    float down=smoothstep(.128,.435,stress.x);
    // Rotate the cylinder normal towards the sternum, continuing across
    // the scan's lower bound. Let the moving jaw cast a soft penumbra.
    vec3 muscle=normalize(vec3(.33-bind.z,.229*(bind.y-7.53),bind.x));
    vec3 tangent=vec3(muscle.z,-.484,-muscle.x);
    muscle=normalize(muscle+.132*tissue.y*tangent+vec3(0.,13.2*tissue.z*tissue.w,0.));
    float underEar=exp(-4.47*pow(abs(bind.y-8.68-.143*bind.z),2.));
    float edge=bind.y-8.159+.664*forward+.252*down+.166*stress.y;
    float shade=smoothstep(-.471,.64,edge);
    float chin=shade*(.32+.68*smoothstep(-.43,1.27,bind.z));
    float clavicle=bind.y-6.97+.466*forward-.188*attention[2].z;
    float collar=smoothstep(-.122,.568,clavicle);
    float freckles=fract(53.076*fract(dot(floor(81.*bind),vec3(.76591,.4197,.068))));
    float coarse=sin(bind.y*7.635+bind.z*6.241)*sin(14.*bind.x+4.67*bind.z);
    vec3 skin=vec3(.199,.111,.076)*(.816+.191*ear+.044*coarse+.039*(freckles-.5));
    skin*=1.-.224*underEar-.43*chin;
    skin*=(.63+.37*collar)*(1.+.114*tissue.x-.22*tissue.z);
    skin*=1.-.254*(1.-smoothstep(-1.11,-.147,bind.z));
    // Stretch the undertones of the photographic swatch over the
    // curved neck. The shaded side follows the jaw, the back the window.
    float theta=atan(abs(bind.x),bind.z-.327);
    float u=clamp(theta*.449-.063,.0,1.);
    float vtx=clamp((bind.y+.18*forward-6.9)/1.837,.0,1.);
    vec2 sampleAt=vec2(1293.+128.*u+vtx*7.,451.-47.*vtx+1.87*sin(5.2*u+vtx));
    vec3 dermis=texture2D(portrait,vec2(sampleAt.x/1536.,1.-sampleAt.y/1024.),-.6).rgb;
    vec3 base=mix(skin,dermis*vec3(.527,.411,.38),.68);
    vec3 rise=vec3(.187,.135,.101)*smoothstep(1.52,2.39,theta)*(.27+.733*(1.-down));
    float tendon=exp(-32.*pow(abs(theta-.48-.712*vtx-.127*stress.y),2.));
    base+=rise;
    base*=.93+.128*tissue.x-.172*tendon-.19*tissue.z;
    base*=(1.-.43*chin-.16*underEar)*(.71+.37*collar);
    base*=1.+.115*sin(7.3*bind.y+3.63*theta+.638*stress.y)*down;
    // Let the cheek shade into the same tissue as the throat.
    // The unlit side of the hair scan ended just under the ear.
    float edgeRoll=smoothstep(.22,1.16,bind.z)*(1.-smoothstep(1.22,1.84,bind.z));
    float soft=smoothstep(7.41,8.05,bind.y)*(1.-smoothstep(8.44,8.84,bind.y))*edgeRoll;
    vec3 tissueTone=vec3(.13,.077,.053)*(.96+.063*coarse+.06*(freckles-.5));
    base=mix(base,tissueTone,.691*soft);
    float lowCheek=smoothstep(.31,.82,bind.z)*(1.-smoothstep(1.45,2.15,bind.z))*
        (1.-smoothstep(8.17,8.91,bind.y));
    rgb=mix(rgb,mix(base,tissueTone,.286*lowCheek),max(bridge,lowCheek*.777));
    N=normalize(mix(N,muscle,bridge*.921));
  }
  if(s<.5&&((part>.5&&part<1.5)||(part>5.5&&part<6.5))){
     float rear=1.-smoothstep(.16,1.38,bind.z);
     float nape=rear*(1.-smoothstep(7.97,8.968,bind.y));
     float crease=cos(bind.y*19.31+bind.x*3.6)*.063;
     vec3 tone=vec3(.16,.089,.058)*(.88+.21*smoothstep(7.3,8.72,bind.y)+crease);
     float angle=atan(bind.x,bind.z-.31);
     float edge=bind.y-.623*max(.0,cos(angle));
     float front=1.-smoothstep(.29,1.93,bind.z);
     float sideLine=bind.z-.27+.748*(bind.y-8.1);
     float muscle=exp(-10.7*sideLine*sideLine);
     float groove=exp(-31.*(sideLine+.24)*(sideLine+.24));
     float striation=sin(35.*bind.y+3.*angle+.45*sin(4.*angle));
     float bend=bind.y-7.77+.188*bind.z+.023*sin(4.*angle);
     float creaseAO=exp(-223.*bend*bend);
     float occlusion=1.-smoothstep(7.32,7.94,edge);
     float mottled=fract(52.43*fract(dot(floor(bind.zy*173.),vec2(.0652,.0059))));
     tone*=1.+.064*striation+.112*(mottled-.5);
     tone*=.977+.123*muscle-.19*groove-.212*creaseAO;
     tone*=1.-.43*occlusion;
     rgb=mix(rgb,tone,max(nape,.71*front*(1.-smoothstep(7.89,8.91,bind.y))));
    if(s<-.5){
      // Taper the short clip at the nape across the seam between
      // the scan and the swept neck, continuing a little behind the ear.
      float back=1.-smoothstep(-.91,.23,bind.z);
      float height=8.613+.21*bind.z+.353*smoothstep(.72,1.22,abs(bind.x));
      float growth=bind.y-height;
      float hairline=smoothstep(-.314,.384,growth+.034*sin(bind.x*9.817));
      float thread=sin(bind.x*139.4+bind.z*174.85+bind.y*67.);
      float follicle=fract(52.696*fract(dot(floor(bind.xz*167.+bind.y*111.),vec2(.141,.413))));
      float fade=smoothstep(-.35,.294,growth+.266*(follicle-.51)+.082*thread);
      vec3 pepper=vec3(.012,.012,.014)*(.43+1.18*follicle+.34*thread);
      float join=back*(1.-smoothstep(8.745,9.433,bind.y));
      rgb=mix(rgb,mix(rgb*.93,pepper,.39*fade+.61*hairline),join);
    }
  }
  if(part==4.){
     float warp=sin(3.87*bind.x+.83*bind.y+1.54*bind.z);
     vec3 trousers=s>.5?vec3(.048,.044,.042):s<-.5?vec3(.031,.034,.051):vec3(.032,.035,.041);
     float onThigh=(1.-smoothstep(3.8,7.,bind.z))*smoothstep(-7.1,-5.9,bind.y);
     float line=bind.y+4.971+.137*bind.z+.167*warp+.103*stress.x;
     float sideSeam=exp(-167.*line*line);
     float welt=exp(-362.*(line+.089)*(line+.089));
     float arc=bind.z+.55*bind.y-.376*stress.x;
     float ridge=4.29*arc+1.61*sin(2.81*bind.y)+.948*warp;
     float pleat=sin(ridge)+.446*cos(ridge*1.74);
     float occlusion=.35+.65*smoothstep(-6.74,-5.87,bind.y);
     float cuffShade=1.-.53*smoothstep(-5.36,-3.417,bind.y);
     float st=sin(69.1*bind.z+.83*warp);
     rgb=trousers*(.974+.135*warp+.089*sin(5.3*bind.z+2.12*bind.y));
     rgb*=mix(1.,1.14*occlusion*cuffShade*(1.+.284*pleat-.384*sideSeam+(.217+.077*st)*welt),onThigh);
     rgb*=cavity;
     N=normalize(N+vec3(.063*warp,.28*welt-.16*sideSeam,-.294*cos(ridge))*onThigh);
  }else if(part==4.25){
     float h=world.y+17.;
     vec3 cotton=s>.5?vec3(.261,.225,.194):s<-.5?vec3(.042,.045,.052):vec3(.068,.062,.057);
     vec3 rubber=s>.5?vec3(.416,.383,.333):vec3(.234,.216,.184);
     float rim=1.-smoothstep(.34,.48,h);
     float cord=1.-smoothstep(.0,.084,abs(h-.417));
     rgb=mix(cotton,rubber,rim)*(.68+.32*smoothstep(.0,.31,h));
     rgb*=(1.-.47*cord)*(1.-.57*smoothstep(1.03,1.78,h));
  }
  if(part==12.){
     float r=length(bind.xz);
     float angle=atan(bind.z,bind.x);
     float wood=sin(55.*bind.z+4.*bind.x+2.5*sin(bind.x*4.5+bind.z));
     float fibre=sin(112.*bind.z-.82*wood);
     float groove=1.-smoothstep(.91,1.08,r);
     float turned=sin(118.*r+.89*cos(angle*2.));
     float height=max(0.,cupWorld.y-world.y-1.545);
     vec2 shadowUV=world.xz-cupWorld.xz+vec2(.394,-.326)*height;
     float soft=1.-smoothstep(.14,1.59+.39*height,length(shadowUV));
     // The unglazed foot bears on a narrow ring, with a softer penumbra
     // on the inside of the turned recess as the cup leaves the tray.
     float separation=length(world.xz-cupWorld.xz);
     float footShade=(1.-smoothstep(.651,.849+.16*height,separation))*exp(-7.4*height);
     float contact=restCup.w*(1.-smoothstep(.66,1.21,r));
     float polish=pow(max(0.,dot(N,normalize(v+vec3(.66,.72,.46)))),23.);
     rgb=vec3(.102,.035,.019)*(.883+.062*wood+.083*fibre+.046*turned);
     rgb*=(1.-.175*groove-.29*contact)*(1.-.46*soft*exp(-.711*height))*(1.-.62*footShade);
     rgb*=.69+.31*smoothstep(.0,.36,1.32-bind.z);
     rgb+=.048*polish*(1.-contact)*(1.-footShade);
  }else if(part>=10.){
     // Flecks in the porcelain, two underglaze lines and the reflected
     // mullions. Calculate in linear space before applying the lens.
     float phi=atan(bind.z,bind.x);
     float h=bind.y+.008*sin(3.*phi+1.2)+.004*sin(11.*phi);
     float sill=exp(-247.*abs(abs(h-1.308)-.106)*abs(abs(h-1.308)-.106));
     float foot=exp(-51.*(h+1.307)*(h+1.307));
     float speck=fract(52.983*fract(dot(floor(157.*bind),vec3(.0615,.00568,.1446))));
     vec3 clay=vec3(.64,.682,.671);
     vec3 cobalt=vec3(.013,.045,.135)*(.86+.14*sin(11.*phi+.6*h));
     vec3 pigment=mix(clay,cobalt,clamp(sill+.9*foot,0.,1.));
     // A worn blue sprig fired into the glaze. Wrap the brush strokes
     // with the cylinder and use the same pigment as the rim.
     vec2 motif=vec2(atan(-bind.z,-bind.x)-.297,h+.089);
     float stem=motif.y*.32+.104*sin(2.62*motif.y)-.107;
     float fade=smoothstep(-1.01,-.76,motif.y)*(1.-smoothstep(.48,.81,motif.y));
     float brush=fade*exp(-1837.*(motif.x-stem)*(motif.x-stem));
     for(int leaf=0;leaf<7;leaf++){
        float t=float(leaf);
        float v=-.637+.179*t+.038*sin(t*1.57);
        float across=v*.32+.104*sin(v*2.62)-.107;
        vec2 b=motif-vec2(across,v);
        float side=leaf%2==0?-1.:1.;
        vec2 tangent=normalize(vec2(side*(.554+.383*cos(2.7*t)),.536*cos(.7*t)+.353));
        float u=clamp(dot(b,tangent)/(.378+.098*cos(t)),.0,1.);
        float dist=b.x*tangent.y-b.y*tangent.x-.072*sin(3.14*u);
        float stroke=.036+.023*sin(t*2.641);
        brush+=exp(-dist*dist/(stroke*stroke))*sin(3.14159*u);
     }
     pigment=mix(pigment,cobalt,clamp(brush*(.832+.176*speck),0.,.911));
     float interior=smoothstep(.7,.792,region.y);
     // Calibrate penumbra against the wrapped fingertip profiles.
     float angle=atan(-bind.x,bind.z);
     vec3 one,two,three,four;
     adjustCup(one,two,three,four);
     float distal=smoothstep(-.226,1.46,angle);
     float u=distal*distal;
     float fingers=smoothstep(-1.06,-.44,angle);
     vec4 arc=vec4(1.533,1.711,1.55,1.078)-u*vec4(one.x,two.x,three.x,four.x);
     vec4 extent=max(vec4(.0),vec4(angle)-arc);
     vec4 change=vec4(one.z,two.z,three.z,four.z)*distal;
     vec4 lift=vec4(one.y,two.y,three.y,four.y)*u;
     vec4 center=vec4(.804,.298,-.197,-.58)+vec4(.063,-.009,.046,-.111)*distal+change;
     vec4 across=abs(vec4(bind.y+.044)-center);
     vec4 offset=max(vec4(.0),across-vec4(.117,.129,.103,.089));
     vec4 d=sqrt(extent*extent+offset*offset+lift*lift);
     vec4 contact=exp(-18.5*d*d)*(.366+.634*exp(-13.*d*d))*(1.-.813*relaxDigits());
     float shadow=fingers*clamp(dot(contact,vec4(1.)),.0,1.);
     float gripShade=(.774*shadow+.184*(1.-shadow)*fingers*smoothstep(.018,.61,bind.z))*(1.-.368*relaxHand.x)*(1.-relaxHand.y);
     rgb=mix(pigment,clay*(.51+.4*smoothstep(.918,1.562,h)),interior);
     rgb*=1.-gripShade*(1.-interior);
     rgb*=(.964+.071*speck)*(1.-.55*restCup.w*(1.-smoothstep(-1.58,-.82,h)));
     vec3 reflectDir=reflect(-v,N);
     float fresnel=pow(1.-abs(dot(v,N)),3.);
     float frame=smoothstep(.06,.71,-reflectDir.z+.41*reflectDir.x);
     float panes=smoothstep(.021,.15,abs(sin(6.2*reflectDir.x)));
     vec3 sky=vec3(1.41,1.476,1.57)*frame*(.05+.95*panes)*(.38+.62*smoothstep(-.04,.32,reflectDir.y));
     float glint=exp(-91.*(reflectDir.x-.422)*(reflectDir.x-.422));
     float rimGlint=exp(-76.*(reflectDir.x+.44)*(reflectDir.x+.44));
     float glassy=(glint+.264*rimGlint)*smoothstep(-.18,.532,reflectDir.y);
     // Integrate the glazed lip over the pixel; the window cannot
     // resolve as a hard line once the rim is viewed nearly edge-on.
     float glaze=1.-.61*smoothstep(.19,.92,length(fwidth(N)))*smoothstep(1.41,1.56,h);
     rgb+=glaze*(sky*(.23+.52*fresnel)+glassy*vec3(.31,.332,.391)*(1.-.78*gripShade));
     float stain=exp(-198.*(h-.973)*(h-.973));
     rgb*=1.-interior*(.035+.162*stain)*vec3(.33,.711,.985);
     if(part==11.){
       // The warm path through the tea is shortest against the near
       // porcelain wall. A moving, cooler reflection rides over it.
       vec3 through=refract(-v,N,.75019);
       vec2 d=normalize(through.xz+vec2(.0001));
       vec2 point=world.xz-cupWorld.xz;
       float projected=dot(point,d);
       float span=sqrt(max(0.,.834-dot(point,point)+projected*projected))-projected;
       float len=clamp(span/max(.2,length(through.xz)),.0,2.61);
       vec3 attenuation=exp(-vec3(1.28,2.94,5.21)*len);
       float meniscus=smoothstep(.740,.922,length(bind.xz));
       rgb=vec3(.063,.014,.002)+vec3(.479,.304,.091)*attenuation;
       rgb*=.838+.132*bind.x+.167*bind.z;
       // The rising meniscus reflects a sliver of the window even
       // when the level centre of the drink faces the ceiling.
       vec3 curved=normalize(N-vec3(point.x,.0,point.y)*.669*meniscus);
       vec3 ray=reflect(-v,curved);
       vec3 glass=world+ray*((-22.5-world.z)/min(-.08,ray.z));
       float panes=smoothstep(.18,.67,abs(mod(glass.x+.26,5.93)-2.965));
       float window=smoothstep(3.6,4.31,glass.y)*(1.-smoothstep(14.9,16.56,glass.y))
             *smoothstep(-22.7,-19.7,glass.x);
       float gleam=window*panes*(.428+.48*smoothstep(6.2,12.54,glass.y));
       float edgeLight=smoothstep(-.03,.55,ray.y)*smoothstep(.146,.425,-ray.z);
       float indirect=smoothstep(.55,.93,ray.y)*(.61+.36*ray.x);
       // A pale moving streak from the curtained side of the window.
       // Its width and position are driven by the liquid's normal.
       float strip=exp(-36.*(ray.x-.267)*(ray.x-.267))*smoothstep(.16,.53,-ray.z);
       rgb+=vec3(.158,.171,.184)*strip*(.31+.69*panes)*smoothstep(-.14,.34,ray.y);
       rgb+=vec3(.027,.034,.044)*indirect;
       rgb+=vec3(.184,.205,.235)*meniscus*edgeLight*(.38+.62*panes);
       float glancing=pow(1.-clamp(dot(v,N),.0,1.),5.);
       rgb+=vec3(1.32,1.43,1.52)*gleam*(.061+.964*glancing);
       rgb+=sky*(.012+.139*glancing);
       float wet=exp(-58.*pow(abs(length(bind.xz)-.90),2.));
       rgb+=wet*vec3(.217,.103,.021)*(.31+.52*sin(phi*3.));
       rgb*=1.-.574*meniscus;
       rgb+=vec3(.246,.244,.238)*wet*gleam;
     }
  }
  float day=max(0.,dot(N,normalize(vec3(13.,16.,-11.)-world)));
  float side=pow(max(0.,1.-abs(dot(N,v))),2.);
  float shadow=.46+.54*smoothstep(-6.9,1.3,world.y);
  shadow*=.8+.2*smoothstep(9.6,13.5,max(abs(world.x),abs(world.z)));
  float ambient=.654+.704*day+.183*N.y;
  if(part<.5||part==2.){
    float across=s==0.?world.x:world.z;
    float between=1.-smoothstep(0.,1.56,abs(abs(across)-3.34));
    float facing=s==0.?N.x:N.z;
    float inside=part==2.?max(.0,-sign(across)*facing):max(.0,sign(across)*facing);
    ambient*=1.-.53*between*inside;
    float top=smoothstep(-1.,1.67,bind.y)*(1.-smoothstep(4.16,5.44,bind.y));
    if(s>.5){
       float crease=part==2.?smoothstep(.13,.83,-sign(bind.x)*N.z):
           smoothstep(2.43,4.13,abs(bind.x))*(1.-smoothstep(.77,1.93,bind.z));
       ambient*=1.-.43*crease*top;
    }
  }
  if(part==2.)ambient*=.905+.21*smoothstep(-.35,.87,-N.z);
  float light=shadow*ambient;
  float apron=max(abs(world.x),abs(world.z));
  float rail=(1.-smoothstep(10.0,13.25,apron))*(1.-smoothstep(-.45,1.53,world.y));
  vec3 tableTint=vec3(.71,.88,.78);
  rgb*=light*mix(vec3(1.),tableTint,.85*rail);
  rgb+=vec3(.018,.020,.024)*side*light*(.17+.83*day)*(part>7.5?.179:1.);
  float weave=fract(51.982*fract(dot(floor(cloth*vec2(6100.,3800.)),vec2(.0671,.0058))));
  rgb*=.947+.106*weave;
  gl_FragColor=vec4(pow(max(rgb,vec3(.00015)),vec3(.4545)),(part==2.&&card.z>.62)||((part==3.||part>=10.)&&stress.y>.5)?movingFocus(world):lensDepth(world));
}`;

export function makeGuests(scene: T.Scene, loaded: () => void) {
  const loader = new T.TextureLoader();
  const rig = new Posture();
  const uniforms = {
    cup: { value: rig.tea.center },
    ceramic: { value: rig.tea.ceramic },
    handTurn: { value: rig.tea.hand },
    relaxHand: { value: rig.tea.release },
    restCup: { value: rig.tea.restCup },
    cupWorld: { value: rig.tea.world },
    grip: { value: rig.tea.grip },
    surface: { value: rig.tea.surface },
    laugh: { value: null as T.Texture | null },
    fabric: { value: rig.cloth.field },
    locks: { value: rig.hair.tips },
    nape: { value: rig.neck },
    sight: { value: rig.sight },
    relaxed: { value: rig.resting.sections },
    support: { value: rig.support },
    attention: { value: rig.attention },
    expressions: { value: null as T.Texture | null },
    section: { value: rig.sleeve },
    wristCloth: { value: rig.cuff.state },
    palmColor: { value: null as T.Texture | null },
    elbows: { value: null as T.Texture | null },
    expression: { value: rig.expression },
    ribs: { value: rig.ribs },
    spine: { value: rig.spine },
    portrait: { value: null as T.Texture | null },
    textile: { value: null as T.Texture | null },
    faces: { value: null as T.Texture | null },
    tick: { value: 0 },
    lean: { value: new T.Vector4() },
    present: { value: new T.Vector3() },
  };
  const material = new T.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms,
    side: T.DoubleSide,
  });
  const controller = new AbortController();
  let geometry: T.BufferGeometry | undefined;
  const owned = new Set<T.Texture>();
  const release = () => {
    controller.abort();
    for (const texture of owned) texture.dispose();
    owned.clear();
  };
  const binary = async (path: string) => {
    const res = await fetch(path, { signal: controller.signal });
    if (!res.ok) throw Error("Models unavailable");
    return res.arrayBuffer();
  };
  function load(source: Promise<ArrayBuffer>) {
    const textures = [
      seated,
      portraits,
      wardrobe,
      sleeves,
      expressions,
      laughing,
    ].map((url) =>
      loader.loadAsync(url).then((texture) => {
        if (controller.signal.aborted) texture.dispose();
        else owned.add(texture);
        texture.colorSpace = T.SRGBColorSpace;
        return texture;
      }),
    );
    return Promise.all([
      binary(mesh),
      binary(palm),
      source,
      ...textures,
    ] as const)
      .then(([buf, hand, data, fabric, faces, portrait, elbows, gaze, joy]) => {
        if (controller.signal.aborted) return;
        uniforms.portrait.value = portrait;
        uniforms.elbows.value = elbows;
        uniforms.expressions.value = gaze;
        uniforms.laugh.value = joy;
        uniforms.textile.value = fabric;
        uniforms.faces.value = faces;
        geometry = build(buf, hand, data);
        rig.dressed = true;
        const model = new T.Mesh(geometry, material);
        model.renderOrder = 52;
        model.frustumCulled = false;
        scene.add(model);
        loaded();
      })
      .catch(() => {
        // A failed portrait must not retain the rest of the textures.
        release();
      });
  }
  return {
    uniforms,
    rig,
    load,
    dispose() {
      release();
      geometry?.dispose();
      material.dispose();
    },
  };
}
