import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
const browser = await chromium.launch({
  channel:
    process.env.BROWSER_CHANNEL || (process.env.CI ? "chromium" : "chrome"),
  args: [
    "--enable-unsafe-swiftshader",
    ...(process.env.SOFTWARE ? ["--use-angle=swiftshader"] : []),
  ],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1249, height: 693 },
    deviceScaleFactor: 1,
  });
  page.on("pageerror", (e) => console.error(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text());
  });
  await page.goto(process.env.BENCH_URL || "http://127.0.0.1:5173/");
  await page.waitForLoadState("networkidle");
  for (const size of [0, 24, 52]) {
    const stats = await page.evaluate(async (size) => {
      document.querySelector("video")?.pause();
      const { TableScene } = await import("/client/TableScene.ts");
      const kind = (i) =>
        [
          "m1",
          "p2",
          "s3",
          "z1",
          "s6",
          "s9",
          "m8",
          "z3",
          "p5",
          "p7",
          "s1",
          "m3",
          "m7",
          "s4",
          "z4",
          "p9",
          "m6",
        ][i % 17];
      const host = document.createElement("div");
      host.style.cssText =
        "position:fixed;inset:0;z-index:200;width:1249px;height:585px;background:#132c29";
      document.body.append(host);
      const s = new TableScene(
        host,
        () => {},
        () => {},
      );
      const state = {
        phase: "playing",
        roundId: "r",
        myId: "me",
        turnId: "me",
        players: ["me", "a", "b", "c"].map((id, seat) => ({
          id,
          seat,
          handCount: seat === 0 ? 17 : 16,
        })),
        hand: Array.from({ length: 17 }, (_, i) => ({
          id: "t" + i,
          kind: kind(i),
          x: (i - 8) * 0.94,
          z: 8,
          angle: 0,
        })),
        wallPositions: Array.from(
          { length: 63 - size },
          (_, i) => 65 + size + i,
        ),
        publicTiles: Array.from({ length: size }, (_, i) => ({
          id: "p" + i,
          kind: kind(i),
          ownerId: "b",
          x: size === 24 ? ((i % 6) - 2.5) * 1.32 : ((i % 9) - 4) * 1.23,
          z:
            size === 24
              ? (Math.floor(i / 6) - 1.5) * 1.5
              : (Math.floor(i / 9) - 2.5) * 1.43,
          angle: size === 24 ? i * 0.33 : 0.13 * Math.sin(i),
        })),
      };
      s.update(state);
      s.setActive(true);
      await new Promise((r) => setTimeout(r, 1700));
      const frames = [],
        durations = [];
      let last = performance.now();
      for (let i = 0; i < 61; i++) {
        s.setSelection("t" + (i % 17));
        await new Promise(requestAnimationFrame);
        let now = performance.now();
        if (i > 0) frames.push(now - last);
        last = now;
      }
      const { calls, triangles } = s.renderer.info.render;
      for (let round = 0; round < 6; round++) {
        let start = performance.now();
        for (let n = 0; n < 50; n++) s.update({ ...state, version: n });
        durations.push((performance.now() - start) / 50);
      }
      const sorted = frames.sort((a, b) => a - b);
      const gl = s.renderer.getContext();
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const out = {
        discards: size,
        calls,
        triangles,
        frames: sorted.length,
        frameMedianMs: sorted[30],
        frameP95Ms: sorted[56],
        updateMedianMs: durations.sort((a, b) => a - b)[3],
        gpu: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
      };
      s.dispose();
      host.remove();
      return out;
    }, size);
    console.log(JSON.stringify(stats));
  }
  if (process.env.BENCH_REPLAY) {
    const replay = JSON.parse(await readFile(process.env.BENCH_REPLAY, "utf8"));
    const states = ["after26", "play27", "after27"].map((k) => {
      if (!replay[k])
        throw new Error("Missing snapshot " + k + " in the test replay");
      return replay[k];
    });
    const stats = await page.evaluate(async ([initial, play, after]) => {
      const { TableScene } = await import("/client/TableScene.ts");
      const { rowLayout } = await import("/shared/hand-row.ts");
      for (const s of [initial, play, after]) {
        const me = s.players.find((p) => p.id === s.myId);
        rowLayout(
          s.hand,
          s.game.melds
            .filter((m) => m.seat === me.seat)
            .map((m) => m.tiles.length),
        );
      }
      const host = document.createElement("div");
      host.style.cssText =
        "position:fixed;inset:0;z-index:200;width:1249px;height:585px";
      document.body.append(host);
      const table = new TableScene(
        host,
        () => {},
        () => {},
      );
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      try {
        table.setActive(true);
        table.update(initial);
        await wait(1700);
        const intervals = [],
          actors = new Set(),
          stalls = [];
        let peakCalls = 0,
          peakTriangles = 0;
        // Sample actual rendered frames on the unmodified browser clock.
        // The 24 fps capture clock would only measure the recorder.
        let last = performance.now(),
          previousFrame = table.renderer.info.render.frame;
        const start = last;
        table.update(play);
        let advanced = false;
        for (;;) {
          await new Promise(requestAnimationFrame);
          const now = performance.now();
          if (!advanced && now - start > 390) {
            table.update(after);
            advanced = true;
          }
          const { frame, calls, triangles } = table.renderer.info.render;
          if (previousFrame !== frame) {
            if (table.actor.side >= 0) {
              actors.add(table.actor.side);
              intervals.push(now - last);
              if (now - last > 33.4)
                stalls.push({
                  side: table.actor.side,
                  at: Math.round(now - start),
                  ms: Math.round((now - last) * 10) / 10,
                });
              peakCalls = Math.max(peakCalls, calls);
              peakTriangles = Math.max(peakTriangles, triangles);
            }
            previousFrame = frame;
            last = now;
          }
          if (advanced && !table.movements.busy) break;
          if (now - start > 12000) throw new Error("Animation did not settle");
        }
        if (!actors.has(0) || actors.size < 2 || !intervals.length)
          throw new Error("Missing discard/draw in benchmark");
        intervals.sort((a, b) => a - b);
        const percentile = (p) =>
          intervals[Math.ceil(p * intervals.length) - 1];
        await wait(1900);
        const idle = table.renderer.info.render.frame;
        await wait(600);
        return {
          motion: "discard+draw",
          actors: [...actors],
          peakCalls,
          peakTriangles,
          frames: intervals.length,
          frameMedianMs: percentile(0.5),
          frameP95Ms: percentile(0.95),
          frameP99Ms: percentile(0.99),
          longFrames: stalls.length,
          stalls,
          idlePassesIn600ms: table.renderer.info.render.frame - idle,
        };
      } finally {
        table.dispose();
        host.remove();
      }
    }, states);
    console.log(JSON.stringify(stats));
  }
} finally {
  await browser.close();
}
