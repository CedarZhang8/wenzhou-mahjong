import { test } from "node:test";
import assert from "node:assert/strict";
import { Object3D, Vector3 } from "three";
import { NEAR_RACK, tableRow } from "../shared/hand-row.js";
import { foot, supportRadius } from "../client/handling.js";
import { MeldTurn } from "../client/meld-turn.js";
import { Movements } from "../client/movements.js";
import type { Hands } from "../client/hands.js";
import type { TileBatch } from "../client/tile-batch.js";

const up = new Vector3(0, 1, 0);
function expose(side: number, xs: number[], hidden = false, added = false) {
  const yaw = (-side * Math.PI) / 2;
  const startTilt = side ? 0 : -0.162;
  const slots = tableRow(14, [4]).melds[0];
  return new MeldTurn(
    xs.map((x, i) => {
      const order = added ? 3 : i;
      return {
        id: "exposed-" + i,
        kind: hidden ? undefined : "m3",
        from: new Vector3(x, foot(startTilt), NEAR_RACK).applyAxisAngle(
          up,
          yaw,
        ),
        to: new Vector3(
          slots[order],
          order === 3 ? 0.72 : 0.24,
          NEAR_RACK,
        ).applyAxisAngle(up, yaw),
        order,
        startYaw: yaw,
        endYaw: yaw,
        startTilt,
        endTilt: ((hidden ? 1 : -1) * Math.PI) / 2,
      };
    }),
  );
}
test("a chow in either private order clears its neighbour, the rack and the felt", () => {
  for (const side of [0, 1, 2, 3]) {
    for (const xs of [
      [-6, -5.06],
      [3, -3],
      [2, 1.06],
      [7.52, -7.52],
      [-7.52, 6.58],
    ]) {
      const action = expose(side, xs);
      for (let i = 0; i <= 180; i++) {
        const u = i / 180;
        const p = action.sample(u);
        const [a, b] = action.tiles.map((t) => t.piece);
        assert.ok(
          a.position.distanceTo(b.position) > 0.839,
          JSON.stringify({ xs, u, a: a.position, b: b.position }),
        );
        for (const { piece, path, to, rest } of action.tiles) {
          const bottom = piece.position.y - supportRadius(piece.quaternion);
          assert.ok(bottom > -1e-8);
          if (p === 0) assert.ok(piece.position.distanceTo(path.from) < 1e-8);
          if (p >= 0.22 && p <= 0.69 && path.from.distanceTo(to) > 1.28)
            assert.ok(bottom > 1.14);
          if (p === 1) {
            assert.ok(piece.position.distanceTo(to) < 1e-8);
            assert.ok(piece.quaternion.angleTo(rest) < 1e-6);
          }
        }
      }
    }
  }
});
test("a separated chow waits for the first palm before the second tile leaves the row", () => {
  for (const side of [0, 1, 2, 3]) {
    for (const slots of [
      [-7.52, 6.58],
      [6.58, -7.52],
      [0, 1.88],
      [0, -1.88],
    ]) {
      const turn = expose(side, slots);
      const left = slots[0] < slots[1] ? 0 : 1;
      const first = turn.tiles[left],
        second = turn.tiles[1 - left];
      let picked = false,
        met = false;
      const prior = new Vector3();
      for (let i = 0; i <= 480; i++) {
        const phase = i / 480;
        const { palm } = turn.guide(phase, 0, side, side === 3 ? -1 : 1);
        if (i) assert.ok(palm.distanceTo(prior) < 0.41);
        prior.copy(palm);
        if (first.piece.position.y > 1.65 && !met) {
          if (!picked)
            assert.ok(second.piece.position.equals(second.path.from));
          picked = true;
        }
        if (!met && second.piece.position.y > second.path.from.y + 0.002) {
          assert.ok(picked);
          assert.ok(
            first.piece.position.distanceTo(second.piece.position) < 1.85,
          );
          assert.ok(phase < turn.releaseRow);
          met = true;
        }
        if (phase >= turn.releaseRow && phase <= turn.releaseRow + 0.01) {
          for (const item of turn.tiles)
            assert.ok(
              item.piece.position.y - supportRadius(item.piece.quaternion) >
                1.14,
            );
        }
      }
      assert.ok(met && picked);
    }
  }
});

test("a concealed or added kong lands its raised tile on top of the centre", () => {
  for (const side of [0, 1, 2, 3])
    for (const concealed of [false, true]) {
      const turn = expose(
        side,
        concealed ? [4.7, 5.64, 6.58, 7.52] : [-2],
        concealed,
        !concealed,
      );
      turn.sample(1);
      const upper = turn.tiles.at(-1)!.piece;
      assert.equal(upper.position.y, 0.72);
      if (concealed) {
        assert.ok(
          turn.tiles.every(({ piece }) => piece.userData.kind === undefined),
        );
        const middle = turn.tiles[1].piece;
        assert.ok(
          Math.abs(upper.position.distanceTo(middle.position) - 0.48) < 1e-8,
        );
      }
    }
});

test("a delayed discard, exposed set and replacement share one wrist and one visible copy per tile", () => {
  for (const side of [0, 1, 2, 3]) {
    const history: { at: number; position: Vector3; active: number }[] = [];
    let now = 0;
    const arm = {
      hide() {},
      hold(p: Vector3, _: number, ...args: number[]) {
        if (_ === side)
          history.push({ at: now, position: p.clone(), active: args[5] });
      },
    } as unknown as Hands;
    const moves = new Movements(arm);
    const visible: Object3D[] = [];
    const batch = {
      add: (p: Object3D) => visible.push(p),
    } as unknown as TileBatch;
    const origin = new Vector3(-4, 0.24, 3.4);
    const rack = new Vector3(7.5, 0.24, NEAR_RACK).applyAxisAngle(
      up,
      (-side * Math.PI) / 2,
    );
    const action = {
      target: "incoming",
      side: (side + 1) % 4,
      draw: false,
      from: new Vector3(-8, 0.57, 0),
      to: origin,
      startYaw: 1.57,
      endYaw: 0.18,
      startTilt: 0,
      endTilt: -Math.PI / 2,
    };
    const turn = expose(side, [-4, -3.06]);
    moves.enqueue(action, 0);
    moves.enqueue(
      {
        ...action,
        side,
        draw: true,
        claim: true,
        uncover: turn,
        from: origin,
        to: rack,
        startYaw: 0.18,
        endYaw: (-side * Math.PI) / 2,
        startTilt: -Math.PI / 2,
      },
      10,
    );
    const finish =
      20 +
      moves.enqueue(
        {
          ...action,
          draw: true,
          side,
          target: "replacement",
          from: new Vector3(1, 0.72, 7),
          to: rack,
        },
        20,
      );
    assert.equal(finish, 2200);
    let loose = false,
      held = false,
      returned = false;
    for (now = 20; now < finish; now += 4) {
      moves.advance(now);
      visible.length = 0;
      moves.submit(batch);
      assert.equal(new Set(visible).size, visible.length);
      if (moves.has("incoming")) {
        assert.equal(visible.length, 4);
        assert.ok(moves.has("exposed-0") && moves.arriving("exposed-0"));
        if (!moves.holdRow(now)) loose = true;
        if (moves.holdRow(now)) held = true;
        if (visible[0].position.distanceTo(rack) < 0.02) {
          assert.ok(
            turn.tiles.every((t) => t.piece.position.distanceTo(t.to) < 1e-8),
          );
          returned = true;
        }
      } else assert.equal(visible.length, 1);
    }
    assert.ok(returned && loose);
    assert.equal(held, side === 0);
    for (let i = 1; i < history.length; i++) {
      const a = history[i - 1],
        b = history[i];
      const d = a.position.distanceTo(b.position);
      if (a.active > 0.1 && b.active > 0.1)
        assert.ok(d < 1.5, JSON.stringify({ side, a, b, d }));
    }
    moves.advance(finish + 1);
    assert.equal(moves.busy, false);
  }
});
