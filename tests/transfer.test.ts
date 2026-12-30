import { test } from "node:test";
import assert from "node:assert/strict";
import { Vector3, Vector4, Object3D, PerspectiveCamera } from "three";
import { approachVector, progress } from "../client/transfer.js";
import { overlap } from "../shared/tile-overlap.js";
import { frameTable, HandShutter } from "../client/camera.js";
import { Movements, type Transfer } from "../client/movements.js";
import { NEAR_RACK, tableRow } from "../shared/hand-row.js";
import { rackSlotX } from "../client/placement.js";

test("changing the lens never drags a stationary sleeve across the cup", () => {
  const path = new HandShutter(),
    camera = new PerspectiveCamera(),
    swipe = new Vector4();
  const still = new Vector3(-9, 3, -2);
  for (const side of [-1, 2]) {
    for (const pitch of [27, 31, 78, 34, 62]) {
      frameTable(
        camera,
        pitch === 34 ? 1249 : 1280,
        720,
        pitch,
        98,
        pitch === 78 ? 7 : -1,
      );
      assert.equal(path.track(camera, side, still, 1000 / 24, swipe), false);
    }
    // Use a gentle motion to measure exposure below the safety limit.
    const next = still.clone().add(new Vector3(0.31, 0, 0));
    frameTable(camera, 1249, 585, 32, 94, 0);
    assert.equal(path.track(camera, side, next, 16.7, swipe), true);
    const expected = next
      .clone()
      .project(camera)
      .sub(still.clone().project(camera));
    assert.ok(
      Math.abs(swipe.x - (expected.x * (side < 0 ? 8.25 : 6.75)) / 16.7) < 1e-7,
    );
    assert.equal(path.track(camera, side, still, 420, swipe), false);
    assert.equal(path.track(camera, side, undefined, 16, swipe), false);
    assert.equal(path.track(camera, side, next, 16, swipe), false);
  }
});

test("rapid reaches preserve a readable face at the grip depth across viewing angles", () => {
  for (const [width, height, pitch, zoom, yaw] of [
    [960, 540, 25, 75, -7],
    [1180, 820, 33, 98, 0],
    [1440, 720, 76, 94, 9],
  ]) {
    const camera = new PerspectiveCamera(),
      path = new HandShutter(),
      swipe = new Vector4();
    frameTable(camera, width, height, pitch, zoom, yaw, 38);
    // Project a physical tile lying across the optical plane at each
    // grip. This checks the user-visible length in pixels, including
    // diagonal sweeps on very wide screens.
    const right = new Vector3(0.84, 0, 0).applyQuaternion(camera.quaternion);
    for (const z of [-8.62, 0, 8.62])
      for (const dx of [-4, 0, 4]) {
        const grip = new Vector3(0, 1.07, z);
        const from = grip.clone().add(new Vector3(dx, 3.5, -1.2));
        const a = grip.clone().project(camera);
        const b = grip.clone().add(right).project(camera);
        const tilePx =
          Math.hypot((a.x - b.x) * width, (a.y - b.y) * height) / 2;
        path.track(camera, 2, from, 16.67, swipe);
        assert.equal(path.track(camera, 2, grip, 16.67, swipe), true);
        const exposure = Math.hypot(swipe.x * width, swipe.y * height);
        assert.ok(exposure > 0 && exposure <= 0.42 * tilePx + 1e-6);
      }
  }
});

test("even a rapid reach keeps the shutter streak narrower than a near tile", () => {
  const camera = new PerspectiveCamera(),
    path = new HandShutter(),
    swipe = new Vector4();
  frameTable(camera, 1280, 720, 33, 98, 0);
  for (const dt of [8.33, 16.67, 41.67, 76]) {
    path.track(camera, 1, new Vector3(-8, 3, 1), dt, swipe);
    assert.equal(path.track(camera, 1, new Vector3(4, 2, 3), dt, swipe), true);
    const pixels = Math.hypot(swipe.x * 1280, swipe.y * 720);
    assert.ok(pixels <= 34 && pixels > 0);
  }
});

test("a grip crossing the camera plane never seeds a streak on its way back", () => {
  const camera = new PerspectiveCamera(),
    path = new HandShutter(),
    swipe = new Vector4();
  frameTable(camera, 1280, 720, 33, 98);
  const grip = new Vector3(2, 1, 8);
  assert.equal(path.track(camera, 0, grip, 16, swipe), false);
  assert.equal(path.track(camera, 0, camera.position, 16, swipe), false);
  assert.equal(path.track(camera, 0, grip, 16, swipe), false);
  assert.equal(path.track(camera, 0, grip.setX(2.21), 16, swipe), true);
  assert.ok(swipe.toArray().every(Number.isFinite));
});

test("the lens keeps the near and far racks visible at the extremes of the controls", () => {
  const cam = new PerspectiveCamera();
  const p = new Vector3();
  for (const [w, h] of [
    [1440, 808],
    [1249, 584],
    [1180, 700],
    [820, 516],
    [810, 1030],
    [844, 288],
  ]) {
    for (const yaw of [-9, 0, 9])
      for (const pitch of [25, 33, 55, 80]) {
        for (const zoom of [75, 81, 88, 98, 100]) {
          frameTable(cam, w, h, pitch, zoom, yaw);
          if (zoom === 75 && pitch === 25) {
            for (const [x, y, z] of [
              [-12.84, 10.32, 1.02],
              [12.84, 10.32, 1.02],
              [0, 11.94, -14],
            ]) {
              p.set(x, y, z).project(cam);
              assert.ok(
                Math.abs(p.x) < 1 && Math.abs(p.y) < 1,
                "face outside wide lens: " +
                  [w, h, yaw, x, y, z, p.x, p.y].join(),
              );
            }
          }
          for (const x of [-8.08, 8.08])
            for (const z of [-NEAR_RACK - 0.24, NEAR_RACK + 0.54])
              for (const y of [0, 1.17]) {
                p.set(x, y, z).project(cam);
                assert.ok(
                  Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1,
                  `${w}×${h}, pitch ${pitch}, yaw ${yaw}, corner ${x}, ${y}, ${z}: ${p.toArray()}`,
                );
              }
        }
      }
  }
});

test("remote tile friction stops short of its neighbours, preserving the server pose", () => {
  const target = Object.freeze({ x: 0, z: 0, angle: 0 });
  const player = { x: -7, z: 0 };
  const free = approachVector(player, target, []);
  assert.ok(free.x < -0.3);
  const block = { x: -1, z: 0, angle: 0.05 };
  const slide = approachVector(player, target, [block]);
  assert.ok(slide.x > free.x && slide.x < 0);
  for (let i = 0; i <= 100; i++) {
    const t = i / 100;
    assert.equal(
      overlap(
        { x: t * slide.x, z: t * slide.z, angle: slide.angle * t },
        block,
        0.84,
        1.14,
      ),
      null,
    );
  }
  assert.deepEqual(target, { x: 0, z: 0, angle: 0 });
});

test("the hand picks up and releases the tile before withdrawing", () => {
  for (const draw of [false, true]) {
    const { contact, release } = progress(draw, 0);
    assert.equal(progress(draw, -1).along, 0);
    assert.equal(progress(draw, 0).pressure, 0);
    assert.ok(progress(draw, contact).pressure > 0.9);
    const middle = progress(draw, (contact + release) * 0.5);
    assert.ok(middle.lift > 0.99 && middle.pressure === 1);
    for (const end of [release, 1, 2]) {
      const step = progress(draw, end);
      assert.ok(Math.abs(step.lift) < 1e-5);
      assert.equal(step.along, 1);
    }
    assert.equal(progress(draw, 1).pressure, 0);
  }
});

test("an incoming tile never makes the neighbouring pieces open a gap by themselves", () => {
  for (let n = 0; n <= 5; n++) {
    const melds = Array.from({ length: n }, (_, k) => (k % 2 ? 4 : 3));
    const before = tableRow(16 - 3 * n, melds);
    const after = tableRow(17 - 3 * n, melds);
    assert.deepEqual(before.hand, after.hand.slice(0, -1));
    assert.deepEqual(before.melds, after.melds);
  }
});

function actor() {
  const queue = new Movements({ hide() {}, hold() {} } as any);
  const visible = () => {
    const list: Object3D[] = [];
    queue.submit({ add: (obj: Object3D) => list.push(obj) } as any);
    return list;
  };
  const move: Transfer = {
    side: 1,
    draw: false,
    target: "piece",
    from: new Vector3(-8, 0.57, 0),
    to: new Vector3(0, 0.24, 1),
    startYaw: Math.PI / 2,
    endYaw: 0.5,
    startTilt: 0,
    endTilt: -Math.PI / 2,
  };
  return { queue, visible, move };
}

test("a seated draw nudges one adjacent tile without changing its hit box or slot", () => {
  const { queue, visible, move } = actor();
  const source = new Object3D();
  source.position.set(
    6.58,
    0.058 + 0.512 * Math.cos(0.157) + 0.182 * Math.sin(0.157),
    8.62,
  );
  source.rotation.set(-0.157, 0, 0);
  source.userData = { kind: "1s", patina: 0.58 };
  const before = source.position.clone(),
    target = before.clone();
  target.x += 0.94;
  const duration = queue.enqueue(
    {
      ...move,
      side: 0,
      draw: true,
      from: new Vector3(7.18, 0.72, 4.71),
      to: target,
      startYaw: -1.5 * Math.PI,
      endYaw: 0,
      startTilt: Math.PI / 2,
      endTilt: -0.157,
      beside: { id: "next", at: before.clone(), yaw: 0, tilt: -0.157 },
    },
    0,
  );
  const { release } = progress(true, 0, true);
  let nearest = 1,
    maxTilt = 0;
  for (let i = 0; i <= 120; i++) {
    queue.advance(duration * (release + i * 0.002));
    const [tile] = visible(),
      other = queue.rackPose("next", source);
    assert.equal(other.userData, source.userData);
    assert.equal(queue.rackPose("unrelated", source), source);
    const gap = tile.position.x - other.position.x;
    assert.ok(gap > 0.839 && gap < 1.32);
    nearest = Math.min(nearest, gap);
    maxTilt = Math.max(maxTilt, Math.abs(other.rotation.x + 0.157));
    assert.ok(source.position.equals(before));
    if (i === 120) {
      assert.equal(other, source);
      assert.ok(tile.position.distanceTo(target) < 1e-7);
    }
  }
  assert.ok(nearest < 0.861 && maxTilt > 0.052);
  queue.advance(duration * (release + 0.08));
  queue.cancel("next");
  assert.equal(queue.rackPose("next", source), source);
  queue.advance(duration * (release + 0.09));
  assert.equal(queue.rackPose("next", source), source);
});

test("thumb contact follows a spaced draw slot but lets go of a departing neighbour", () => {
  for (const groups of [[], [3], [3, 4, 3, 4, 3]]) {
    const count = 17 - 3 * groups.length;
    const row = tableRow(count, groups).hand;
    const { queue, visible, move } = actor();
    const tile = new Object3D(),
      neighbour = new Object3D();
    const proxies = new Map([
      ["piece", tile],
      ["edge", neighbour],
    ]);
    tile.position.set(
      rackSlotX(row[count - 1], count - 1, count) + 0.0215,
      0.57,
      NEAR_RACK - 0.076,
    );
    neighbour.position.set(
      rackSlotX(row[count - 2], count - 2, count) - 0.0215,
      0.57,
      NEAR_RACK + 0.076,
    );
    const target = tile.position.clone(),
      rest = neighbour.position.clone();
    const duration = queue.enqueue(
      {
        ...move,
        side: 0,
        draw: true,
        to: target,
        beside: { id: "edge", at: rest.clone(), tilt: 0, yaw: 0 },
      },
      0,
    );
    const { release } = progress(true, 0, true);
    queue.advance(duration * (release + 0.077), proxies);
    assert.notEqual(queue.rackPose("edge", neighbour), neighbour);
    assert.ok(neighbour.position.equals(rest));
    assert.ok(tile.position.equals(target));
    neighbour.position.z -= 0.7;
    queue.advance(duration * (release + 0.09), proxies);
    assert.equal(queue.rackPose("edge", neighbour), neighbour);
    queue.advance(duration * 0.966, proxies);
    assert.ok(visible()[0].position.distanceTo(target) < 1e-7);
  }
});

test("a draw tracks the eased insertion slot and live rack angle until handoff", () => {
  const { queue, visible, move } = actor();
  const proxy = new Object3D(),
    edge = new Object3D();
  const proxies = new Map([
    ["piece", proxy],
    ["edge", edge],
  ]);
  const target = new Vector3(7.52, 0.57, NEAR_RACK);
  edge.position.copy(target);
  edge.position.x -= 0.94;
  const duration = queue.enqueue(
    {
      ...move,
      side: 0,
      draw: true,
      from: new Vector3(-5, 0.7, 4),
      to: target,
      endYaw: 0.024,
      endTilt: 0,
      beside: { id: "edge", at: edge.position.clone(), tilt: 0, yaw: 0 },
    },
    0,
  );
  for (let frame = 0; frame < 100; frame++) {
    const change = Math.min(1, Math.max(0, (frame - 52) / 24));
    const tilt = -0.88 * change;
    proxy.position.set(
      target.x - 0.94 * change,
      0.058 + 0.512 * Math.cos(tilt) - 0.182 * Math.sin(tilt),
      NEAR_RACK,
    );
    proxy.rotation.set(tilt, 0.024, 0, "YXZ");
    queue.advance((duration * frame) / 100, proxies);
    if (frame < 92) continue;
    const [tile] = visible();
    assert.ok(tile.position.distanceTo(proxy.position) < 1e-7);
    assert.ok(tile.quaternion.angleTo(proxy.quaternion) < 1e-6);
    assert.equal(queue.rackPose("edge", edge), edge);
  }
  assert.equal(target.x, 7.52);
});

test("the far draw squares up before the final nudge and ends at the exact target", () => {
  const { queue, visible, move } = actor();
  const target = new Vector3(7.52, 0.57, -8.62);
  const duration = queue.enqueue(
    {
      ...move,
      side: 2,
      draw: true,
      from: new Vector3(7.18, 0.72, 4.71),
      to: target,
      startYaw: -1.5 * Math.PI,
      endYaw: -Math.PI,
      startTilt: Math.PI / 2,
      endTilt: 0,
    },
    0,
  );
  const { release } = progress(true, 0);
  const gaps: number[] = [];
  const angles: number[] = [];
  for (const t of [
    release,
    release + 0.068,
    release + 0.094,
    release + 0.118,
  ]) {
    queue.advance(duration * t);
    const [piece] = visible();
    gaps.push(piece.position.distanceTo(target));
    angles.push(Math.abs(Math.sin(piece.rotation.y)));
  }
  assert.ok(gaps[0] > gaps[1] && gaps[1] > gaps[2] && gaps[2] > 0.01);
  assert.ok(angles[0] > 0.25 && angles[1] < angles[0] * 0.5);
  assert.ok(gaps[3] < 1e-6 && angles[3] < 1e-6);
});

test("one physical piece throughout a fast discard → pung, even in a delayed snapshot", () => {
  const { queue, visible, move } = actor();
  const end = queue.enqueue(move, 1000) + 1000;
  const finish =
    queue.enqueue(
      {
        ...move,
        claim: true,
        draw: true,
        side: 2,
        from: move.to,
        to: new Vector3(3, 0.24, -8),
        startTilt: -Math.PI / 2,
      },
      1100,
    ) + 1100;
  assert.ok(finish > end);
  for (let t = 1100; t < finish; t += 10) {
    queue.advance(t);
    const pieces = visible();
    assert.equal(pieces.length, 1);
    if (Math.abs(t - end) < 45)
      assert.ok(pieces[0].position.distanceTo(move.to) < 0.005);
  }
  assert.ok(queue.advance(finish + 1));
  assert.equal(visible().length, 0);
});

test("bursts shorten the remaining reach without dropping a tile or jumping mid-grasp", () => {
  const { queue, visible, move } = actor();
  const first = queue.enqueue(move, 0);
  const now = first * 0.49;
  queue.advance(now);
  const held = visible()[0];
  const before = held.position.clone();
  const rotation = held.quaternion.clone();
  let remaining = 0;
  for (let i = 0; i < 4; i++)
    remaining = queue.enqueue(
      { ...move, draw: i % 2 === 0, target: "r" + i },
      now,
    );
  assert.ok(remaining <= 2200);
  queue.advance(now);
  assert.equal(visible().length, 5);
  assert.ok(held.position.distanceTo(before) < 1e-9);
  assert.ok(held.quaternion.angleTo(rotation) < 1e-6);
  for (const waiting of visible().slice(1))
    assert.deepEqual(waiting.position, move.from);
  const counts = new Set<number>();
  for (let t = now; t < now + remaining + 10; t += 8) {
    queue.advance(t);
    counts.add(visible().length);
  }
  assert.deepEqual([...counts], [5, 4, 3, 2, 1, 0]);
});

test("an instant discard keeps one anonymous back until the reveal", () => {
  const { queue, visible, move } = actor();
  const time = queue.enqueue(
    {
      ...move,
      draw: true,
      target: "loose",
      from: new Vector3(0, 0.72, -7),
      to: move.from,
      endTilt: 0,
      endYaw: move.startYaw,
    },
    0,
  );
  queue.advance(time / 2);
  const back = visible()[0];
  queue.handoff("loose", move.target);
  queue.reconcile(new Set([move.target]), time / 2);
  queue.enqueue({ ...move, kind: "m3" }, time / 2);
  queue.advance(time * 0.7);
  assert.deepEqual(visible(), [back]);
  assert.equal(back.userData.kind, undefined);
  queue.advance(time + 5);
  assert.equal(visible().length, 1);
  assert.equal(visible()[0].userData.kind, "m3");
  assert.ok(visible()[0].position.distanceTo(move.from) < 0.001);
});

test("cancelled work does not leave a delay before a queued draw", () => {
  const { queue, visible, move } = actor();
  queue.enqueue(move, 0);
  queue.enqueue({ ...move, draw: true, target: "next" }, 20);
  assert.equal(queue.arriving("next"), true);
  queue.cancel(move.target, 60);
  queue.advance(620);
  assert.ok(visible()[0].position.distanceTo(move.from) > 0.2);
  queue.advance(1110);
  assert.equal(queue.arriving("next"), false);
  queue.advance(1300);
  assert.equal(queue.busy, false);
});

test("the authoritative layout supersedes a stale queued motion", () => {
  const { queue, visible, move } = actor();
  queue.enqueue(move, 0);
  queue.enqueue({ ...move, side: 0, draw: true, target: "self" }, 0);
  queue.reconcile(new Set(["self"]));
  assert.ok(!queue.has("piece"));
  queue.cancel("self");
  assert.equal(visible().length, 0);
  assert.equal(queue.busy, false);
});

import { diePose, faceValues } from "../client/dice.js";

test("the opening dice land on the committed sides from every seat", () => {
  const normals = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  for (let seat = 0; seat < 4; seat++)
    for (let face = 1; face <= 6; face++) {
      for (let i = 0; i < 2; i++) {
        const { center, rotation } = diePose(i, face, seat, 1000);
        const normal = new Vector3()
          .fromArray(normals[faceValues.indexOf(face)])
          .applyQuaternion(rotation);
        assert.ok(normal.y > 0.999999);
        assert.ok(Math.abs(center.y - 0.307) < 1e-6);
      }
      for (let ms = 0; ms < 1000; ms += 20) {
        const a = diePose(0, face, seat, ms),
          b = diePose(1, 7 - face, seat, ms);
        assert.ok(a.center.y >= 0.307 - 1e-6 && b.center.y >= 0.307 - 1e-6);
        assert.ok(a.center.distanceTo(b.center) > 0.85);
      }
    }
});

import { CuffMotion, Sleeve } from "../client/sleeve.js";
import { Posture } from "../client/posture.js";
import { Vector4, MathUtils } from "three";
import { positionHand } from "../client/grasp.js";

test("a reaching sleeve ends at a shoulder inside the corresponding jacket", () => {
  const rig = new Posture(),
    lean = new Vector4();
  for (const seat of [1, 2, 3]) {
    for (const mirror of [-1, 1])
      for (let step = 0; step <= 50; step++) {
        const t = step / 50;
        lean.set(seat, mirror, Math.sin(t * Math.PI), t);
        rig.update(t * 18, lean);
        const anchor = rig.shoulder(lean);
        const local = anchor
          .clone()
          .applyAxisAngle(new Vector3(0, 1, 0), (seat * Math.PI) / 2);
        assert.ok(local.x * mirror > 1.4 && local.x * mirror < 5.31);
        assert.ok(
          local.z > 8 && local.z < 17.9 && local.y > 1.7 && local.y < 7.4,
        );
      }
  }
});

test("a folded arm stays by the chest while the wrist leaves the lap", () => {
  const sleeve = new Sleeve();
  const axis = new Vector3(0, 1, 0),
    through = new Vector3(0, 0, -1),
    pole = new Vector3(0.529, -1, -0.645);
  const wrist = new Vector3(),
    shoulder = new Vector3(3.49, 4.8, -15.42);
  const probe = new Vector3();
  for (const seat of [1, 2, 3]) {
    const turn = (2 - seat) * Math.PI * 0.5;
    for (let t = 0; t <= 1.01; t += 0.04) {
      wrist.set(
        5.2 - t * 0.83,
        0.51 + 2.15 * t + 1.8 * Math.sin(Math.PI * t),
        -14.9 + 3.7 * t,
      );
      sleeve.fit(
        wrist.applyAxisAngle(axis, turn),
        through.clone().applyAxisAngle(axis, turn),
        shoulder.clone().applyAxisAngle(axis, turn),
        pole.clone().applyAxisAngle(axis, turn),
        1,
        seat,
      );
      const points = sleeve.geometry.getAttribute("position");
      for (let j = 0; j < points.count; j++) {
        probe.fromBufferAttribute(points, j).applyAxisAngle(axis, -turn);
        assert.ok(probe.y < shoulder.y + 1.98 && probe.z > shoulder.z - 3.05);
      }
    }
  }
  sleeve.geometry.dispose();
});

test("a wrist moves outside the upper arm during pickup and the return to the lap", () => {
  const camera = new PerspectiveCamera();
  frameTable(camera, 960, 540, 25, 75, -7);
  const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
  const up = v(0, 1),
    hand = new Object3D(),
    wrist = v(),
    cloth = new Sleeve();
  const point = (x: Vector4) => v(x.x, x.y, x.z);
  for (const [side, draw, source, destination, from, to] of [
    [1, false, [-8.62, 0.57, 7.52], [-4.4, 0.24, 0.83], -Math.PI / 2, -1.26],
    [
      3,
      false,
      [8.62, 0.57, 7.52],
      [4.78, 0.24, 1.29],
      (-3 * Math.PI) / 2,
      -1.29,
    ],
    [2, false, [7.52, 0.57, -8.62], [-0.5, 0.24, -3.9], -Math.PI, -0.63],
    [
      3,
      true,
      [7.27, 0.24, 5.588],
      [8.62, 0.57, 7.52],
      (-3 * Math.PI) / 2,
      (-3 * Math.PI) / 2,
    ],
    [
      2,
      true,
      [7.18, 0.72, 4.71],
      [7.52, 0.57, -8.62],
      (-3 * Math.PI) / 2,
      -Math.PI,
    ],
  ] as const) {
    const pose = new Posture();
    const priorElbow = v();
    let frames = 0;
    const hold = (
      pivot: Vector3,
      side: number,
      yaw: number,
      _curl: number,
      tilt: number,
      roll: number,
      mirror: number,
      active: number,
      piece: Object3D,
      _force: number,
      t: number,
    ) => {
      positionHand(hand, pivot, side, yaw, tilt, roll, mirror);
      hand.updateMatrix();
      const angle = -Math.PI * 0.5 * side;
      wrist.set(0.052, -0.029, 0.45).applyMatrix4(hand.matrix);
      const local = wrist.clone().applyAxisAngle(up, -angle);
      const lean = new Vector4(
        side,
        mirror,
        active,
        MathUtils.smoothstep(12 - local.z, 2, 14),
      );
      pose.update(1.2 + t * 1.4, lean, piece.position);
      if (active <= 0.46) return;
      const through = v(0, 0, 1).applyQuaternion(hand.quaternion);
      const pole = v(mirror * 0.529, -1, 0.645).applyAxisAngle(up, angle);
      cloth.fit(
        wrist,
        through,
        pose.shoulder(lean),
        pole,
        active,
        side,
        pose.sleeve,
        true,
      );
      // Three vectors per cross section. Sample from the shoulder seam
      // through the biceps, then compare the cuff axis near the hand.
      if (side === 1 && !draw && t >= 0.19 && t <= 0.79) {
        // The cuff tracks the wrist and the shoulder moves with the
        // torso. Their chord gets short on a fold, but the length of
        // the actual garment through the elbow must remain stable.
        let arc = 0;
        for (let j = 0; j < 39; j += 3)
          arc += point(pose.sleeve[j]).distanceTo(point(pose.sleeve[j + 3]));
        assert.ok(arc > 10 && arc < 12.5, "sleeve length " + arc + " at " + t);
      }
      if (side === 1 && !draw && t >= 0.77) {
        // At the edge of the table the palm is no longer in front of
        // the chest. Both the cuff and knuckles must pass on the
        // sleeve side of the ribs until the fingers are below the rail.
        if (pivot.x < -10.3 && pivot.y > -1.5) {
          const knuckle = v(-0.16, -0.007, -0.257).applyMatrix4(hand.matrix);
          assert.ok(
            wrist.z > 4.5 && knuckle.z > 3.9,
            "hand crossed the torso at " + t,
          );
        }
        const projected = wrist.clone().project(camera);
        assert.ok(
          projected.x > -0.87,
          "wrist left the seated view before the fingers at " + t,
        );
        const bend = point(pose.sleeve[30])
          .sub(point(pose.sleeve[39]))
          .angleTo(through);
        assert.ok(bend < 1.1, "left wrist bent back on itself at " + t);
      }
      for (let j = 9; j <= 21; j += 3) {
        assert.ok(
          point(pose.sleeve[j]).distanceTo(wrist) > 1.87,
          "wrist inside sleeve on seat " + side + " at " + t,
        );
      }
      assert.ok(
        point(pose.sleeve[39]).sub(wrist).angleTo(through) < 1.15,
        "folded cuff on seat " + side + " at " + t,
      );
      if (draw) {
        const elbow = point(pose.sleeve[21]);
        // On a long draw the wrist travels mostly towards the body.
        // The elbow must not snap sideways to the torso as it passes.
        if (t >= 0.53 && t <= 0.78) {
          const lateral = side === 2 ? "x" : "z";
          assert.ok(Math.abs(elbow[lateral] - priorElbow[lateral]) < 0.36);
          assert.ok(Math.abs(elbow.y - priorElbow.y) < 0.29);
        }
        priorElbow.copy(elbow);
      }
      if (draw && t >= 0.33 && t <= 0.62) {
        // Cuff fabric runs along the carpus for the last few rings.
        // Measure farther up the forearm to also see a folded wrist.
        const line = point(pose.sleeve[30]).sub(point(pose.sleeve[39]));
        const angle = line.angleTo(through);
        assert.ok(
          angle < (side === 2 ? 1.21 : 1.39),
          "wrist bend " + angle + " on seat " + side + " at " + t,
        );
      }
      frames++;
    };
    const action = new Movements({ hide() {}, hold } as any);
    const duration = action.enqueue(
      {
        side,
        draw,
        target: "tile",
        from: v(...source),
        to: v(...destination),
        startYaw: from,
        endYaw: to,
        startTilt: draw ? Math.PI / 2 : 0,
        endTilt: draw ? 0 : -Math.PI / 2,
      },
      0,
    );
    for (let i = 0; i < 100; i++) action.advance((duration * i) / 100);
    assert.ok(frames > 74);
  }
  cloth.geometry.dispose();
  cloth.shadow.dispose();
});

test("the cuff follows a wrist turn with inertia and resets at seat and clock changes", () => {
  const sample = (fps: number) => {
    const cuff = new CuffMotion(),
      wrist = new Vector3(),
      through = new Vector3(0, 0, 1);
    const frames: number[][] = [];
    for (let i = 0; i <= 2 * fps; i++) {
      const t = i / fps;
      const s = Math.sin(Math.min(0.5, t) * Math.PI);
      wrist.set(4, 1.37 * s, 8 - 3 * s);
      cuff.step(t, 3, wrist, through, 0.48 * s);
      const state = cuff.state.toArray();
      assert.ok(state.every(Number.isFinite));
      assert.ok(Math.abs(state[0]) <= 0.128 && Math.abs(state[1]) <= 0.46);
      cuff.step(t, 3, wrist, through, 0.48 * s);
      assert.deepEqual(cuff.state.toArray(), state);
      if (i % (fps / 4) === 0) frames.push(state);
    }
    assert.ok(frames[1][0] < -0.04 && frames[1][1] < -0.03);
    assert.ok(frames[1][1] > -0.53 * 0.48 * Math.sin(Math.PI / 4));
    assert.ok(
      Math.abs(cuff.state.y + 0.53 * 0.48) < 0.001 &&
        Math.abs(cuff.state.x) < 0.001,
    );
    cuff.step(2.01, 2, wrist, through, 0.2);
    assert.deepEqual(cuff.state.toArray(), [0, 0, 0, 0]);
    cuff.step(2.05, 2, wrist, through, 0.19);
    assert.ok(cuff.state.y < 0);
    cuff.step(2.55, 2, wrist, through, 0.19);
    assert.deepEqual(cuff.state.toArray(), [0, 0, 0, 0]);
    return frames;
  };
  const a = sample(24),
    b = sample(60),
    c = sample(120);
  for (const [i, frame] of a.entries())
    for (const k of [0, 1, 2, 3]) {
      assert.ok(Math.abs(frame[k] - c[i][k]) < 0.05);
      assert.ok(Math.abs(b[i][k] - c[i][k]) < 0.02);
    }
});

test("the player's cuff turns with the fabric but its inner lip and lighting seam stay closed", () => {
  const sleeve = new Sleeve();
  const params = [
    new Vector3(1.3, 1.6, 4.1),
    new Vector3(0.14, 0.1, 0.97).normalize(),
    new Vector3(4.9, 3.3, 17.2),
    new Vector3(0.7, -0.65, 0.7),
    1,
    0,
  ] as const;
  sleeve.fit(...params);
  const front = sleeve.geometry.attributes.position.array.slice();
  sleeve.fit(
    ...params,
    undefined,
    false,
    new Vector4(0.108, -0.37, 0.72, 0.09),
  );
  const { normal, position, uv } = sleeve.geometry.attributes;
  const stride = 33;
  let motion = 0;
  for (let k = 0; k < position.count; k++) {
    const n = new Vector3().fromBufferAttribute(normal, k);
    assert.ok(Math.abs(n.lengthSq() - 1) < 1e-5);
    if (!(k % stride)) {
      assert.equal(uv.getX(k), 0);
      assert.equal(uv.getX(k + stride - 1), 1);
      assert.deepEqual(
        n,
        new Vector3().fromBufferAttribute(normal, k + stride - 1),
      );
    }
    const before = new Vector3().fromArray(front, k * 3);
    const d = before.distanceTo(new Vector3().fromBufferAttribute(position, k));
    if (k < stride || k > stride * 32) assert.ok(d < 1e-6);
    motion = Math.max(motion, d);
  }
  assert.ok(motion > 0.2 && motion < 0.85);
  sleeve.geometry.dispose();
  sleeve.shadow.dispose();
});

test("sleeve shadows reuse the visible positions without displacing a joint", () => {
  const detailed = new Sleeve(),
    shadow = new Sleeve();
  const first = new Posture().sleeve,
    second = new Posture().sleeve;
  const a = new Vector3(),
    b = new Vector3();
  const subset = new Set(shadow.shadow.index!.array);
  assert.ok(
    subset.size > 0 &&
      shadow.shadow.index!.count < detailed.geometry.index!.count / 3,
  );
  assert.equal(
    shadow.geometry.attributes.position,
    shadow.shadow.attributes.position,
  );
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const args = [
      new Vector3(3, 0.5 + Math.sin(3 * t) * 3, -12 + 13 * t),
      new Vector3(0.1, 0.35, -0.94).normalize(),
      new Vector3(3.8, 4.7, -14.8),
      new Vector3(0.53, -1, -0.64),
      1,
      2,
    ] as const;
    detailed.fit(...args, first);
    shadow.fit(...args, second, true);
    for (const j of subset) {
      a.fromBufferAttribute(detailed.geometry.attributes.position, j);
      b.fromBufferAttribute(shadow.shadow.attributes.position, j);
      assert.ok(a.equals(b));
    }
    assert.deepEqual(first, second);
  }
  assert.equal(shadow.geometry.attributes.uv.version, 0);
  assert.equal(shadow.geometry.attributes.normal, undefined);
  for (const mesh of [detailed, shadow]) {
    mesh.geometry.dispose();
    mesh.shadow.dispose();
  }
});

test("the transported sleeve seam is orthonormal from the shoulder to a lifting wrist", () => {
  const rig = new Posture(),
    arm = new Sleeve(),
    unit = (v: Vector4) => new Vector3(v.x, v.y, v.z);
  for (const seat of [1, 2, 3])
    for (const sign of [-1, 1]) {
      const turn = (2 - seat) * Math.PI * 0.5;
      const axis = new Vector3(0, 1, 0);
      const local = (x: number, y: number, z: number) =>
        new Vector3(x * sign, y, z).applyAxisAngle(axis, turn);
      for (let step = 0; step <= 20; step++) {
        const reach = step / 20;
        const lean = new Vector4(seat, -sign, 1, reach);
        rig.update(step * 0.142, lean);
        const shoulder = rig.shoulder(lean);
        const wrist = local(
          4.9 - 3.7 * reach,
          1.63 + Math.sin(reach * 3.142),
          -14 + 11.1 * reach,
        );
        const through = local(0.12, 0.19, -0.9).normalize();
        arm.fit(
          wrist,
          through,
          shoulder,
          local(0.53, -1, -0.64),
          1,
          seat,
          rig.sleeve,
        );
        assert.ok(unit(rig.sleeve[0]).distanceTo(shoulder) < 1e-5);
        assert.ok(unit(rig.sleeve[45]).distanceTo(wrist) < 0.19);
        const cuff = unit(rig.sleeve[42]).sub(unit(rig.sleeve[45]));
        assert.ok(cuff.length() > 0.42 && cuff.angleTo(through) < 0.12);
        // The hand extends under the sleeve. Check that the opening
        // still surrounds the wrist after the knit is scaled for seat 3.
        assert.ok(rig.sleeve[45].w * (seat === 3 ? 0.87 : 1) > 0.778);
        assert.ok(
          Math.abs(rig.sleeve[46].w) + Math.abs(rig.sleeve[47].w) < 0.01,
        );
        for (let i = 0; i < 48; i += 3) {
          const a = unit(rig.sleeve[i + 1]),
            b = unit(rig.sleeve[i + 2]);
          assert.ok(Math.abs(a.dot(b)) < 0.00001);
          assert.ok(
            Math.abs(a.length() - 1) < 0.00001 &&
              Math.abs(b.length() - 1) < 0.00001,
          );
        }
      }
    }
  arm.geometry.dispose();
});
