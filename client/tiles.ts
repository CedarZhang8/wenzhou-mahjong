import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
export const tileName = (kind: string) =>
  kind[0] === "z"
    ? ({ z1: "东风", z2: "南风", z3: "西风", z4: "北风", z7: "白板" }[kind] ??
      kind)
    : `${["", "一", "二", "三", "四", "五", "六", "七", "八", "九"][Number(kind[1])]}${{ m: "万", p: "筒", s: "条" }[kind[0]]}`;
export function tileAsset(kind: string) {
  const stem =
    kind[0] === "z"
      ? { z1: "Ton", z2: "Nan", z3: "Shaa", z4: "Pei", z7: "Haku" }[kind]
      : ({ m: "Man", p: "Pin", s: "Sou" }[kind[0]] ?? "Man") + kind[1];
  return `/tiles/${stem}.svg`;
}
export class TileFactory {
  constructor(private changed: () => void = () => {}) {}
  readonly geometry = new RoundedBoxGeometry(0.82, 1.13, 0.48, 2, 0.065);
  readonly backGeometry = new RoundedBoxGeometry(0.8, 1.11, 0.14, 2, 0.05);
  readonly faceGeometry = new THREE.PlaneGeometry(0.69, 0.97);
  readonly ivory = new THREE.MeshStandardMaterial({
    color: 0xf6edd6,
    roughness: 0.32,
    metalness: 0,
  });
  readonly back = new THREE.MeshStandardMaterial({
    color: 0x264d3b,
    roughness: 0.32,
    metalness: 0.05,
  });
  readonly faces = new Map<string, THREE.MeshStandardMaterial>();
  readonly loader = new THREE.TextureLoader();
  make(kind?: string) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.geometry, this.ivory);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);
    const back = new THREE.Mesh(this.backGeometry, this.back);
    back.position.z = -0.23;
    back.castShadow = true;
    group.add(back);
    if (kind) {
      let mat = this.faces.get(kind);
      if (!mat) {
        const map = this.loader.load(tileAsset(kind), this.changed);
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 8;
        mat = new THREE.MeshStandardMaterial({
          map,
          transparent: true,
          roughness: 0.55,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        });
        this.faces.set(kind, mat);
      }
      const face = new THREE.Mesh(this.faceGeometry, mat);
      face.position.z = 0.246;
      group.add(face);
    }
    return group;
  }
  dispose() {
    this.geometry.dispose();
    this.backGeometry.dispose();
    this.faceGeometry.dispose();
    this.ivory.dispose();
    this.back.dispose();
    this.faces.forEach((m) => {
      m.map?.dispose();
      m.dispose();
    });
  }
}
export function surfaceTexture(type: "felt" | "wood") {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(256, 256);
  let state = 928371;
  const noise = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4,
        n = noise(),
        grain =
          type === "wood" ? Math.sin(y * 0.42 + Math.sin(x * 0.04) * 2) * 8 : 0;
      const base = type === "felt" ? [40, 77, 67] : [66, 44, 31];
      for (let j = 0; j < 3; j++)
        img.data[i + j] =
          base[j] + (n - 0.5) * (type === "felt" ? 16 : 22) + grain;
      img.data[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(type === "felt" ? 12 : 3, type === "felt" ? 12 : 2);
  return texture;
}
export function diceTexture(value: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#f4ead1";
  ctx.fillRect(0, 0, 128, 128);
  const spots: Record<number, number[][]> = {
    1: [[1, 1]],
    2: [
      [0, 0],
      [2, 2],
    ],
    3: [
      [0, 0],
      [1, 1],
      [2, 2],
    ],
    4: [
      [0, 0],
      [2, 0],
      [0, 2],
      [2, 2],
    ],
    5: [
      [0, 0],
      [2, 0],
      [1, 1],
      [0, 2],
      [2, 2],
    ],
    6: [
      [0, 0],
      [2, 0],
      [0, 1],
      [2, 1],
      [0, 2],
      [2, 2],
    ],
  };
  ctx.fillStyle = value === 1 || value === 4 ? "#9d3d32" : "#23362d";
  for (const [x, y] of spots[value]) {
    ctx.beginPath();
    ctx.arc(30 + x * 34, 30 + y * 34, 10, 0, Math.PI * 2);
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}
