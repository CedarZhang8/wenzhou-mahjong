import * as T from "three";
import { Daylight } from "../client/daylight";

// Run inside a real WebGL context. The centre texel is covered both by
// a resting tile and by a sleeve above it. Neither may erase the other.
export function measureShadows() {
  const renderer = new T.WebGLRenderer();
  renderer.setSize(64, 64, false);
  renderer.setClearColor(0, 0);
  const light = new Daylight(96);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera();
  const geometry = new T.BoxGeometry(0.84, 0.48, 1.14);
  geometry.setAttribute(
    "extent",
    new T.InstancedBufferAttribute(new Float32Array([0.42, 0.24, 0.57]), 3),
  );
  const material = new T.MeshBasicMaterial();
  const tile = new T.InstancedMesh(geometry, material, 1);
  tile.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0.24, 0));
  const hand = new T.Mesh(new T.BoxGeometry(0.9, 0.43, 0.83), material);
  hand.position.y = 1.78;
  tile.layers.set(1);
  hand.layers.set(1);
  tile.frustumCulled = hand.frustumCulled = false;
  scene.add(tile, hand);
  function pixel(low: boolean, high: boolean, order = 0) {
    tile.visible = low;
    hand.visible = high;
    hand.renderOrder = order;
    light.render(renderer, scene, camera);
    const data = new Uint8Array(4);
    const { contact } = light as unknown as { contact: T.WebGLRenderTarget };
    renderer.readRenderTargetPixels(contact, 48, 48, 1, 1, data);
    return Array.from(data);
  }
  try {
    return {
      ground: pixel(true, false),
      raised: pixel(false, true),
      both: pixel(true, true, 1),
      reverse: pixel(true, true, -1),
      empty: pixel(false, false),
    };
  } finally {
    light.dispose();
    tile.dispose();
    geometry.dispose();
    hand.geometry.dispose();
    material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
