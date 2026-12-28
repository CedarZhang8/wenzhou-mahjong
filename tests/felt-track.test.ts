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

test("remote motion stays bounded through bursty delivery at 30, 60 and 120 Hz", () => {
  // Offsets are relative to the typical transmission delay. Even
  // in a burst, no pose is available until its actual arrival time.
  for (const [offsets, bound] of [
    [[0], 0.065],
    [[0, 14, 8, -16, 11, 2, -7, 15, -9, 1], 0.16],
    [[0, 28, -30, -12, 41, 9, -16, 8, 1, -17], 0.33],
  ] as const) {
    for (const hz of [30, 60, 120]) {
      const path = new FeltTrack();
      const previous = { x: -5, z: 0, angle: 0 };
      let last = previous.x,
        index = 0;
      const arrival = () => 90 * (index + 1) + offsets[index % offsets.length];
      const step = 1000 / hz;
      const speeds = [];
      for (let frame = 0; frame * step < 1800; frame++) {
        const now = frame * step;
        while (arrival() <= now + 1e-4) {
          const x = -5 + (index + 1) * 0.36;
          path.move(arrival(), previous, x, 0, 0);
          previous.x = x;
          index++;
        }
        const x = path.sample(now) ? path.x : previous.x;
        assert.ok(x >= last - 1e-8 && x <= previous.x + 1e-8);
        if (now > 450) speeds.push((x - last) / step);
        last = x;
      }
      const avg = speeds.reduce((a, b) => a + b, 0) / speeds.length;
      const variance =
        speeds.reduce((a, b) => a + (b - avg) ** 2, 0) / speeds.length;
      assert.ok(Math.abs(avg - 0.004) < 0.0002);
      assert.ok(Math.sqrt(variance) / avg < bound);
      assert.equal(path.sample(2000), false);
    }
  }
});
