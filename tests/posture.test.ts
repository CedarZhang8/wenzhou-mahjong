import {
  floorHeight,
  footing,
  shoeRows,
  soleContacts,
} from "../client/footwear.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { Vector3, Vector4 } from "three";
import { Posture } from "../client/posture.js";
import { HairMotion } from "../client/hair.js";
import { tray, teacup } from "../client/teacup.js";
import { Drape } from "../client/drape.js";
import { collarLeaf } from "../client/garment.js";

const still = new Vector4(-1, 0, 0, 0);
const finite = (p: Vector4 | Vector3) => p.toArray().every(Number.isFinite);

test("tea and the recessed cup rest face the skylight, with the foot facing down", () => {
  const points: Vector3[] = [],
    parts: number[] = [],
    indices: number[] = [];
  teacup(0, indices, (p, part) => {
    points.push(p.clone());
    parts.push(part);
  });
  const seen = new Set<number>();
  for (let i = 0; i < indices.length; i += 3) {
    const index = indices[i],
      part = parts[index];
    const a = points[index],
      b = points[indices[i + 1]],
      c = points[indices[i + 2]];
    const h = part === 10 ? -1.545 : 0;
    if ([a, b, c].some((p) => p.y !== h)) continue;
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    assert.ok(part === 10 ? normal.y < 0 : normal.y > 0);
    seen.add(part);
  }
  assert.deepEqual(seen, new Set([10, 11, 12]));
});

test("the three seats notice a manual discard at different times without idle blinking", () => {
  const pose = new Posture();
  const point = new Vector3(3.7, 0.24, -2.65);
  const starts = [Infinity, Infinity, Infinity];
  const strength = [0, 0, 0];
  for (let i = 0; i < 100; i++) {
    const t = i / 60;
    pose.update(1 + t, still, undefined, { point, age: t }, 0.92 - t);
    pose.sight.forEach((g, j) => {
      assert.ok(finite(g));
      if (g.z > 0.019) starts[j] = Math.min(starts[j], t);
      strength[j] = Math.max(strength[j], g.z);
      if (t > 0.92) assert.equal(pose.expression[j].x, 0);
    });
    if (i === 20) assert.ok(pose.sight[1].x > 0 && pose.sight[2].x < 0);
  }
  assert.ok(starts[1] < starts[0] && starts[0] < starts[2] && starts[1] > 0.08);
  assert.ok(strength.every((x) => x > 0.29 && x < 0.57));
  assert.ok(pose.sight.every((g) => g.lengthSq() === 0));
  pose.update(0.56, still, undefined, undefined, 0);
  assert.equal(pose.expression[0].x, 0);
});

test("the player follows the visible wall cut and settles without a clock jump", () => {
  for (const side of [1, 2, 3]) {
    const pose = new Posture();
    const arm = new Vector4(side, 1, 1, 1);
    const gaze = pose.sight[side - 1];
    const loc = new Vector3(7.2, 0.72, 4.71).applyAxisAngle(
      new Vector3(0, 1, 0),
      ((2 - side) * Math.PI) / 2,
    );
    for (let i = 0; i <= 20; i++) pose.update(i / 60, arm, loc);
    assert.ok(gaze.x > 0.25 && gaze.z > 0.79 && gaze.y > 0.26 && gaze.y < 0.64);
    assert.ok(
      pose.sight.every((v, i) => finite(v) && (i === side - 1 || v.z < 0.55)),
    );
    const previous = gaze.clone();
    const reverse = loc.clone().negate();
    pose.update(20 / 60, arm, reverse);
    assert.deepEqual(gaze, previous);
    pose.update(21 / 60, arm, reverse);
    assert.ok(gaze.x > 0 && gaze.x < previous.x && gaze.w < previous.w);
    for (let i = 22; i <= 40; i++) pose.update(i / 60, arm, reverse);
    assert.ok(gaze.x < -0.25);
    for (let i = 41; i <= 94; i++) pose.update(i / 60, still);
    assert.equal(gaze.lengthSq(), 0);
    pose.update(1.89, still);
    assert.ok(pose.sight.every((v) => v.lengthSq() === 0));
  }
});

test("the observers settle independently after a draw and reset on a time jump", () => {
  const live = new Posture(),
    control = new Posture(),
    lift = new Vector4(0, 1, 1, 1);
  const point = new Vector3(4, 1.4, 5.1);
  const onset = [Infinity, Infinity, Infinity];
  for (let frame = 0; frame < 180; frame++) {
    const t = frame / 60;
    live.update(t, frame < 71 ? lift : still, frame < 71 ? point : undefined);
    control.update(t, still);
    for (let seat = 0; seat < 3; seat++) {
      const delta = Math.abs(live.spine[seat].w - control.spine[seat].w);
      if (delta > 0.03) onset[seat] = Math.min(onset[seat], t);
      if (frame > 165) assert.ok(delta < 1e-6);
    }
  }
  assert.ok(onset[1] < onset[0] && onset[0] < onset[2] && onset[2] < 1.6);
  live.update(3.01, lift, point);
  live.update(4.61, still);
  control.update(4.61, still);
  for (let i = 0; i < 3; i++) assert.deepEqual(live.spine[i], control.spine[i]);
});

test("long draws bring the shoulder forward only as the wrist extends", () => {
  const y = new Vector3(0, 1, 0);
  for (const side of [1, 2, 3])
    for (const direction of [-1, 1]) {
      const pose = new Posture();
      const axis = ((2 - side) * Math.PI) / 2;
      const far = new Vector3(6.88 * direction, 0.71, 5.1).applyAxisAngle(
        y,
        axis,
      );
      const near = new Vector3(6.88 * direction, 0.71, -7.98).applyAxisAngle(
        y,
        axis,
      );
      const lean = new Vector4(side, -direction, 1, 0);
      const joint = (point: Vector3) => {
        pose.update(12.57, lean, point);
        return pose.shoulder(lean).applyAxisAngle(y, -axis);
      };
      assert.deepEqual(joint(far), joint(near));
      lean.w = 1;
      const short = joint(near),
        reach = joint(far);
      assert.ok(finite(reach) && reach.z > short.z + 0.36);
      assert.ok(reach.y > 1.4 && reach.z < -7.86);
      assert.ok((reach.x - short.x) * direction > 0.21);
    }
});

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

test("a turn travels from the collar to the breast, then relaxes with the hem anchored", () => {
  const pose = Array.from({ length: 3 }, () => new Vector4(0, 0, 0, 0));
  const prop = new Vector4(1, 1, 0, 0);
  const neck = new Vector4(0, 0, 0, 0);
  const shirt = new Drape();
  for (let i = 0; i < 90; i++) {
    neck.z = i > 0 && i < 19 ? 1 : 0;
    shirt.step(i / 30, pose, pose, prop, still, neck);
    const [hem, breast, shoulder] = [54, 64, 74].map((k) => shirt.field[k]);
    assert.equal(hem.x ** 2 + hem.y ** 2 + hem.z ** 2, 0);
    assert.ok(shirt.field.slice(0, 50).every((p) => p.lengthSq() === 0));
    if (i === 3) assert.ok(Math.abs(shoulder.y) > 2 * Math.abs(breast.y));
    if (i === 15)
      assert.ok(breast.w > 0.15, "compression should gather across the torso");
    if (i === 21) assert.ok(Math.abs(breast.y) > 2 * Math.abs(shoulder.y));
  }
  assert.ok(shirt.field.every((p) => p.length() < 0.001));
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

test("each seated guest plants both soles, with clearance for the other feet", () => {
  const footprints = soleContacts();
  assert.equal(footprints.length, 24);
  const earlier: Vector3[][] = [];
  for (const side of [-1, 0, 1] as const) {
    for (const sign of [-1, 1]) {
      const shoe = footing(side, sign);
      const outline: Vector3[] = [];
      let planted = 0;
      for (const [row] of shoeRows.entries()) {
        for (let j = 0; j < 20; j++) {
          const [x, y, z] = shoe.section(row, (j * Math.PI) / 10);
          const p = new Vector3(x, y, z).applyAxisAngle(
            new Vector3(0, 1, 0),
            (-side * Math.PI) / 2,
          );
          p.x += side * 14.93;
          if (!side) p.z -= 15.92;
          assert.ok(finite(p) && y >= floorHeight);
          if (y === floorHeight) planted++;
          if (row === 1) outline.push(p);
        }
      }
      assert.ok(planted >= 12);
      const offset = 4 * earlier.length;
      for (const end of [0, 2]) {
        const point = new Vector3(
          footprints[offset + end],
          floorHeight,
          footprints[offset + end + 1],
        );
        assert.ok(outline.some((v) => v.distanceTo(point) < 1.22));
      }
      for (const other of earlier)
        for (const p of other)
          assert.ok(outline.every((q) => q.distanceTo(p) > 0.28));
      earlier.push(outline);
    }
  }
});
