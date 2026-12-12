import assert from "node:assert/strict";
import { test } from "node:test";
import { Vector3, Vector4 } from "three";
import { Posture } from "../client/posture.js";
import { HairMotion } from "../client/hair.js";
import { tray } from "../client/teacup.js";
import { Drape } from "../client/drape.js";
import { collarLeaf } from "../client/garment.js";

const still = new Vector4(-1, 0, 0, 0);
const finite = (p: Vector4 | Vector3) => p.toArray().every(Number.isFinite);

test("elbow preserves a continuous transported frame at the cuff and inside bend", () => {
  const rig = new Posture();
  const u = new Vector3(),
    v = new Vector3(),
    axis = new Vector3(),
    cross = new Vector3();
  for (let frame = 0; frame < 20 * 24; frame++) {
    rig.update(frame / 24, still);
    const sections = rig.resting.sections;
    for (let i = 0; i < sections.length; i += 3) {
      const center = sections[i];
      assert.ok(finite(center) && center.w > 0.45 && center.w < 1.6);
      u.copy(sections[i + 1]);
      v.copy(sections[i + 2]);
      assert.ok(
        Math.abs(u.length() - 1) < 1e-6 && Math.abs(v.length() - 1) < 1e-6,
      );
      assert.ok(Math.abs(u.dot(v)) < 1e-6);
      const previous = sections[Math.max(i - 3, 0)];
      const next = sections[Math.min(i + 3, sections.length - 3)];
      axis.subVectors(next, previous).normalize();
      assert.ok(cross.crossVectors(u, v).dot(axis) > 0.999);
      if (i) assert.ok(u.dot(sections[i - 2]) > 0.75);
    }
  }
});

test("loose hair lags a turn, settles and resets after an interrupted clock", () => {
  const locks = new HairMotion();
  locks.step(0, 0.23, 0.15, 0.13, 0);
  locks.step(1 / 30, 0.46, -0.16, 0.11, 0.04);
  assert.ok(locks.tips.some((v) => v.length() > 0.08));
  for (let frame = 2; frame <= 99; frame++) {
    locks.step(frame / 30, 0.46, -0.16, 0.11, 0.04);
    for (const tip of locks.tips)
      assert.ok(finite(tip) && tip.length() <= 0.369);
  }
  assert.ok(locks.tips.every((v) => v.length() < 0.001));
  locks.step(45, 0.2, 1, 1, 0);
  assert.ok(locks.tips.every((v) => v.length() === 0));
});

test("gaze, upper neck and shoulder settle in order, without drift on a paused frame", () => {
  const rig = new Posture();
  const first = [Infinity, Infinity, Infinity, Infinity];
  for (let i = 0; i < 240; i++) {
    const t = i / 60;
    rig.update(t, still);
    const signals = [
      rig.attention[2].x,
      rig.attention[2].y,
      rig.neck.x,
      rig.neck.z,
    ];
    signals.forEach((value, j) => {
      if (value > 0.45) first[j] = Math.min(first[j], t);
    });
    assert.ok(finite(rig.neck));
  }
  assert.ok(
    first[0] < first[1] &&
      first[1] < first[2] &&
      first[2] < first[3] &&
      first[3] < 2,
  );
  rig.update(1.4, still);
  const paused = rig.neck.clone();
  rig.update(1.4, still);
  assert.deepEqual(rig.neck, paused);
  rig.update(1.4, new Vector4(3, 1, 1, 0));
  assert.equal(rig.neck.lengthSq(), 0);
});

test("a reach loads only its own panel, while the hem stays pinned", () => {
  const cloth = new Drape();
  const pose = Array.from({ length: 3 }, () => new Vector4(0, 0, 0, 0));
  cloth.step(0, pose, pose, new Vector4(1, 1, 0, 0), still);
  for (let frame = 1; frame <= 60; frame++) {
    cloth.step(
      frame / 30,
      pose,
      pose,
      new Vector4(1, 1, 0, 0),
      new Vector4(2, -1, 0.92, 0.8),
    );
    for (const [i, p] of cloth.field.entries()) {
      assert.ok(finite(p) && Math.abs(p.w) <= 1);
      if (i < 25 || i >= 50) assert.equal(p.lengthSq(), 0);
      if (i % 25 < 5) assert.equal(p.x * p.x + p.y * p.y + p.z * p.z, 0);
    }
  }
  assert.ok(cloth.field[49].y > 0.25);
  const worn = cloth.field.map((p) => p.toArray());
  cloth.step(2, pose, pose, still, still);
  assert.deepEqual(
    cloth.field.map((p) => p.toArray()),
    worn,
  );
});

test("collar leaves have continuous triangles on both sides", () => {
  for (const sign of [-1, 1]) {
    const points: Vector3[] = [],
      indices: number[] = [];
    collarLeaf(sign, 0, indices, (x, y, z) =>
      points.push(new Vector3(x, y, z)),
    );
    assert.ok(indices.length > 0 && indices.length % 3 === 0);
    const u = new Vector3(),
      v = new Vector3();
    for (let i = 0; i < indices.length; i += 3) {
      const a = points[indices[i]],
        b = points[indices[i + 1]],
        c = points[indices[i + 2]];
      const n = u.subVectors(b, a).cross(v.subVectors(c, a));
      assert.ok(finite(n) && n.length() > 1e-7);
      assert.ok(a.distanceTo(b) < 0.65 && a.distanceTo(c) < 0.65);
    }
  }
});

test("a drink follows world gravity, clears the rack, and does not move on a repeated frame", () => {
  const rig = new Posture();
  let maxTilt = 0;
  for (let frame = 0; frame <= 24 * 39; frame++) {
    const t = frame / 24;
    const reach = Math.max(0, Math.sin(t * 1.54));
    const lean = new Vector4(1, 1, reach, reach);
    rig.update(t, lean);
    const { world, center, grip, surface, wrist } = rig.tea;
    assert.ok([world, center, grip, surface, wrist].every(finite));
    // Clear the tiles when crossing above the rack. At the end of
    // the motion the base is *below* the rail on the outboard tray.
    assert.ok(
      world.x + 1.39 < -9.12 || world.y - 1.82 > 1.2,
      "cup base over rack at " + t.toFixed(2),
    );
    const phase = t % 37.41;
    if (phase >= 1.8 && phase <= 35.39) {
      assert.ok(Math.abs(world.x - (tray.z - 14.93)) < 1e-8);
      assert.ok(Math.abs(world.y - 1.545 - tray.y) < 1e-8);
      assert.ok(Math.abs(world.z + tray.x) < 1e-8);
      if (phase > 4 && phase < 33) {
        assert.ok(rig.tea.handWorld.distanceTo(world) > 3.21);
        assert.ok(Math.hypot(surface.x, surface.y) < 0.005);
      }
    }
    const tilt = Math.hypot(surface.x, surface.y);
    maxTilt = Math.max(tilt, maxTilt);
    assert.ok(surface.z + 0.938 * tilt < 1.56);
    if (frame % 12 === 0) {
      const checkpoint = [...world.toArray(), ...surface.toArray()];
      rig.update(t, lean);
      assert.deepEqual([...world.toArray(), ...surface.toArray()], checkpoint);
    }
  }
  assert.ok(maxTilt > 0.4);
});

test("a split in the skin texture does not create a crease in a continuous surface", async () => {
  const { SkinSurface } = await import("../client/skin-surface.js");
  const { BufferAttribute } = await import("three");
  const vertices = new Int16Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1,
  ]);
  const triangles = new Uint16Array([0, 1, 2, 3, 4, 5]);
  const normals = new BufferAttribute(
    new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0]),
    3,
  );
  const weld = new SkinSurface();
  weld.add(0, vertices, triangles, true);
  weld.resolve(normals);
  const v = (i: number) => new Vector3().fromBufferAttribute(normals, i);
  assert.ok(v(0).equals(v(3)) && v(2).equals(v(4)));
  assert.ok(v(1).distanceTo(v(5)) > 0.5);
  for (let i = 0; i < 6; i++) assert.ok(Math.abs(1 - v(i).length()) < 1e-5);
});

test("the forearm follows the grip through the sip and the later weight shifts", () => {
  const rig = new Posture(),
    direction = new Vector3(),
    elbow = new Vector3(),
    palm = new Vector3();
  const v = rig.resting.sections;
  for (let i = 0; i < 24 * 39; i++) {
    rig.update(i / 24, still);
    direction.copy(v[66]).sub(elbow.copy(v[48])).normalize();
    // The four fingers point along the decreasing local x axis.
    // The heel of the palm is about a fifth of a palm length lower.
    const arm = rig.resting;
    assert.ok(Math.abs(arm.shoulder.distanceTo(arm.elbow) - 5.864) < 1e-7);
    assert.ok(Math.abs(arm.elbow.distanceTo(rig.tea.wrist) - 5.046) < 1e-7);
    palm.set(-1, 0.21, 0).normalize().applyQuaternion(rig.tea.hand);
    assert.ok(
      direction.dot(palm) > Math.cos(Math.PI / 4),
      "crease at frame " + i,
    );
  }
});
