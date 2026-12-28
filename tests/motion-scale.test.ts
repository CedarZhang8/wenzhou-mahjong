import { test } from "node:test";
import assert from "node:assert/strict";
import { MotionScale } from "../client/motion-scale.js";

test("normal displays, cold frames and isolated stalls keep the full drawing area", () => {
  const scale = new MotionScale();
  let time = 0;
  for (let i = 0; i < 500; i++) {
    const dt = [1000 / 30, 1000 / 60, 1000 / 120, 69, 1000 / 60, 1000 / 60][
      i % 6
    ];
    assert.equal(scale.step((time += dt), true, 1.5), 1);
  }
  assert.equal(scale.step(time + 1060, true, 1.5), 1);
});

test("sustained late frames reduce only the moving pass and recover without oscillating", () => {
  for (const density of [1, 1.5]) {
    const scale = new MotionScale();
    let t = 0;
    for (let i = 0; i < 5; i++)
      assert.equal(scale.step((t += 45), true, density), 1);
    const one = scale.step((t += 45), true, density);
    assert.ok(one < 1 && one > 0.87);
    for (let i = 0; i < 4; i++)
      assert.equal(scale.step((t += 45), true, density), one);
    const two = scale.step((t += 45), true, density);
    assert.ok(two >= 0.75 && two < one && (density > 1 || two > 0.85));
    for (let i = 0; i < 31; i++)
      assert.equal(scale.step((t += 17), true, density), two);
    assert.equal(scale.step((t += 17), true, density), one);
    assert.equal(scale.step((t += 16), false, density), 1);
    assert.equal(scale.step((t += 16), true, density), 1);
  }
});
