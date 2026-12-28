import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DoubleSide,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  Vector3,
} from "three";
import { wallPlacement, rackOffset } from "../client/placement.js";
import { NEAR_RACK, tableRow } from "../shared/hand-row.js";
import type { TablePosition } from "../client/TableScene.js";
import { frameTable } from "../client/camera.js";
import { Fingers, positionHand } from "../client/grasp.js";
import { Movements } from "../client/movements.js";
import { approachVector, progress } from "../client/transfer.js";

test("fingertips keep contact throughout a turn without crossing the shell", () => {
  const data = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const skin = new Fingers(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  );
  const hand = new Object3D(),
    p = new Vector3();
  const { rest, position } = skin.geometry.attributes;
  let checked = 0;
  const twoFingerGrip = new Set<number>();
  const tips = Array.from({ length: 10 }, () => new Vector3());
  const thumbFlexion = new Map<number, number[]>();
  const hold = (
    pivot: Vector3,
    side: number,
    yaw: number,
    curl: number,
    tilt: number,
    roll: number,
    mirror: number,
    active: number,
    piece: Object3D,
    force: number,
    t: number,
  ) => {
    positionHand(hand, pivot, side, yaw, tilt, roll, mirror);
    skin.curl(curl, hand, piece, force, t);
    hand.updateMatrix();
    piece.updateMatrix();
    const grip = new Matrix4()
      .copy(piece.matrix)
      .invert()
      .multiply(hand.matrix);
    const minimum = [Infinity, Infinity, Infinity];
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(grip);
      const x = Math.abs(p.x) - 0.36,
        y = Math.abs(p.y) - 0.51,
        z = Math.abs(p.z) - 0.18;
      const gap =
        Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) - 0.06;
      if (gap < -0.001)
        assert.fail("penetration " + gap + " side " + side + " t " + t);
      const a = rest.getX(i),
        b = rest.getY(i);
      const finger = a > 0.195 + 0.06 * b ? 2 : a > 0 ? 0 : a > -0.155 ? 1 : -1;
      if (finger >= 0) minimum[finger] = Math.min(minimum[finger], gap);
    }
    assert.ok(
      minimum[2] < 0.025 && Math.min(...minimum.slice(0, 2)) < 0.025,
      "side " + side + " t " + t + " gap " + minimum,
    );
    if (minimum[0] < 0.01 && minimum[2] < 0.01 && minimum[1] > 0.27) {
      twoFingerGrip.add(side);
    }
    if ((side === 0 || side === 2) && t <= 0.705) {
      // Measure the last segment relative to the palm. Turning the
      // wrist with the whole object cannot satisfy this check.
      skin.fingerSegments(hand, tips);
      const flexion = tips[9]
        .sub(tips[8])
        .transformDirection(new Matrix4().copy(hand.matrix).invert()).y;
      const angles = thumbFlexion.get(side) ?? [];
      angles.push(flexion);
      thumbFlexion.set(side, angles);
    }
    checked++;
  };
  for (const [side, draw, source, destination, from, to] of [
    [1, false, [-8.62, 0.57, 7.52], [-4.4, 0.24, 0.83], -Math.PI / 2, -1.26],
    [
      2,
      true,
      [7.18, 0.72, 4.71],
      [7.52, 0.57, -8.62],
      (-3 * Math.PI) / 2,
      -Math.PI,
    ],
    [
      3,
      false,
      [8.62, 0.57, 7.52],
      [4.78, 0.24, 1.29],
      (-3 * Math.PI) / 2,
      -1.29,
    ],
    [
      3,
      true,
      [7.18, 0.24, 4.71],
      [8.62, 0.57, 7.52],
      -Math.PI * 1.5,
      -Math.PI * 1.5,
    ],
    [
      1,
      true,
      [-7.18, 0.72, 4.71],
      [-8.62, 0.57, 7.52],
      -Math.PI * 0.5,
      -Math.PI * 0.5,
    ],
    // A short return over one's own rack and a longer reach to a
    // corner where the next bank is perpendicular to the standing row.
    [2, true, [-4.7, 0.24, -7.23], [7.52, 0.57, -8.62], -Math.PI, -Math.PI],
    [
      2,
      true,
      [7.23, 0.72, 5.49],
      [7.52, 0.57, -8.62],
      -1.5 * Math.PI,
      -Math.PI,
    ],
    [
      3,
      true,
      [7.32, 0.24, -7.16],
      [8.62, 0.57, 7.52],
      -Math.PI,
      -1.5 * Math.PI,
    ],
    [
      3,
      true,
      [7.17, 0.72, 0.24],
      [8.62, 0.57, 7.52],
      -1.5 * Math.PI,
      -1.5 * Math.PI,
    ],
    [0, true, [7.18, 0.24, 4.71], [7.52, 0.58, 8.62], (-3 * Math.PI) / 2, 0],
  ] as const) {
    const action = new Movements({ hide() {}, hold } as any);
    const duration = action.enqueue(
      {
        side,
        draw,
        target: "tile",
        from: new Vector3(...source),
        to: new Vector3(...destination),
        startYaw: from,
        endYaw: to,
        startTilt: draw ? Math.PI / 2 : 0,
        endTilt: draw ? (side === 0 ? -0.137 : 0) : -Math.PI / 2,
      },
      0,
    );
    const { contact, release } = progress(draw, 0, side === 0);
    for (let i = 0; i <= 12; i++)
      action.advance(duration * (contact + ((release - contact) * i) / 12));
    // A visible fingertip must keep pushing until the new tile is flush.
    if (side === 0)
      for (const t of [0.765, 0.789, 0.812, 0.825, 0.838, 0.843])
        action.advance(duration * t);
  }
  assert.equal(checked, 136);
  for (const seat of [0, 1, 2]) {
    assert.ok(
      twoFingerGrip.has(seat),
      "middle finger never lifted on seat " + seat,
    );
  }
  for (const side of [0, 2]) {
    const angles = thumbFlexion.get(side)!;
    assert.ok(
      Math.max(...angles) - Math.min(...angles) > 0.18,
      "fixed thumb on seat " + side,
    );
  }
});

function checkWallDraws(
  side: 0 | 1 | 2 | 3,
  slots: number[],
  times: number[],
  quarterTurns = 0,
) {
  const data = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const fingers = new Fingers(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  );
  const hand = new Object3D(),
    point = new Vector3();
  const sign = side === 1 ? -1 : 1;
  const bearing =
    side === 0
      ? (-quarterTurns * Math.PI) / 2
      : (side === 1 ? -0.5 : -1.5) * Math.PI;
  const c = Math.round(Math.cos(bearing)),
    s = Math.round(Math.sin(bearing));
  function stackPosition(index: number) {
    const wall = wallPlacement(index);
    return new Vector3(
      c * wall.x + s * wall.z,
      index % 2 ? 0.24 : 0.72,
      c * wall.z - s * wall.x,
    );
  }
  const obstacles = Array.from({ length: 128 }, (_, index) => {
    const neighbor = wallPlacement(index);
    const tile = new Object3D();
    tile.position.copy(stackPosition(index));
    tile.rotation.set(Math.PI / 2, bearing - neighbor.angle, 0, "YXZ");
    tile.updateMatrix();
    return tile.matrix.clone().invert();
  });
  const { position } = fingers.geometry.attributes;
  let next: Matrix4[] = [];
  let samples = 0,
    worst = Infinity;
  const hold = (
    pivot: Vector3,
    side: number,
    yaw: number,
    curl: number,
    tilt: number,
    roll: number,
    mirror: number,
    active: number,
    piece: Object3D,
    force: number,
    t: number,
  ) => {
    positionHand(hand, pivot, side, yaw, tilt, roll, mirror);
    fingers.curl(curl, hand, piece, force, t);
    hand.updateMatrix();
    const local = new Vector3();
    const opposed = side === 2 && t >= 0.351 && t <= 0.38;
    let thumb = false,
      fingersAcross = false;
    const checkPads = side === 0 && t >= 0.309;
    if (opposed || checkPads) piece.updateMatrix();
    const inverse = opposed || checkPads ? piece.matrix.clone().invert() : null;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(hand.matrix);
      if (inverse) {
        // Touching only the flat back is not a pinch. Check both
        // bevels in tile space as the live wall turns and jitters.
        local.copy(point).applyMatrix4(inverse);
        const gap =
          Math.hypot(
            Math.max(0, Math.abs(local.x) - 0.36),
            Math.max(0, Math.abs(local.y) - 0.51),
            Math.max(0, Math.abs(local.z) - 0.18),
          ) - 0.06;
        if (gap < (checkPads ? 0.025 : 0.014)) {
          const rest = fingers.geometry.attributes.rest;
          const x = rest.getX(i);
          if (x > 0.195 + 0.06 * rest.getY(i))
            thumb ||= checkPads || local.y < -0.54;
          else if (x > -0.155) fingersAcross ||= checkPads || local.y > 0.51;
        }
      }
      // Use the whole occupied strip, including the slot jitter and
      // the width of a turned edge. No tile faces are needed here.
      const rack = Math.max(
        Math.abs(s * point.x + c * point.z - NEAR_RACK) - 0.427,
        point.y - 1.14,
      );
      worst = Math.min(worst, point.y, rack);
      if (point.y > 1.03) continue;
      for (const box of next) {
        local.copy(point).applyMatrix4(box);
        const gap =
          Math.hypot(
            Math.max(0, Math.abs(local.x) - 0.362),
            Math.max(0, Math.abs(local.y) - 0.512),
            Math.max(0, Math.abs(local.z) - 0.182),
          ) - 0.058;
        worst = Math.min(worst, gap);
      }
    }
    if (checkPads) {
      assert.ok(
        thumb && fingersAcross,
        "lost grip during a local draw at " + t + ", rotation " + quarterTurns,
      );
    } else if (opposed) {
      assert.ok(thumb && fingersAcross, "lost opposing grip at " + t);
    }
    samples++;
  };
  for (const index of slots) {
    const wall = wallPlacement(index);
    const lower = index % 2 === 1;
    const limit = (Math.floor(index / 32) + 1) * 32;
    // Include the lower tile at the pickup point as well as the next
    // stack in both layers. A change of wall turns the row by 90°.
    next = obstacles.slice(index + 1, Math.min(limit, index + (lower ? 3 : 4)));
    const m = new Movements({ hide() {}, hold } as any);
    const duration = m.enqueue(
      {
        side,
        draw: true,
        target: "new",
        from: stackPosition(index),
        to:
          side === 0
            ? new Vector3(7.52, 0.59, NEAR_RACK)
            : side !== 2
              ? new Vector3(sign * NEAR_RACK, 0.57, 7.52)
              : new Vector3(7.52, 0.57, -NEAR_RACK),
        startYaw: bearing - wall.angle,
        endYaw: side === 0 ? 0.02 : side !== 2 ? bearing : -Math.PI,
        startTilt: Math.PI / 2,
        endTilt: side === 0 ? -0.165 : 0,
      },
      0,
    );
    for (const t of times) {
      m.advance(duration * t);
      if (worst <= 0)
        assert.fail(
          "finger touched an obstacle by " +
            -worst +
            " at wall position " +
            index +
            ", rotation " +
            quarterTurns +
            ", t " +
            t,
        );
    }
  }
  assert.equal(samples, slots.length * times.length);
  fingers.geometry.dispose();
}

test("first-person draws keep contact and clear the rack after a change of seats", () => {
  // Each of the four real banks has a different distribution of
  // offsets. Any of them can be on any side after seating.
  for (let rotation = 0; rotation < 4; rotation++) {
    checkWallDraws(
      0,
      Array.from({ length: 128 }, (_, i) => i),
      [
        0.235, 0.266, 0.272, 0.281, 0.298, 0.309, 0.324, 0.348, 0.371, 0.388,
        0.402, 0.418, 0.434, 0.451, 0.491, 0.546,
      ],
      rotation,
    );
  }
});

test("a lower tile can be lifted past the upright rack and the adjacent stack", () => {
  checkWallDraws(
    3,
    [101],
    Array.from({ length: 65 }, (_, i) => 0.215 + i * 0.0045),
  );
});

for (const side of [1, 2, 3] as const)
  test(
    "seat " + side + " lifts past the next stack on both layers of every bank",
    () => {
      // Sample approach, the change of grip, first contact and departure.
      checkWallDraws(
        side,
        Array.from({ length: 128 }, (_, i) => i),
        [
          0.304, 0.318, 0.325, 0.332, 0.34, 0.351, 0.369, 0.38, 0.395, 0.405,
          0.417, 0.448,
        ],
      );
    },
  );

test("the left player reaches around the exposed end of an uneven rack", () => {
  const data = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const fingers = new Fingers(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  );
  const hand = new Object3D();
  const tile = new Object3D();
  const tip = new Vector3();
  // A neighbour can stand slightly ahead of the picked tile, putting
  // it in the path of either the thumb or the index finger.
  const neighbors: Matrix4[] = [];
  for (const offset of [-0.34, -0.17, 0, 0.17, 0.34]) {
    for (const angle of [-0.078, 0, 0.078]) {
      tile.position.set(-NEAR_RACK + offset, 0.57, 7.52 - 0.894);
      tile.rotation.set(0, -Math.PI / 2 + angle, 0);
      tile.updateMatrix();
      neighbors.push(tile.matrix.clone().invert());
    }
  }
  let checked = 0;
  const hold = (
    pivot: Vector3,
    side: number,
    yaw: number,
    curl: number,
    tilt: number,
    roll: number,
    mirror: number,
    _active: number,
    piece: Object3D,
    force: number,
    t: number,
  ) => {
    positionHand(hand, pivot, side, yaw, tilt, roll, mirror);
    fingers.curl(curl, hand, piece, force, t);
    hand.updateMatrix();
    const { position } = fingers.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const p = tip.fromBufferAttribute(position, i).applyMatrix4(hand.matrix);
      // The raised timber lip extends farther than the felt. Check
      // this before culling points that are too far from the rack.
      if (p.x > -9.96 && p.x < -9.12 && p.y < 0.156 && p.y > -0.72)
        assert.fail("finger inside the wood rail at " + t);
      if (p.y > 1.14 || p.z > tile.position.z + 0.45) continue;
      const x = p.x,
        y = p.y,
        z = p.z;
      for (const inverse of neighbors) {
        tip.set(x, y, z).applyMatrix4(inverse);
        const gap =
          Math.hypot(
            Math.max(0, Math.abs(tip.x) - 0.36),
            Math.max(0, Math.abs(tip.y) - 0.51),
            Math.max(0, Math.abs(tip.z) - 0.18),
          ) - 0.06;
        if (gap < 0) assert.fail("finger inside the adjoining tile at " + t);
      }
    }
    checked++;
  };
  for (const yaw of [-0.078, 0.078]) {
    const motion = new Movements({ hide() {}, hold } as any);
    const duration = motion.enqueue(
      {
        side: 1,
        draw: false,
        target: "loose",
        from: new Vector3(-NEAR_RACK, 0.57, 7.52),
        to: new Vector3(-4.4, 0.24, 0.83),
        startYaw: -Math.PI / 2 + yaw,
        endYaw: -1.26,
        startTilt: 0,
        endTilt: -Math.PI / 2,
      },
      0,
    );
    for (let i = 1; i <= 24; i++) motion.advance(duration * ((0.16 * i) / 24));
    for (let i = 0; i <= 41; i++)
      motion.advance(duration * (0.166 + (0.275 * i) / 41));
  }
  assert.equal(checked, 2 * (24 + 42));
  fingers.geometry.dispose();
});

test("the thumb lifts clear of the preceding upright tile during left- and right-hand draws", () => {
  const bytes = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const skin = new Fingers(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  const palm = new Object3D(),
    neighbour = new Object3D(),
    point = new Vector3();
  const tips = Array.from({ length: 10 }, () => new Vector3());
  neighbour.position.set(6.58, 0.594, 8.62);
  neighbour.rotation.set(-0.157, 0, 0);
  let movement: Movements;
  const grip = new Matrix4();
  const hold = (
    pivot: Vector3,
    side: number,
    yaw: number,
    curl: number,
    tilt: number,
    roll: number,
    mirror: number,
    active: number,
    piece: Object3D,
    force: number,
    t: number,
  ) => {
    positionHand(palm, pivot, side, yaw, tilt, roll, mirror);
    skin.curl(curl, palm, piece, force, t);
    skin.fingerSegments(palm, tips);
    for (const tip of tips) assert.ok(Number.isFinite(tip.lengthSq()));
    const actual = movement.rackPose("adjacent", neighbour);
    actual.updateMatrix();
    grip.copy(actual.matrix).invert().multiply(palm.matrix);
    const { position } = skin.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(grip);
      const dx = Math.max(0, Math.abs(point.x) - 0.36),
        dy = Math.max(0, Math.abs(point.y) - 0.51),
        dz = Math.max(0, Math.abs(point.z) - 0.18);
      if (dx * dx + dy * dy + dz * dz < 0.059 ** 2)
        assert.fail("finger inside neighbour at " + t);
    }
  };
  for (const [x, z, startYaw] of [
    [7.22, 4.69, -1.5 * Math.PI],
    [-7.2, 2.6, -0.5 * Math.PI],
  ]) {
    movement = new Movements({ hide() {}, hold } as any);
    const duration = movement.enqueue(
      {
        side: 0,
        draw: true,
        target: "tile",
        beside: {
          id: "adjacent",
          at: neighbour.position,
          tilt: -0.157,
          yaw: 0,
        },
        from: new Vector3(x, 0.72, z),
        to: new Vector3(7.52, 0.594, 8.62),
        startYaw,
        endYaw: 0,
        startTilt: Math.PI / 2,
        endTilt: -0.157,
      },
      0,
    );
    for (let i = 0; i <= 100; i++)
      movement.advance(duration * (0.58 + 0.004 * i));
  }
});

test("a player can see their new tile during the wrist turn from either side of the wall", () => {
  const bytes = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const fingers = new Fingers(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  const palm = new Mesh(
    fingers.geometry,
    new MeshBasicMaterial({ side: DoubleSide }),
  );
  const camera = new PerspectiveCamera();
  frameTable(camera, 1280, 720, 33, 98, 0);
  const ray = new Raycaster();
  const hold = (
    pivot: Vector3,
    side: number,
    yaw: number,
    curl: number,
    tilt: number,
    roll: number,
    mirror: number,
    active: number,
    piece: Object3D,
    force: number,
    t: number,
  ) => {
    positionHand(palm, pivot, side, yaw, tilt, roll, mirror);
    fingers.curl(curl, palm, piece, force, t);
    fingers.geometry.computeBoundingSphere();
    palm.updateMatrixWorld();
    piece.updateMatrix();
    const normal = new Vector3(0, 0, 1).applyQuaternion(piece.quaternion);
    const origin = camera.position;
    assert.ok(
      normal.dot(origin.clone().sub(piece.position).normalize()) > 0.85,
    );
    let visible = 0;
    for (const x of [-0.235, 0, 0.235])
      for (const y of [-0.29, 0, 0.29]) {
        const point = new Vector3(x, y, 0.241).applyMatrix4(piece.matrix);
        ray.set(origin, point.clone().sub(origin).normalize());
        ray.far = origin.distanceTo(point);
        if (ray.intersectObject(palm).length === 0) visible++;
      }
    assert.ok(
      visible >= 8,
      "the palm covers more than one of nine face samples",
    );
  };
  for (const [x, z, angle] of [
    [7.22, 4.69, -1.5 * Math.PI],
    [-7.2, 2.6, -0.5 * Math.PI],
  ]) {
    const move = new Movements({ hide() {}, hold } as any);
    const duration = move.enqueue(
      {
        side: 0,
        draw: true,
        target: "tile",
        from: new Vector3(x, 0.72, z),
        to: new Vector3(7.52, 0.594, 8.62),
        startYaw: angle,
        endYaw: 0,
        startTilt: Math.PI / 2,
        endTilt: -0.157,
      },
      0,
    );
    for (const t of [0.514, 0.532, 0.55, 0.568]) move.advance(t * duration);
  }
  palm.geometry.dispose();
  palm.material.dispose();
});

test("the thumb rolls down the face before the forefinger seats the tile", () => {
  const data = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const skin = new Fingers(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  );
  const hand = new Object3D();
  const tips = Array.from({ length: 10 }, () => new Vector3());
  const relative = new Matrix4();
  const track: { thumb: number; index: number; peak: number }[] = [];
  const move = new Movements({
    hide() {},
    hold(
      pivot: Vector3,
      side: number,
      yaw: number,
      curl: number,
      tilt: number,
      roll: number,
      mirror: number,
      _active: number,
      piece: Object3D,
      force: number,
      t: number,
    ) {
      positionHand(hand, pivot, side, yaw, tilt, roll, mirror);
      skin.curl(curl, hand, piece, force, t);
      skin.fingerSegments(hand, tips);
      relative.copy(piece.matrix).invert();
      // Work in the tile frame so lifting the arm cannot fake a grip change.
      let peak = 0;
      const pad = skin.geometry.attributes.contact;
      for (let i = 0; i < pad.count; i++) peak = Math.max(peak, pad.getX(i));
      track.push({
        thumb: tips[9].applyMatrix4(relative).y,
        index: tips[1].applyMatrix4(relative).y,
        peak,
      });
    },
  } as any);
  const duration = move.enqueue(
    {
      side: 0,
      draw: true,
      target: "tile",
      from: new Vector3(7.22, 0.72, 4.69),
      to: new Vector3(7.52, 0.594, 8.62),
      startYaw: -1.5 * Math.PI,
      endYaw: 0,
      startTilt: Math.PI / 2,
      endTilt: -0.157,
    },
    0,
  );
  for (const t of [0.506, 0.62, 0.762, 0.84]) move.advance(t * duration);
  const [lift, turn, push, release] = track;
  assert.ok(
    lift.thumb - turn.thumb > 0.29,
    "the thumb should travel down the face",
  );
  assert.ok(push.index > 0.57, "the index should be above the upper edge");
  assert.ok(push.peak > turn.peak + 0.09 && push.peak > release.peak + 0.09);
  skin.geometry.dispose();
});

test("the thumb web stays continuous as the hand closes", () => {
  const bytes = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const fingers = new Fingers(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  const { position, rest } = fingers.geometry.attributes;
  const indices = fingers.geometry.index!.array;
  const a = new Vector3(),
    b = new Vector3();
  const palm = new Object3D();
  for (const curl of [0, 0.5, 1]) {
    fingers.curl(curl, palm);
    for (let i = 0; i < indices.length; i++) {
      const j = indices[i],
        k = indices[i % 3 === 2 ? i - 2 : i + 1];
      const initial = a
        .fromBufferAttribute(rest, j)
        .distanceTo(b.fromBufferAttribute(rest, k));
      const posed = a
        .fromBufferAttribute(position, j)
        .distanceTo(b.fromBufferAttribute(position, k));
      // A small seam tolerance covers quantized endpoints and tiny triangles.
      if (posed > initial * 1.65 + 0.025)
        assert.fail("stretched hand triangle at " + j + "–" + k);
    }
  }
});

test("a late release clears a rotated neighbour without pushing it on the felt", () => {
  const data = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const fingers = new Fingers(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  );
  const hand = new Object3D(),
    p = new Vector3();
  const eight = Object.freeze({ x: -3.9, z: 2.1, angle: -1.46 });
  const c = Math.cos(eight.angle),
    s = Math.sin(eight.angle);
  let clearance = Infinity;
  const hold = (
    pivot: Vector3,
    side: number,
    yaw: number,
    curl: number,
    tilt: number,
    roll: number,
    mirror: number,
    active: number,
    piece: Object3D,
    force: number,
    t: number,
  ) => {
    positionHand(hand, pivot, side, yaw, tilt, roll, mirror);
    fingers.curl(curl, hand, piece, force, t);
    hand.updateMatrix();
    const { position } = fingers.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(hand.matrix);
      if (p.y > 0.74) continue;
      const x = p.x - eight.x,
        z = p.z - eight.z;
      const u = Math.max(0, Math.abs(x * c + z * s) - 0.36);
      const v = Math.max(0, Math.abs(z * c - x * s) - 0.51);
      const h = Math.max(0, Math.abs(p.y - 0.24) - 0.18);
      clearance = Math.min(clearance, Math.hypot(u, v, h) - 0.06);
    }
  };
  const motion = new Movements({ hide() {}, hold } as any);
  const target = { x: -4.4, z: 0.83, angle: 1.26 },
    from = new Vector3(-8.62, 0.57, 7.52);
  const duration = motion.enqueue(
    {
      side: 1,
      draw: false,
      target: "discard",
      from,
      to: new Vector3(target.x, 0.24, target.z),
      startYaw: -Math.PI / 2,
      endYaw: -target.angle,
      startTilt: 0,
      endTilt: -Math.PI / 2,
      neighbors: [eight],
      slide: approachVector(from, target, [eight]),
    },
    0,
  );
  for (let i = 115; i <= 152; i++) motion.advance((duration * i) / 200);
  assert.ok(
    clearance > 0.01 && clearance < 0.5,
    "minimum clearance " + clearance,
  );
});

test("the interiors of pad triangles clear the rounded corner in the three preview discards", () => {
  const data = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const fingers = new Fingers(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  );
  const shots: TablePosition[] = JSON.parse(
    readFileSync(
      new URL("../client/preview/positions.json", import.meta.url),
      "utf8",
    ),
  );
  const { position } = fingers.geometry.attributes;
  const index = fingers.geometry.index!.array;
  const vertices = Array.from({ length: position.count }, () => new Vector3());
  const hand = new Object3D(),
    inverse = new Matrix4(),
    p = new Vector3();
  const gap = (v: Vector3) =>
    Math.hypot(
      Math.max(Math.abs(v.x) - 0.362, 0),
      Math.max(Math.abs(v.y) - 0.512, 0),
      Math.max(Math.abs(v.z) - 0.182, 0),
    ) - 0.058;
  let checked = 0,
    closest = Infinity;
  const hold = (
    pivot: Vector3,
    side: number,
    yaw: number,
    curl: number,
    tilt: number,
    roll: number,
    mirror: number,
    _active: number,
    piece: Object3D,
    pressure: number,
    t: number,
  ) => {
    positionHand(hand, pivot, side, yaw, tilt, roll, mirror);
    fingers.curl(curl, hand, piece, pressure, t);
    hand.updateMatrix();
    piece.updateMatrix();
    inverse.copy(piece.matrix).invert().multiply(hand.matrix);
    for (let i = 0; i < vertices.length; i++)
      vertices[i].fromBufferAttribute(position, i).applyMatrix4(inverse);
    for (let j = 0; j < index.length; j += 3) {
      const a = vertices[index[j]],
        b = vertices[index[j + 1]],
        c = vertices[index[j + 2]];
      if (Math.abs(a.x) > 0.72 || Math.abs(a.y) > 0.84 || Math.abs(a.z) > 0.52)
        continue;
      closest = Math.min(
        closest,
        gap(a),
        gap(b),
        gap(c),
        gap(p.copy(a).lerp(b, 0.5)),
        gap(p.copy(b).lerp(c, 0.5)),
        gap(p.copy(c).lerp(a, 0.5)),
        gap(
          p
            .copy(a)
            .add(b)
            .add(c)
            .multiplyScalar(1 / 3),
        ),
      );
    }
    checked++;
  };
  for (const shot of shots)
    for (const motion of shot.game?.motions ?? []) {
      if (motion.kind !== "discard" || !motion.tile) continue;
      const dst = shot.publicTiles.find((x) => x.id === motion.tile!.id)!;
      const side = motion.seat;
      const slot = side === 1 ? 16 : 0;
      const offset = rackOffset("other-" + dst.ownerId + "-loose", side, slot);
      const angle = -(Math.PI / 2) * side;
      const from = new Vector3(
        tableRow(17).hand[slot] + offset.x,
        0.57,
        NEAR_RACK + offset.z,
      ).applyAxisAngle(new Vector3(0, 1, 0), angle);
      const neighbors = shot.publicTiles.filter(
        (t) => t !== dst && Math.hypot(t.x - dst.x, t.z - dst.z) < 3.28,
      );
      const motions = new Movements({ hide() {}, hold } as any);
      const duration = motions.enqueue(
        {
          side,
          draw: false,
          target: dst.id,
          from,
          to: new Vector3(dst.x, 0.24, dst.z),
          startYaw: angle + offset.turn,
          endYaw: -dst.angle,
          startTilt: 0,
          endTilt: -Math.PI / 2,
          slide: approachVector(from, dst, neighbors),
          neighbors,
        },
        0,
      );
      for (let i = 200; i <= 300; i++) motions.advance((duration * i) / 400);
    }
  assert.equal(checked, 303);
  assert.ok(
    closest >= -0.0005 && closest < 0.012,
    "minimum pad clearance " + closest,
  );
  fingers.geometry.dispose();
});

test("thumb and fingertips oppose each other on the tapered cup", async () => {
  const { handData } = await import("../client/hand-data.js");
  const { profileRelief } = await import("../client/finger-features.js");
  const { aroundCup, radius } = await import("../client/teacup.js");
  const bytes = readFileSync(
    new URL("../client/art/grasp.bin", import.meta.url),
  );
  const { count, rest, uv, cylindrical } = handData(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  const scan = new Vector3(),
    anchor = new Vector3(),
    normal = new Vector3(),
    p = new Vector3();
  const gaps = [Infinity, Infinity, Infinity, Infinity, Infinity];
  for (let i = 0; i < count; i++) {
    anchor.fromArray(rest, i * 3).multiplyScalar(1 / 32767);
    const { x, y, z } = anchor;
    const delta = profileRelief(x, y, z, uv[2 * i] / 32767.5 - 1);
    scan
      .fromArray(cylindrical.position, i * 3)
      .addScaledVector(
        normal.fromArray(cylindrical.normal, i * 3).normalize(),
        delta * 21955,
      )
      .multiplyScalar(1 / 32767);
    aroundCup(p, scan, anchor);
    const gap = Math.hypot(p.x, p.z) - radius(p.y);
    assert.ok(gap >= -0.0021);
    const digit =
      x > 0.205 + y * 0.061
        ? 4
        : x > 0
          ? 0
          : x > -0.154
            ? 1
            : x > -0.301
              ? 2
              : 3;
    if (y > [0.753, 0.799, 0.738, 0.519, 0.358][digit])
      gaps[digit] = Math.min(gaps[digit], gap);
  }
  assert.ok(
    gaps.every((d) => d < 0.025),
    gaps.join(","),
  );
});
