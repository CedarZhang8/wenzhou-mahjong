import { chromium } from "@playwright/test";
const browser = await chromium.launch({
  channel: process.env.CI ? "chromium" : "chrome",
  args: ["--enable-unsafe-swiftshader"],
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
      const out = {
        discards: size,
        calls,
        triangles,
        frames: sorted.length,
        frameMedianMs: sorted[30],
        frameP95Ms: sorted[56],
        updateMedianMs: durations.sort((a, b) => a - b)[3],
        gpu: s.renderer.getContext().getParameter(7937),
      };
      s.dispose();
      host.remove();
      return out;
    }, size);
    console.log(JSON.stringify(stats));
  }
} finally {
  await browser.close();
}
