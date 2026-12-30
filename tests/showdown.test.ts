import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./browser-fixture";
import { showdown } from "../client/showdown";

for (const scenario of ["discard", "rob"] as const) {
  test(
    "showdown replays the exact " +
      scenario +
      " tile for every seat, only after a win",
    async () => {
      const f = await fixture(scenario);
      try {
        for (let seat = 0; seat < 4; seat++) {
          const s = f.view(seat);
          const before = structuredClone(s);
          const result = showdown(s);
          assert.ok(result);
          assert.equal(
            result.method,
            scenario === "discard" ? "点炮" : "抢杠胡",
          );
          assert.equal(result.source, scenario === "discard" ? 0 : 1);
          assert.equal(result.winner, 2);
          assert.equal(result.tile.id, f.claimedId);
          assert.equal(result.hands[2].at(-1)?.id, f.claimedId);
          assert.deepEqual(
            result.hands[seat].map((t) => t.id).sort(),
            s.hand.map((t) => t.id).sort(),
          );
          const ids = [
            ...result.hands.flat(),
            ...s.game!.melds.flatMap((m) => m.tiles),
          ].map((t) => t!.id);
          assert.equal(new Set(ids).size, 65);
          assert.equal(ids.length, 65);
          assert.deepEqual(s, before);
          assert.equal(showdown({ ...s, phase: "playing" }), null);
          assert.equal(showdown({ ...s, roundId: "different" }), null);
          assert.equal(showdown({ ...s, audit: null }), null);
          assert.equal(
            showdown({ ...s, audit: { ...s.audit!, status: "exhausted" } }),
            null,
          );
          assert.equal(
            showdown({
              ...s,
              audit: { ...s.audit!, actions: s.audit!.actions!.slice(0, -1) },
            }),
            null,
          );
        }
      } finally {
        await f.close();
      }
    },
  );
}
