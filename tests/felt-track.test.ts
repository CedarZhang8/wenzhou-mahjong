import { test } from "node:test";
import assert from "node:assert/strict";
import { FeltTrack } from "../client/felt-track.js";
import { wrapAngle } from "../client/handling.js";

test("a remote drag at 90 ms intervals has continuous position and speed through a packet boundary", () => {
  const path = new FeltTrack();
  const last = { x: -5, z: 1, angle: 2.82 };
  let px = last.x,
    lo = Infinity,
    hi = 0,
    n = 0;
  for (let at = 0; at < 1620; at++) {
    if (at % 90 === 0) {
      const next = last.x + 0.48;
      const yaw = wrapAngle(last.angle + 0.055);
      path.move(at, last, next, 1, yaw);
      last.x = next;
      last.angle = yaw;
    }
    assert.ok(path.sample(at));
    const speed = path.x - px;
    assert.ok(speed >= 0 && path.x <= last.x);
    if (at > 450) {
      lo = Math.min(lo, speed);
      hi = Math.max(hi, speed);
      n++;
      assert.ok(Math.abs(wrapAngle(path.angle - last.angle)) < 0.089);
    }
    px = path.x;
  }
  assert.ok(n > 1100 && hi / lo < 1.26, JSON.stringify({ lo, hi }));
  assert.ok(path.sample(1679.999));
  assert.ok(Math.abs(path.x - last.x) < 1e-9);
  assert.ok(Math.abs(wrapAngle(path.angle - last.angle)) < 1e-9);
  assert.equal(path.sample(1680), false);
});

test("a reversal, pause or burst stays inside the new confirmed interval and takes the short rotation", () => {
  const track = new FeltTrack();
  let previous = { x: 0, z: 0, angle: Math.PI - 0.001 };
  for (const [at, x, z, angle] of [
    [0, 4, -4, -3.13],
    [73, 1, 2, 3.11],
    [73, 1, 1.94, -3.06],
    [76, 1.6, 2.75, 3.08],
    [180, 1.57, 2.75, -3.125],
    [792, -4, 1.55, 3.11],
  ]) {
    const start = track.sample(at)
      ? { x: track.x, z: track.z, angle: track.angle }
      : previous;
    track.move(at, previous, x, z, angle);
    for (let i = 0; i < 150; i++) {
      assert.ok(track.sample(at + i));
      for (const [v, a, b] of [
        [track.x, start.x, x],
        [track.z, start.z, z],
      ])
        assert.ok(v >= Math.min(a, b) - 1e-9 && v <= Math.max(a, b) + 1e-9);
      assert.ok(Math.abs(wrapAngle(track.angle - start.angle)) < 0.19);
    }
    assert.equal(track.sample(at + 150), false);
    previous = { x, z, angle };
  }
});
