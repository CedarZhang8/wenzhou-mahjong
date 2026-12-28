// Capture the real pointer handlers on the sanitised preview. No live room,
// web socket, auth token, saved game or wall secret is used.
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";

const output = process.env.CAPTURE_DIR || "artifacts/gestures";
await mkdir(output, { recursive: true });
const viewport = { width: 1280, height: 720 };
const server = await createServer({
  server: { host: "127.0.0.1", port: 5193, watch: null, hmr: false },
  logLevel: "error",
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
    args: process.env.SOFTWARE
      ? ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
      : [],
  });
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.text().includes("Shader Error")) errors.push(m.text());
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => {
    document.querySelector("video")?.pause();
    const { TableScene } = await import("/client/TableScene.ts");
    const { default: states } = await import("/client/preview/positions.json");
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;inset:0;z-index:10000";
    document.body.append(host);
    const state = structuredClone(states.at(-1));
    state.turnId = state.myId;
    const commands = [];
    const table = new TableScene(
      host,
      (cmd, done) => commands.push({ cmd, done }),
      () => {},
    );
    table.setView(33, 98, 0);
    table.setActive(true);
    table.update(state);
    window.study = { table, state, commands, states };
  });
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => {
    const { table } = window.study;
    return (
      table.actor.fingers &&
      !table.frame &&
      table.optics.guests.uniforms.faces.value
    );
  });
  const [from, across, to] = await page.evaluate(() => {
    const { table, state } = window.study;
    window.study.now = performance.now.bind(performance);
    const gl = table.renderer.getContext();
    const update = gl.bufferSubData.bind(gl);
    window.study.bytes = 0;
    gl.bufferSubData = (...args) => {
      const data = args[2];
      if (data === table.factory.tiles.instanceMatrix.array)
        window.study.bytes += (args[4] || data.length) * data.BYTES_PER_ELEMENT;
      return update(...args);
    };
    const base = performance.now();
    const raf = requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) => (fn === table.animate ? 0 : raf(fn));
    window.study.time = 0;
    performance.now = () => base + window.study.time;
    const id = state.hand[6].id;
    window.study.id = id;
    const mesh = table.meshes.get(id);
    const point = (xyz) => {
      const p = xyz.clone().project(table.camera);
      return {
        x: ((1 + p.x) * innerWidth) / 2,
        y: ((1 - p.y) * innerHeight) / 2,
      };
    };
    const p = mesh.position.clone();
    return [
      point(p),
      point(p.set(-5.64, 0.63, 8.62)),
      point(p.set(-4.1, 0.48, 3.35)),
    ];
  });
  const samples = [];
  const frame = async (at, tag) => {
    const sample = await page.evaluate((at) => {
      const s = window.study;
      s.time = at;
      s.bytes = 0;
      const table = s.table;
      const gl = table.renderer.getContext();
      if (table.pending) {
        // The fence is a real-time pacing aid, not part of the replay clock.
        gl.deleteSync(table.pending);
        table.pending = null;
      }
      table.animate();
      const mesh = table.meshes.get(s.id);
      const point = mesh.position.clone().project(table.camera);
      // Check the broad left side of the tile against the rounded box of
      // its nearest neighbour on pickup. This is independent of the GPU.
      let intrusion = 0;
      if (at <= 124) {
        const other = table.meshes.get(s.state.hand[5].id);
        const inverse = other.quaternion.clone().invert();
        const v = mesh.position.clone();
        for (let i = -20; i <= 20; i++)
          for (let j = -12; j <= 12; j++) {
            v.set(-0.42, (0.512 * i) / 20, (0.182 * j) / 12)
              .applyQuaternion(mesh.quaternion)
              .add(mesh.position)
              .sub(other.position)
              .applyQuaternion(inverse);
            const separation = Math.hypot(
              Math.max(0, Math.abs(v.x) - 0.362),
              Math.max(0, Math.abs(v.y) - 0.512),
              Math.max(0, Math.abs(v.z) - 0.182),
            );
            intrusion = Math.max(intrusion, 0.058 - separation);
          }
      }
      const { calls, triangles } = table.renderer.info.render;
      return {
        at,
        intrusion,
        matrixBytes: s.bytes,
        calls,
        triangles,
        position: mesh.position.toArray(),
        orientation: mesh.quaternion.toArray(),
        screen: [
          ((1 + point.x) * innerWidth) / 2,
          ((1 - point.y) * innerHeight) / 2,
        ],
      };
    }, at);
    samples.push(sample);
    if (tag)
      await page.screenshot({
        path: join(output, tag + ".jpg"),
        type: "jpeg",
        quality: 96,
      });
  };
  const move = async (p) => page.mouse.move(p.x, p.y);
  const interpolate = (a, b, t) => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  await move(from);
  await frame(0, "rest");
  await page.mouse.down();
  await frame(70);
  for (let i = 1; i <= 12; i++) {
    await move(interpolate(from, across, i / 12));
    await frame(70 + i * 18, i === 8 ? "sort" : i === 1 ? "lift" : undefined);
  }
  for (let i = 1; i <= 25; i++) {
    await move(interpolate(across, to, i / 25));
    await frame(
      286 + i * 16,
      [6, 10, 14, 18, 25].includes(i) ? "cross-" + i : undefined,
    );
  }
  await page.mouse.up();
  await frame(702, "pending");
  const command = await page.evaluate(() => {
    const { cmd, done } = window.study.commands.at(-1);
    done(false);
    return cmd;
  });
  assert.equal(command.type, "discard");
  assert.ok(
    Math.abs(command.x + 4.1) < 0.025 && Math.abs(command.z - 3.35) < 0.025,
  );
  for (let i = 1; i <= 22; i++)
    await frame(702 + i * 17, i === 7 ? "return" : undefined);
  await frame(1230);
  const steps = samples.slice(1).map((p, i) => {
    const prev = samples[i];
    const dot = p.orientation.reduce(
      (v, n, j) => v + n * prev.orientation[j],
      0,
    );
    return {
      at: p.at,
      px: Math.hypot(...p.screen.map((n, j) => n - prev.screen[j])),
      deg: (2 * Math.acos(Math.min(1, Math.abs(dot))) * 180) / Math.PI,
    };
  });
  const max = (start, end, key) =>
    Math.max(
      ...steps.filter((p) => p.at > start && p.at <= end).map((p) => p[key]),
    );
  const benchmark = await page.evaluate(() => {
    const { table, state, now } = window.study;
    const inputs = Array.from({ length: 128 }, (_, index) => {
      const snapshot = structuredClone(state);
      snapshot.publicTiles[11].x += Math.sin(index * 0.1) * 0.1;
      return snapshot;
    });
    let repacks = 0;
    const pack = table.factory.beginStatic.bind(table.factory);
    table.factory.beginStatic = () => {
      repacks++;
      pack();
    };
    const timings = [];
    for (let i = 0; i < 12; i++) {
      repacks = 0;
      const start = now();
      for (const input of inputs) table.update(input);
      const ms = now() - start;
      if (i >= 3) timings.push(ms);
    }
    assertFinalPose();
    function assertFinalPose() {
      const expected = inputs.at(-1).publicTiles[11];
      if (table.items.get(expected.id).x !== expected.x)
        throw Error("Moved discard lost during snapshot replay");
    }
    return {
      medianUpdateMs: timings.sort((a, b) => a - b)[4],
      packets: inputs.length,
      repacks,
    };
  });
  const summary = {
    ...benchmark,
    matrixBytes: samples.reduce((total, p) => total + p.matrixBytes, 0),
    uploadedFrames: samples.filter((p) => p.matrixBytes > 0).length,
    pickupIntrusion: Math.max(...samples.map((s) => s.intrusion)),
    sortPx: max(70, 286, "px"),
    dragPx: max(286, 702, "px"),
    dragDegrees: max(286, 702, "deg"),
    releasePx: max(686, 702, "px"),
    returnPx: max(702, 1230, "px"),
    returnDegrees: max(702, 1230, "deg"),
    peakDraws: Math.max(...samples.map((s) => s.calls)),
    peakTriangles: Math.max(...samples.map((s) => s.triangles)),
  };
  console.log(summary);
  await writeFile(
    join(output, "metrics.json"),
    JSON.stringify({ summary, samples, steps }, null, 2),
  );
  await page.evaluate(() => window.study.table.dispose());
  assert.deepEqual(errors, []);
  if (process.argv.includes("--check")) {
    // Only deterministic geometric and upload bounds. Comparing wall
    // clock timings across shared software runners is not meaningful.
    assert.equal(summary.pickupIntrusion, 0);
    assert.ok(summary.sortPx < 29 && summary.dragPx < 15);
    assert.ok(summary.dragDegrees < 8 && summary.releasePx < 1);
    assert.ok(summary.returnPx < 29 && summary.returnDegrees < 9);
    assert.deepEqual(samples.at(-1).position, samples[0].position);
    assert.deepEqual(samples.at(-1).orientation, samples[0].orientation);
    assert.equal(summary.repacks, 0);
    assert.ok(summary.matrixBytes > 0 && summary.matrixBytes <= 16384);
  }
} finally {
  await browser?.close();
  await server.close();
}
