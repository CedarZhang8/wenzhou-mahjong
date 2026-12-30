import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Euler,
  PerspectiveCamera,
  Quaternion,
  Vector2,
  Vector3,
  Plane,
  Raycaster,
} from "three";
import { frameTable } from "../client/camera.js";
import {
  carry,
  crossing,
  foot,
  pickupProgress,
  slideSlot,
  inField,
  insertSlot,
  liftFlat,
  landingDuration,
  landingHeight,
  place,
  RackRail,
  TileTwist,
  wheelTurn,
  wrapAngle,
  supportRadius,
  reach,
  recover,
} from "../client/handling.js";
import { rackTilt } from "../client/placement.js";
import { NEAR_RACK, tableRow } from "../shared/hand-row.js";
import { PUBLIC_BOUNDS } from "../server/physics.js";
import { views, viewPath, viewProgress } from "../client/views.js";

test("turning a held tile preserves its centre and crosses the angle seam continuously", () => {
  assert.equal(wheelTurn(100, 0), wheelTurn(3, 1));
  assert.equal(wheelTurn(-1, 2), -Math.PI / 12);
  assert.ok(wheelTurn(1408, 0) <= Math.PI / 6);
  const pose = { x: 1.32, z: 2.17, angle: Math.PI - 0.016 };
  const first = pose.angle;
  const twist = new TileTwist();
  for (const arc of [
    0, 0.01, 0.03, 0.063, 0.16, 0.32, 0.65, 0.88, 1.411, 1.62,
  ]) {
    const theta = Math.PI - 0.11 + arc;
    twist.turn(pose, {
      x: pose.x + Math.cos(theta),
      z: pose.z + Math.sin(theta),
    });
    assert.ok(Math.abs(wrapAngle(pose.angle - first) - arc) < 1e-10);
    assert.equal(pose.x, 1.32);
    assert.equal(pose.z, 2.17);
  }
  const current = pose.angle;
  twist.turn(pose, { x: pose.x + 0.01, z: pose.z });
  twist.turn(pose, { x: pose.x - 1, z: pose.z });
  assert.equal(pose.angle, current);
});

test("rotating around the stationary second finger follows the first contact too", () => {
  const pose = { x: 2, z: 1, angle: 0 };
  const point = { x: 3, z: 1 };
  const twist = new TileTwist();
  twist.turn(pose, point);
  point.x = pose.x = 3;
  point.z = pose.z = 0;
  twist.turn(pose);
  assert.equal(pose.angle, Math.PI / 2);
  pose.x = 4;
  pose.z = 1;
  twist.turn(pose);
  assert.equal(pose.angle, Math.PI);
  twist.turn(pose, { x: 3, z: 1 });
  assert.equal(pose.angle, Math.PI);
});

test("a stacked release clears the other tile and stays on its face ray while it lands", () => {
  const camera = new PerspectiveCamera();
  const raised = new Vector3();
  for (const pitch of [25, 33, 55, 80])
    for (const yaw of [-9, 0, 9]) {
      frameTable(camera, 1180, 720, pitch, 97, yaw);
      for (const x of [-5.8, 0, 5.8])
        for (const z of [-4.5, 0, 4.5]) {
          const expected = new Vector3(x, 0.48, z).project(camera);
          for (let ms = 0; ms <= 140; ms += 2) {
            const lift = landingHeight(ms);
            liftFlat(raised, camera.position, { x, z }, lift);
            if (ms === 0) assert.ok(raised.y - 0.24 >= 0.48);
            if (ms >= 132)
              assert.ok(raised.distanceTo(new Vector3(x, 0.24, z)) < 1e-10);
            raised.y += 0.24;
            raised.project(camera);
            assert.ok(
              Math.hypot(raised.x - expected.x, raised.y - expected.y) < 1e-8,
            );
          }
        }
    }
});

test("high releases settle from their visible height with one small damped contact", () => {
  assert.equal(landingDuration(0), 0);
  assert.equal(landingHeight(0, 0), 0);
  let last = 0;
  for (const h of [0.087, 0.241, 0.506, 0.63, 0.997, 1.015, 1.25]) {
    const end = landingDuration(h);
    assert.ok(end > last && end < 200);
    last = end;
    assert.equal(landingHeight(-1, h), h);
    assert.equal(landingHeight(0, h), h);
    const impact = end - 38;
    for (let t = 1; t <= impact; t++)
      assert.ok(landingHeight(t, h) < landingHeight(t - 1, h));
    assert.equal(landingHeight(impact, h), 0);
    assert.ok(landingHeight(impact + 19, h) <= 0.019);
    assert.equal(landingHeight(end, h), 0);
    assert.equal(landingHeight(1e4, h), 0);
  }
});

test("camera presets and slider retargets stop exactly at the requested projection", () => {
  for (const tracking of [true, false])
    for (const from of views)
      for (const to of views) {
        const path = viewPath(from, to, 583, tracking);
        assert.equal(viewProgress(path, 560), 0);
        let last = 0;
        for (let i = 0; i <= path.duration; i += 4) {
          const value = viewProgress(path, 583 + i);
          assert.ok(value >= last && value <= 1);
          last = value;
        }
        assert.equal(viewProgress(path, 584 + path.duration), 1);
        assert.equal(viewProgress(path, Infinity), 1);
        assert.ok(path.duration <= (tracking ? 100 : 420));
      }
});

test("exposed turns start upright, clear the rack and finish on the felt or kong below", () => {
  const p = new Vector3(),
    r = new Quaternion();
  for (const seat of [0, 1, 2, 3])
    for (const side of [-1, 1])
      for (const upper of [false, true])
        for (const travel of [0.12, 1.54, 13.07]) {
          const turn = (-seat * Math.PI) / 2;
          const up = new Vector3(0, 1, 0);
          const tilt = seat === 0 ? -0.165 : 0;
          const from = new Vector3(
            6.2 - travel,
            foot(tilt),
            NEAR_RACK,
          ).applyAxisAngle(up, turn);
          const to = new Vector3(
            6.2,
            upper ? 0.72 : 0.24,
            NEAR_RACK,
          ).applyAxisAngle(up, turn);
          const rotation = new Quaternion().setFromEuler(
            new Euler(tilt, turn, 0, "YXZ"),
          );
          const rest = new Quaternion().setFromEuler(
            new Euler((side * Math.PI) / 2, turn, 0, "YXZ"),
          );
          const path = {
            from,
            rotation,
            order: upper ? 3 : 1,
            deal: false,
            across: false,
            started: 0,
            duration: 460,
          };
          let prior = rotation.clone();
          for (let i = 0; i <= 160; i++) {
            const t = i / 160;
            place(path, p, r, to, rest, t);
            assert.ok(p.y >= supportRadius(r) - 1e-7);
            if (t > 0.22 && t < 0.69 && travel > 1.2)
              assert.ok(p.y - supportRadius(r) > 1.14);
            if (!i) assert.ok(p.distanceTo(from) < 1e-8);
            assert.ok(prior.angleTo(r) < 0.035);
            prior.copy(r);
          }
          assert.ok(r.angleTo(rest) < 1e-6 && p.distanceTo(to) < 1e-6);
        }
});

test("a straight swipe cannot leave the row, even when yaw slopes the row by multiple slots", () => {
  const camera = new PerspectiveCamera(),
    ray = new Raycaster();
  const felt = new Plane(new Vector3(0, 1, 0), -0.48);
  const intersect = (p: Vector2) => {
    ray.setFromCamera(p, camera);
    return ray.ray.intersectPlane(felt, new Vector3())!;
  };
  const screen = (x: number, y: number) => {
    const p = new Vector3(x, y, NEAR_RACK).project(camera);
    return new Vector2(p.x, p.y);
  };
  const slots = tableRow(17).hand;
  for (const [w, h] of [
    [1440, 720],
    [1024, 554],
    [844, 285],
  ])
    for (const pitch of [25, 33, 50, 65, 80])
      for (const yaw of [-9, 0, 9]) {
        frameTable(camera, w, h, pitch, 98, yaw);
        const height = foot(rackTilt(pitch, 0));
        for (const start of [0, 4, 8, 12, 16])
          for (const off of [-0.45, 0, 0.45]) {
            const x = slots[start];
            const down = screen(x, height + off);
            const from = intersect(down);
            const anchor = {
              x,
              height,
              z: NEAR_RACK,
              pointerX: from.x,
              pointerZ: from.z,
            };
            const rail = new RackRail(
              camera,
              new Vector3(x, height, NEAR_RACK),
              down,
            );
            const dx = screen(x, height).x - down.x;
            for (let slot = 0; slot < 17; slot++) {
              const end = screen(slots[slot], height);
              end.y = down.y;
              const target = intersect(end);
              const horizontal = rail.follow(end.x);
              assert.ok(Math.abs(horizontal - target.z) < 1e-9);
              assert.equal(
                insertSlot(slots[0], slots.length, rail.x, start),
                slot,
              );
              for (const seat of [0, 1]) {
                const amount = crossing(anchor, target.z, seat, horizontal);
                assert.equal(amount, 0);
                const p = new Vector3();
                carry(
                  p,
                  camera.position,
                  anchor,
                  target,
                  amount,
                  1,
                  pitch,
                  0,
                  0,
                  rail,
                );
                assert.ok(Math.abs(p.project(camera).x - end.x - dx) < 1e-10);
              }
            }
            const realDrop = new Vector3(-1, 0.48, 1.5).project(camera);
            const horizontal = rail.follow(realDrop.x);
            const amount = crossing(anchor, 1.5, 0, horizontal);
            const p = new Vector3();
            carry(
              p,
              camera.position,
              anchor,
              { x: -1, z: 1.5 },
              amount,
              1,
              pitch,
              0,
              0,
              rail,
            );
            p.y += 0.24;
            const result = p.project(camera);
            assert.ok(
              Math.hypot(result.x - realDrop.x, result.y - realDrop.y) < 1e-9,
            );
          }
      }
});

test("insertion resists small direction reversals and reaches both ends with melds", () => {
  for (let groups = 0; groups <= 5; groups++) {
    const n = 17 - 3 * groups;
    const row = tableRow(n, Array(groups).fill(3)).hand;
    let index = 0;
    for (let i = 1; i < n; i++) {
      for (const dx of [0.46, 0.51, 0.448, 0.492, 0.54]) {
        index = insertSlot(row[0], n, row[i - 1] + dx, index);
        assert.equal(index, i - 1);
      }
      index = insertSlot(row[0], n, row[i - 1] + 0.56, index);
      assert.equal(index, i);
      assert.equal(insertSlot(row[0], n, row[i - 1] + 0.46, index), i);
    }
    assert.equal(insertSlot(row[0], n, -8.2, index), 0);
    assert.equal(insertSlot(row[0], n, 8.2, 0), n - 1);
  }
});

test("horizontal pickups clear the adjacent faces before crossing their seam", () => {
  const camera = new PerspectiveCamera(),
    out = new Vector3();
  let progressSamples = 0;
  for (const pitch of [25, 33, 55, 80])
    for (const yaw of [-9, 0, 9]) {
      frameTable(camera, 1280, 720, pitch, 98, yaw);
      for (const x of [-7.52, -1.88, 0, 7.52])
        for (const d of [-1, 1]) {
          const height = foot(rackTilt(pitch, 0));
          const start = new Vector3(x, height, NEAR_RACK);
          const projected = start.clone().project(camera);
          const rail = new RackRail(
            camera,
            start,
            new Vector2(projected.x, projected.y),
          );
          const anchor = {
            x,
            z: NEAR_RACK,
            height,
            pointerX: x,
            pointerZ: 8.6,
          };
          for (let i = 0; i <= 120; i++) {
            const dx = (d * i) / 100;
            rail.follow(
              new Vector3(x + dx, height, NEAR_RACK).project(camera).x,
            );
            const amount = pickupProgress(dx, 0, rail.x - x);
            const tilt = carry(
              out,
              camera.position,
              anchor,
              { x: x + dx, z: 8.6 },
              0,
              amount,
              pitch,
              0,
              0,
              rail,
            );
            if (out.y - foot(tilt) < 1.21) {
              assert.ok(Math.abs(out.x - x) < 0.006);
              progressSamples++;
            }
            if (i === 0) assert.ok(out.distanceTo(start) < 1e-9);
          }
        }
    }
  assert.ok(progressSamples > 3600);
});

test("a four-slot swipe catches up without a second sideways jerk", () => {
  const camera = new PerspectiveCamera();
  frameTable(camera, 1280, 720, 33, 98, 0);
  const start = new Vector3(-1.88, foot(rackTilt(33, 0)), NEAR_RACK);
  const down = start.clone().project(camera);
  const rail = new RackRail(camera, start, new Vector2(down.x, down.y));
  const end = new Vector3(-5.64, start.y, NEAR_RACK).project(camera);
  const anchor = {
    x: start.x,
    z: start.z,
    height: start.y + 0.128,
    pointerX: start.x,
    pointerZ: 8.6,
  };
  const pos = new Vector3();
  let last = start.clone().setY(anchor.height).project(camera);
  for (let i = 1; i <= 12; i++) {
    const point = down.clone().lerp(end, i / 12);
    rail.follow(point.x);
    const dx = rail.x - start.x;
    const progress = pickupProgress(dx, 0, dx);
    carry(
      pos,
      camera.position,
      anchor,
      { x: rail.x, z: 8.6 },
      0,
      progress,
      33,
      0,
      0,
      rail,
    );
    pos.project(camera);
    const travel = Math.hypot(640 * (pos.x - last.x), 360 * (pos.y - last.y));
    assert.ok(travel < 29);
    if (i >= 6) assert.ok(Math.abs(pos.x - point.x) < 1e-8);
    last.copy(pos);
  }
});

test("a lift at either end of a foreshortened rack spreads the return towards centre", () => {
  const camera = new PerspectiveCamera();
  for (const yaw of [-9, 0, 9])
    for (const x of [-7.52, 7.52]) {
      frameTable(camera, 1280, 720, 33, 98, yaw);
      const start = new Vector3(x, foot(rackTilt(33, 0)), NEAR_RACK);
      const down = start.clone().project(camera);
      const rail = new RackRail(camera, start, new Vector2(down.x, down.y));
      const end = start
        .clone()
        .setX(x / 2)
        .project(camera);
      const anchor = {
        x,
        z: NEAR_RACK,
        height: start.y + 0.128,
        pointerX: x,
        pointerZ: 8.6,
      };
      const previous = start.clone().setY(anchor.height).project(camera);
      const pos = new Vector3();
      for (let i = 1; i <= 24; i++) {
        const point = down.clone().lerp(end, i / 24);
        rail.follow(point.x);
        const dx = rail.x - x;
        carry(
          pos,
          camera.position,
          anchor,
          { x: rail.x, z: 8.6 },
          0,
          pickupProgress(dx, 0, dx),
          33,
          0,
          0,
          rail,
        );
        pos.project(camera);
        assert.ok(
          Math.hypot(640 * (pos.x - previous.x), 360 * (pos.y - previous.y)) <
            28,
        );
        if (Math.abs(dx) >= 1.88) assert.ok(Math.abs(pos.x - point.x) < 1e-8);
        previous.copy(pos);
      }
    }
});

test("inserting waits for room and converges at different display rates", () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    let neighbour = 0;
    for (let frame = 0; frame < Math.ceil(0.092 * hz); frame++)
      neighbour = slideSlot(neighbour, 0.94, 1 / hz);
    assert.equal(neighbour, 0.94);
  }
  const end = new Vector3(),
    q = new Quaternion();
  const tilt = rackTilt(55, 0.5);
  const rest = new Quaternion().setFromEuler(new Euler(tilt, 0.038, 0, "YXZ"));
  const to = new Vector3(1.88, foot(tilt), NEAR_RACK);
  for (const lift of [0, 0.5, 1.25]) {
    const path = {
      from: new Vector3(0, foot(tilt) + lift, NEAR_RACK + 0.11),
      rotation: rest,
      started: 0,
      duration: 198,
      insert: true,
    };
    for (let i = 0; i <= 198; i++) {
      recover(path, end, q, to, rest, i / 198);
      if (end.y - supportRadius(q) < 1.21)
        assert.ok(end.x === 0 || (end.x === to.x && i >= 92));
      if (!i) assert.ok(end.distanceTo(path.from) < 1e-9);
    }
    assert.ok(end.distanceTo(to) < 1e-9);
    assert.ok(q.angleTo(rest) < 1e-6);
  }
});

test("a raised face points to the exact release, on all four sides, all the way to the boundary", () => {
  const camera = new PerspectiveCamera();
  const anchor = {
    x: -4,
    z: NEAR_RACK,
    height: 0.6,
    pointerX: -4.36,
    pointerZ: 7.7,
  };
  const p = new Vector3(),
    q = new Vector3();
  const { maxX, maxZ } = PUBLIC_BOUNDS;
  for (const pitch of [25, 33, 45, 65, 80])
    for (const yaw of [-9, 0, 9])
      for (const width of [844, 1249, 1620]) {
        frameTable(camera, width, width === 844 ? 285 : 680, pitch, 98, yaw);
        for (const seat of [0, 1, 2, 3]) {
          assert.equal(reach(seat), seat % 2 ? maxX : maxZ);
          const w = reach(seat + 1),
            h = reach(seat);
          assert.ok(
            !inField(w + 0.0001, 0, seat) && !inField(0, h + 0.0001, seat),
          );
          for (const x of [-w, 0, w])
            for (const z of [-h, 0, h])
              for (const over of [0, 0.5, 1]) {
                assert.ok(inField(x, z, seat));
                const turn = crossing(anchor, z, seat);
                const tilt = carry(
                  p,
                  camera.position,
                  anchor,
                  { x, z },
                  turn,
                  1,
                  pitch,
                  0.5,
                  over,
                );
                assert.equal(tilt, -Math.PI / 2);
                assert.ok(p.y - foot(tilt) >= 0.48 * over);
                p.y += 0.24;
                p.project(camera);
                q.set(x, 0.48, z).project(camera);
                assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-10);
              }
        }
      }
});

test("a continuous drag clears the two-storey bank without changing tilt in one step", () => {
  const camera = new PerspectiveCamera(),
    p = new Vector3();
  let worst = 10;
  for (const [width, height] of [
    [1440, 820],
    [844, 280],
    [1024, 650],
  ])
    for (const pitch of [25, 33, 45, 65, 80])
      for (const yaw of [-9, 0, 9]) {
        frameTable(camera, width, height, pitch, 98, yaw);
        for (const seat of [0, 1])
          for (const x of [-7.3, -3, 0, 4, 7.3]) {
            const start = {
              x,
              z: NEAR_RACK,
              height: 0.6,
              pointerX: x,
              pointerZ: 8.43,
            };
            let prev = rackTilt(pitch, 0);
            for (let i = 0; i <= 160; i++) {
              const point = {
                x: x * (1 - (0.41 * i) / 160),
                z: 8.43 - (6 * i) / 160,
              };
              const turn = crossing(start, point.z, seat);
              const tilt = carry(
                p,
                camera.position,
                start,
                point,
                turn,
                1,
                pitch,
                0,
                0,
              );
              assert.ok(Math.abs(tilt - prev) < 0.052);
              prev = tilt;
              const half = foot(Math.PI / 2 + tilt);
              if (
                (p.z + half > 6.54 && p.z - half < 7.93) ||
                (Math.abs(p.x) > 6.12 && p.z < 7.96)
              )
                worst = Math.min(worst, p.y - foot(tilt));
            }
          }
      }
  assert.ok(worst >= 0.96, "clearance: " + worst);
});

test("a rejected release passes over the bank and ends in the precise original slot", () => {
  const xAxis = new Vector3(1, 0, 0);
  const out = new Vector3(),
    rotation = new Quaternion();
  for (const pitch of [25, 33, 55, 80]) {
    const tilt = rackTilt(pitch, 0);
    const rest = new Quaternion().setFromAxisAngle(xAxis, tilt);
    for (const z of [-5.8, -2, 0, 3.35, 4.5, 5.8]) {
      const goal = new Vector3(1.88, foot(tilt), NEAR_RACK);
      const path = {
        from: new Vector3(-2, 0.24, z),
        rotation: new Quaternion().setFromAxisAngle(xAxis, -Math.PI / 2),
        duration: 300,
        started: 0,
      };
      for (let i = 0; i <= 100; i++) {
        recover(path, out, rotation, goal, rest, i / 100);
        const angle = 2 * Math.atan2(rotation.x, rotation.w);
        const half = foot(Math.PI / 2 + angle);
        if (out.z + half > 6.54 && out.z - half < 7.93)
          assert.ok(
            out.y - foot(angle) >= 0.96,
            JSON.stringify({ pitch, z, i, out }),
          );
        if (!i)
          assert.ok(out.equals(path.from) && rotation.equals(path.rotation));
      }
      assert.ok(out.distanceTo(goal) < 1e-12 && rotation.equals(rest));
    }
  }
});

test("a rotated discard clears the banks and adjacent hand on its way back", () => {
  const out = new Vector3(),
    q = new Quaternion();
  const local = new Vector3(),
    inverse = new Quaternion();
  const radius = (x: number, z: number) => {
    local.set(x, 0, z).applyQuaternion(inverse);
    return (
      0.058 +
      0.362 * Math.abs(local.x) +
      0.512 * Math.abs(local.y) +
      0.182 * Math.abs(local.z)
    );
  };
  // Include each orientation of the field. A long edge at 45 degrees
  // can meet a stack before the centre of the discard has moved.
  const starts = [
    [0, 5.8],
    [4.5, 5.8],
    [0, -5.8],
    [-5.8, 4.5],
    [5.8, -4.5],
    [0, 0],
  ] as const;
  for (const pitch of [25, 55, 80])
    for (const x of [-7.52, 7.52]) {
      const rest = new Quaternion().setFromEuler(
        new Euler(rackTilt(pitch, 0), 0.018, 0, "YXZ"),
      );
      const goal = new Vector3(x, supportRadius(rest), NEAR_RACK);
      for (const [sx, sz] of starts)
        for (const a of [-0.59, 0.79, Math.PI / 2, 2.3, Math.PI]) {
          const path = {
            from: new Vector3(sx, 0.24, sz),
            rotation: new Quaternion().setFromEuler(
              new Euler(-Math.PI / 2, a, 0, "YXZ"),
            ),
            duration: 300,
            started: 0,
          };
          for (let i = 0; i <= 120; i++) {
            recover(path, out, q, goal, rest, i / 120);
            inverse.copy(q).invert();
            const bottom = out.y - supportRadius(q);
            const rx = radius(1, 0),
              rz = radius(0, 1);
            if (
              (Math.abs(out.z) + rz > 6.54 && Math.abs(out.z) - rz < 7.93) ||
              (Math.abs(out.x) + rx > 6.54 && Math.abs(out.z) < 7.96)
            )
              assert.ok(
                bottom >= 0.96,
                "corner still in the wall at step " + i,
              );
            if (
              out.z + rz > NEAR_RACK - 0.363 &&
              Math.abs(out.x - x) + rx > 0.485
            )
              assert.ok(
                bottom >= 1.21,
                "rotating across a neighbour at step " + i,
              );
          }
          assert.ok(out.distanceTo(goal) < 1e-12 && q.angleTo(rest) < 1e-6);
        }
    }
});

test("a return from mid-table brakes before the rack without extending the gesture", () => {
  const camera = new PerspectiveCamera(),
    point = new Vector3(),
    q = new Quaternion();
  frameTable(camera, 1280, 720, 33, 98);
  const tilt = rackTilt(33, 0);
  const rest = new Quaternion().setFromEuler(new Euler(tilt, 0, 0));
  const goal = new Vector3(-1.88, foot(tilt), NEAR_RACK);
  const path = {
    from: new Vector3(-4.1, 0.24, 3.35),
    rotation: new Quaternion().setFromEuler(new Euler(-Math.PI / 2, 0, 0)),
    duration: 275,
    started: 0,
  };
  const prior = path.from.clone().project(camera),
    last = path.rotation.clone();
  for (let i = 1; i <= 17; i++) {
    recover(path, point, q, goal, rest, Math.min(1, (i * 17) / path.duration));
    point.project(camera);
    assert.ok(
      Math.hypot(640 * (point.x - prior.x), 360 * (point.y - prior.y)) < 29,
    );
    assert.ok(last.angleTo(q) < Math.PI / 20);
    prior.copy(point);
    last.copy(q);
  }
  assert.ok(prior.distanceTo(goal.project(camera)) < 1e-10);
});
