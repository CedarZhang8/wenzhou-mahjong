// A repeatable input and animation study, using only the sanitised preview.
// The two claims are synthetic public events, never sent to a live room.
export async function handlingTake(page, fps) {
  await page.evaluate(async () => {
    const { reorderHand, rowLayout } = await import("/shared/hand-row.ts");
    const table = window.scene;
    const commands = [];
    table.send = (c, done) => commands.push({ c, done });
    const initial = structuredClone(table.snapshot);
    initial.turnId = initial.myId;
    table.update(initial);
    // The two fives sit nine slots apart. This also exercises the
    // intermediate pickup before the local player opens the set.
    const incoming = { id: "study-bamboo", kind: "s5" };
    window.stepStudy = (event) => {
      const next = structuredClone(table.snapshot);
      const game = next.game;
      const player = (i) => next.players.find((p) => p.seat === i);
      const expose = (seat, from, pair, tile) => {
        next.turnId = player(seat).id;
        player(seat).handCount -= 2;
        next.publicTiles = next.publicTiles.filter((t) => t.id !== tile.id);
        game.phase = "turn";
        game.melds.push({
          seat,
          type: "pung",
          concealed: false,
          tiles: [...pair, tile],
        });
        game.motions = [
          { id: seat === 0 ? 61 : 59, seat, kind: "pung", from, tile },
        ];
      };
      if (event === "moveHand" || event === "discard") {
        const { c, done } = commands.shift() ?? {};
        if (!c || c.type !== event)
          throw Error("Unexpected gesture: " + JSON.stringify(c));
        if (event === "moveHand") {
          reorderHand(next.hand, c.tileId, c.x);
          if (next.hand[3]?.id !== c.tileId)
            throw Error("Wrong insertion slot");
        } else {
          const index = next.hand.findIndex((t) => t.id === c.tileId);
          const [played] = next.hand.splice(index, 1);
          if (played.kind !== "m5" || Math.hypot(c.x + 4.7, c.z - 3.65) > 0.055)
            throw Error("Release missed the requested pose");
          if (Math.abs(c.angle - Math.PI / 12) > 0.001)
            throw Error("Wheel rotation was not retained at release");
          player(0).handCount--;
          rowLayout(next.hand);
          next.publicTiles.push({
            ...played,
            ownerId: next.myId,
            x: c.x,
            z: c.z,
            angle: c.angle,
            vx: 0,
            vz: 0,
          });
          game.motions = [{ id: 58, kind: "discard", seat: 0, tile: played }];
          game.phase = "response";
          next.turnId = null;
        }
        table.update(next);
        done?.(true);
        return;
      }
      if (event === "other") {
        const { id, kind } = next.publicTiles.at(-1);
        expose(
          1,
          0,
          [
            { id: "study-1", kind },
            { id: "study-2", kind },
          ],
          { id, kind },
        );
      } else if (event === "return") {
        player(1).handCount--;
        next.turnId = null;
        next.publicTiles.push({
          ...incoming,
          ownerId: player(1).id,
          x: -3.84,
          z: 3.88,
          angle: 0.21,
          vx: 0,
          vz: 0,
        });
        game.motions = [{ id: 60, kind: "discard", seat: 1, tile: incoming }];
        game.phase = "response";
      } else if (event === "local") {
        const pair = next.hand
          .filter((t) => t.kind === incoming.kind)
          .slice(0, 2);
        next.hand = next.hand.filter((t) => !pair.includes(t));
        rowLayout(next.hand, [3]);
        expose(0, 1, pair, incoming);
      } else throw Error("Unknown event");
      table.update(next);
    };
  });
  const at = (seconds) => Math.round(seconds * fps);
  const events = new Map([
    [at(1.13), "moveHand"],
    [at(2.33), "discard"],
    [at(3.1), "other"],
    [at(4.72), "return"],
    [at(5.65), "local"],
  ]);
  const cams = new Map([
    [at(2.49), [25, 75, -7]],
    [at(5.05), [33, 98, 0]],
    [at(7.89), [68, 97, 0]],
  ]);
  const drags = [
    [at(0.32), at(1), 5, 3],
    [at(1.48), at(2.2), 6, -1],
  ];
  let points;
  return async function step(frame) {
    await page.evaluate(
      (ms) => {
        window.clock = ms;
      },
      (frame * 1000) / fps,
    );
    for (const [begin, end, slot, to] of drags) {
      if (frame < begin || frame > end) continue;
      if (frame === begin) {
        points = await page.evaluate(
          ({ slot, to }) => {
            const s = window.scene;
            const hand = s.snapshot.hand;
            const p = s.meshes.get(hand[slot].id).position.clone();
            const screen = (q) => {
              const v = q.clone().project(s.camera);
              return [
                ((1 + v.x) * innerWidth) / 2,
                ((1 - v.y) * innerHeight) / 2,
              ];
            };
            const first = screen(p);
            if (to < 0) p.set(-4.7, 0.48, 3.65);
            else p.x = hand[to].x;
            return [first, screen(p)];
          },
          { slot, to },
        );
        await page.mouse.move(...points[0]);
        await page.mouse.down();
      }
      const t = (frame - begin) / (end - begin);
      const u = t * t * (3 - 2 * t);
      const [a, b] = points;
      await page.mouse.move(
        a[0] + (b[0] - a[0]) * u - (to < 0 ? 14 : 0) * Math.sin(Math.PI * u),
        a[1] + (b[1] - a[1]) * u - (to < 0 ? 6 : 2) * Math.sin(Math.PI * u),
      );
      if (to < 0 && frame === end - 1) await page.mouse.wheel(0, 100);
      if (frame === end) await page.mouse.up();
    }
    if (events.has(frame))
      await page.evaluate((e) => window.stepStudy(e), events.get(frame));
    if (cams.has(frame))
      await page.evaluate(
        (v) => window.scene.setView(...v, true),
        cams.get(frame),
      );
  };
}
