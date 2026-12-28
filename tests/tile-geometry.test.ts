import { test } from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { tileShell } from "../client/tile-geometry.js";

test("the pressed seam costs no extra triangles across the lit and two shadow passes", () => {
  const detail = tileShell(),
    proxy = tileShell(true);
  assert.ok(
    (detail.index!.count + proxy.index!.count * 2) / 3 <= 252 + 140 * 2,
  );
  for (const geo of [detail, proxy]) {
    const { position, normal } = geo.attributes;
    geo.computeBoundingBox();
    const size = geo.boundingBox!.getSize(new Vector3());
    assert.ok(size.distanceTo(new Vector3(0.84, 1.14, 0.48)) < 1e-6);
    const edges = new Map<string, number>(),
      index = geo.index!;
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3(),
      n = new Vector3();
    for (let i = 0; i < index.count; i += 3) {
      for (let j = 0; j < 3; j++) {
        const start = index.getX(i + j);
        const end = index.getX(i + ((j + 1) % 3));
        const key = start + "-" + end;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
      a.fromBufferAttribute(position, index.getX(i));
      b.fromBufferAttribute(position, index.getX(i + 1));
      c.fromBufferAttribute(position, index.getX(i + 2));
      n.fromBufferAttribute(normal, index.getX(i));
      assert.ok(
        b.sub(a).cross(c.sub(a)).dot(n) > 0,
        "folded or degenerate face",
      );
    }
    for (const [key, value] of edges) {
      assert.equal(value, 1);
      assert.equal(edges.get(key.split("-").reverse().join("-")), 1);
    }
    geo.dispose();
  }
});
