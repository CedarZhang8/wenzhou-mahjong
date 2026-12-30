// Render the actual web client on a separate machine. Neither production
// rooms nor authentication are needed. Do not expose this server on the LAN.
import { createServer } from "vite";
import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { handlingTake } from "./handling.mjs";

const env = process.env;
const shots = {
  window: { duration: 4.4 },
  lobby: { duration: 4.4 },
  handling: { initial: "after27", duration: 9.25 },
  view: { initial: "after23", duration: 3.75 },
  // Keep one client, one animation clock and one wall across the cuts.
  // The four snapshots are the same moves used in the public preview.
  sequence: {
    initial: "after24",
    duration: 15,
    steps: [
      [0.24, "after25"],
      [0.47, "play26"],
      [0.585, "after26"],
      [0.72, "after27"],
    ],
    cameras: [
      [0, 25, 75, -7],
      [0.455, 68, 97, 0],
      [0.694, 33, 98, 0],
    ],
  },
  discard: {
    initial: "after24",
    duration: 4.2,
    steps: [
      [0.27, "play25"],
      [0.65, "after25"],
    ],
  },
  draw: {
    initial: "after26",
    duration: 4.2,
    steps: [
      [0.24, "play27"],
      [0.63, "after27"],
    ],
  },
  claim: {
    initial: "beforeClaim",
    duration: 4.5,
    steps: [
      [0.1, "offer"],
      [0.46, "taken"],
    ],
  },
  deal: { initial: "ready", duration: 3.5, steps: [[0.22, "open"]] },
  still: { initial: "after23", duration: 0 },
};
const tasks = process.argv.slice(2);
if (!tasks.length || tasks.some((x) => !Object.hasOwn(shots, x))) {
  throw Error("Choose one or more shots from " + Object.keys(shots).join(", "));
}
const output = env.CAPTURE_DIR || "artifacts/capture";
const fps = Number(env.FPS || 24);
const viewport = { width: Number(env.W || 1280), height: Number(env.H || 720) };
const dpr = Number(env.DPR || 1);
const pitch = Number(env.PITCH || 33),
  zoom = Number(env.ZOOM || 98),
  yaw = Number(env.YAW || 0);
const keep = new Set((env.FRAMES || "0").split(",").map(Number));
const inputReplay = tasks.some((x) => shots[x].initial)
  ? JSON.parse(
      await readFile(
        env.REPLAY ||
          (tasks.every((x) => x === "sequence" || x === "handling")
            ? "client/preview/positions.json"
            : "artifacts/capture/replay.json"),
        "utf8",
      ),
    )
  : null;
const replay = Array.isArray(inputReplay)
  ? Object.fromEntries(
      ["after24", "after25", "play26", "after26", "after27"].map((key, i) => [
        key,
        inputReplay[i],
      ]),
    )
  : inputReplay;
const server = await createServer({
  server: {
    host: "127.0.0.1",
    port: 5191,
    strictPort: false,
    watch: null,
    hmr: false,
    open: false,
  },
  logLevel: "error",
});
let browser;
// A short group of raw canvas buffers is saved in Playwright's temporary
// profile. No network collector, public URL or per-frame PNG encoding.
const frameSize = viewport.width * viewport.height * 4;
const batchSize = Math.max(1, Math.floor((32 * 1024 * 1024) / frameSize));
async function drainFrames(page, film, count) {
  const pending = page.waitForEvent("download", { timeout: 15000 });
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(window.images, { type: "application/octet-stream" }),
    );
    window.images = [];
    a.download = "capture.rgba";
    a.click();
    window.batch = a.href;
  });
  const batch = await pending;
  try {
    const raw = await readFile(await batch.path());
    if (raw.length !== count * frameSize) throw Error("Incomplete video frame");
    await film.write(raw);
  } finally {
    await batch.delete();
    await page.evaluate(() => URL.revokeObjectURL(window.batch));
  }
}

function encoder(file, direct) {
  const input = direct
    ? [
        "-f",
        "rawvideo",
        "-pixel_format",
        "rgba",
        "-video_size",
        viewport.width + "x" + viewport.height,
      ]
    : ["-f", "image2pipe"];
  const ff = spawn(
    env.FFMPEG || "ffmpeg",
    [
      "-loglevel",
      "error",
      "-y",
      ...input,
      "-framerate",
      String(fps),
      "-i",
      "-",
      "-an",
      ...(direct ? ["-vf", "vflip"] : []),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "15",
      "-threads",
      "4",
      "-preset",
      "medium",
      "-movflags",
      "+faststart",
      file,
    ],
    { stdio: ["pipe", "ignore", "inherit"], windowsHide: true },
  );
  let error;
  ff.stdin.on("error", (e) => {
    error = e;
  });
  const done = once(ff, "close").catch((e) => {
    error = e;
    return [-1];
  });
  return {
    async write(data) {
      if (error) throw error;
      if (!ff.stdin.write(data)) {
        await Promise.race([once(ff.stdin, "drain"), done]);
        if (error || ff.exitCode !== null)
          throw error || Error("Encoder stopped");
      }
    },
    async end() {
      ff.stdin.end();
      const [code] = await done;
      if (error || code) throw error || Error("Encoding failed");
    },
  };
}

async function prepare(page, shot, scene) {
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForLoadState("networkidle");
  const config = shots[shot];
  if (scene) {
    await page.evaluate(
      async ({ initial, replay, desktop }) => {
        const { TableScene } = await import("/client/TableScene.ts");
        // A saved test replay may predate a rack layout change. Use the same
        // migration as RoomService, preserving tile identity, wall and order.
        const { rowLayout } = await import("/shared/hand-row.ts");
        for (const snapshot of Object.values(replay)) {
          const me = snapshot.players.find((p) => p.id === snapshot.myId);
          const sizes = (snapshot.game?.melds ?? [])
            .filter((m) => m.seat === me.seat)
            .map((m) => m.tiles.length);
          rowLayout(snapshot.hand, sizes);
        }
        // Use the ordinary table canvas and lens. Isolate it from the
        // controls to evaluate image quality without visible UI clues.
        const root = document.createElement("main");
        root.className = "app-shell";
        root.style = "position:fixed;inset:0;z-index:9999";
        const area = document.createElement("div");
        area.className = "table-stage has-room";
        const host = document.createElement("div");
        host.className = "table-canvas";
        host.style = "inset:0";
        document.body.append(root);
        root.append(area);
        area.append(host);
        window.replay = replay;
        window.scene = new TableScene(
          host,
          () => {},
          () => {},
          undefined,
          desktop ? "desktop" : "auto",
        );
        // Offline time is the output video clock, not the render time.
        // In a fixed-quality export, 24 fps mustn't simulate a slow GPU.
        if (desktop) window.scene.optics.motionScale.step = () => 1;
        window.scene.setActive(true);
        window.scene.update(replay[initial]);
        document.querySelector("video")?.pause();
      },
      {
        initial: env.SHOT || config.initial,
        replay,
        desktop: env.DESKTOP === "1",
      },
    );
    await page.waitForLoadState("networkidle");
  } else {
    if (shot === "window")
      await page.addStyleTag({ content: ".lobby-panel{visibility:hidden}" });
    await page.waitForFunction(
      () => document.querySelector("video")?.readyState >= 2,
    );
  }
  await page.waitForTimeout(850);
  return page.evaluate(() => {
    const base = performance.now();
    window.clock = 0;
    performance.now = () => base + window.clock;
    const film = document.querySelector("video");
    if (film) film.pause();
    if (window.scene) {
      const s = window.scene;
      cancelAnimationFrame(s.frame);
      s.frame = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (fn) => (fn === s.animate ? 0 : raf(fn));
      const gl = s.renderer.getContext(),
        ext = gl.getExtension("WEBGL_debug_renderer_info");
      // The export reads each frame synchronously. Real-time throttling
      // would otherwise duplicate frames on a software WebGL host.
      if (s.pending) gl.deleteSync(s.pending);
      s.pending = null;
      s.software = false;
      if (!s.actor.fingers || !s.optics.guests.uniforms.faces.value)
        throw Error("Model load failed");
      return ext
        ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
        : gl.getParameter(gl.RENDERER);
    }
    window.film = film;
    window.action = document.getAnimations().map((a) => {
      a.pause();
      return [a, a.currentTime];
    });
    return null;
  });
}

async function render(shot) {
  const config = shots[shot],
    scene = Boolean(config.initial);
  if (scene && !replay[env.SHOT || config.initial])
    throw Error("Missing replay state for " + shot);
  const dir = join(output, shot);
  await mkdir(dir, { recursive: true });
  const page = await browser.newPage({ viewport, deviceScaleFactor: dpr });
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  page.on("console", (m) => {
    if (m.text().includes("Shader Error")) failures.push(m.text());
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().endsWith("favicon.ico"))
      failures.push(r.url());
  });
  const gpu = await prepare(page, shot, scene);
  const gestures = shot === "handling" ? await handlingTake(page, fps) : null;
  if (scene && ["fit", "contact"].includes(env.PROFILE)) {
    const report = await page.evaluate(async (contact) => {
      const { measureSupport } = await import("/tools/capture/fit.mjs");
      return measureSupport(window.scene, contact);
    }, env.PROFILE === "contact");
    await writeFile(join(dir, "fit.json"), JSON.stringify(report));
  }
  const frames =
    shot === "still"
      ? 1
      : Math.round(Number(env.LENGTH || config.duration) * fps);
  // Split a long take into jobs. The simulation still starts at zero and
  // advances every gesture at the full time base, even in the lead-in.
  const first = Number(env.FIRST || 0);
  const end = Number(env.END || frames);
  if (
    first < 0 ||
    end > frames ||
    first >= end ||
    !Number.isInteger(first) ||
    !Number.isInteger(end) ||
    (shot !== "sequence" && (first || end !== frames))
  )
    throw Error("Invalid range for the replay");
  const direct =
    scene &&
    frames > 1 &&
    !env.ONLY &&
    !env.SCREENSHOT &&
    (await page.evaluate(({ width, height }) => {
      const gl = window.scene.renderer.getContext();
      return (
        gl.drawingBufferWidth === width && gl.drawingBufferHeight === height
      );
    }, viewport));
  const film =
    frames > 1 && !env.ONLY
      ? encoder(join(output, shot + ".mp4"), direct)
      : undefined;

  const stats = {
    shot,
    gpu,
    ...(scene &&
      (await page.evaluate(() => {
        const o = window.scene.optics;
        return {
          samples: o.buffer.samples,
          shadowWidth: o.light.contact.width,
          economy: o.output.material.uniforms.economy.value,
        };
      }))),
    frames: end - first,
    first,
    fps,
    viewport,
    pitch,
    yaw,
    zoom,
    dpr,
    maxDraws: 0,
    triangles: 0,
  };
  const started = performance.now();
  try {
    for (let frame = 0; frame < end; frame++) {
      if (gestures) await gestures(frame);
      const t = frame / fps + Number(env.OFFSET || 0);
      const updates = (config.steps || [])
        .filter(([part]) => frame === Math.floor(frames * part))
        .map(([, id]) => id);
      const change = config.cameras?.find(
        ([part]) => frame === Math.floor(frames * part),
      );
      const info = await page.evaluate(
        async ({
          frame,
          first,
          frames,
          change,
          shot,
          pitch,
          zoom,
          yaw,
          t,
          updates,
          upload,
        }) => {
          window.clock = t * 1000;
          if (!window.scene) {
            const film = window.film;
            const desired = (t + 0.002) % film.duration;
            if (Math.abs(film.currentTime - desired) > 0.00001) {
              await new Promise((resolve, reject) => {
                const timeout = setTimeout(
                  () => reject(Error("Video seek timed out")),
                  6000,
                );
                film.onseeked = () => {
                  clearTimeout(timeout);
                  resolve();
                };
                film.currentTime = desired;
              });
            }
            for (const [a, start] of window.action)
              a.currentTime = start + window.clock;
            return null;
          }
          const s = window.scene;
          if (change) s.setView(change[1], change[2], change[3]);
          else if (shot === "view") {
            const progress = frame / Math.max(1, frames - 1);
            // Replay a sequence of short camera adjustments at the same
            // controls exposed by the table, with a pause to examine the wall.
            const step = (a, b) => {
              const x = Math.max(0, Math.min(1, (progress - a) / (b - a)));
              return x * x * (3 - 2 * x);
            };
            const dp =
              0.45 * step(0.02, 0.13) +
              1.62 * step(0.12, 0.29) +
              0.76 * step(0.21, 0.47) -
              0.31 * step(0.46, 0.55) -
              2.05 * step(0.62, 0.84) +
              0.14 * step(0.87, 0.93);
            const dy =
              0.93 * step(0.025, 0.16) +
              0.64 * step(0.081, 0.31) -
              0.31 * step(0.29, 0.49) -
              0.88 * step(0.59, 0.71) -
              1.22 * step(0.63, 0.89) +
              0.27 * step(0.81, 0.98);
            s.setView(pitch + dp, zoom, yaw + dy);
          } else if (!frame) s.setView(pitch, zoom, yaw);
          for (const key of updates) s.update(window.replay[key]);
          if (frame < first - 2) {
            const { render, present } = s.optics;
            s.optics.render = s.optics.present = () => false;
            try {
              s.animate();
            } finally {
              Object.assign(s.optics, {
                render,
                present,
                shadowsInvalid: true,
              });
            }
            return null;
          }
          s.animate();
          if (frame < first) return null;
          const { calls, triangles } = s.renderer.info.render;
          const gl = s.renderer.getContext();
          if (gl.isContextLost()) throw Error("WebGL context lost");
          if (upload) {
            const begin = Date.now();
            const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
            const pixels = (window.rgba ??= new Uint8Array(w * h * 4));
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            const read = Date.now() - begin;
            (window.images ??= []).push(new Blob([pixels]));
            return { calls, triangles, read, send: Date.now() - begin - read };
          }
          return { calls, triangles };
        },
        {
          frame,
          first,
          frames,
          shot,
          pitch,
          zoom,
          yaw,
          change,
          t,
          updates,
          upload: direct,
        },
      );
      if (failures.length) throw Error(failures.join("\n"));
      if (frame < first) continue;
      const index = frame - first;
      if (direct && ((index + 1) % batchSize === 0 || frame === end - 1)) {
        await drainFrames(page, film, (index % batchSize) + 1);
      }
      if (info) {
        if (env.PROFILE === "1")
          console.log(
            frame,
            Math.round(performance.now() - started),
            info.read,
            info.send,
          );
        stats.maxDraws = Math.max(stats.maxDraws, info.calls);
        stats.triangles = Math.max(stats.triangles, info.triangles);
      }
      if ((!film || direct) && !keep.has(frame)) continue;
      const data = await page.screenshot({ scale: "css", type: "png" });
      if (keep.has(frame))
        await writeFile(
          join(dir, String(frame).padStart(3, "0") + ".png"),
          data,
        );
      if (!direct) await film?.write(data);
    }
    if (scene)
      await page.evaluate(() => {
        const s = window.scene;
        if (s.renderer.getContext().getError()) throw Error("WebGL error");
        s.dispose();
      });
    if (failures.length) throw Error(failures.join("\n"));
  } finally {
    await page.close();
    await film?.end();
  }
  stats.renderMs = Math.round(performance.now() - started);
  await writeFile(join(dir, "metrics.json"), JSON.stringify(stats, null, 2));
  console.log(JSON.stringify(stats));
}

try {
  await server.listen();
  browser = await chromium.launch({
    channel:
      env.BROWSER_CHANNEL ||
      (process.platform === "win32" ? "msedge" : "chrome"),
    args: [
      "--disable-renderer-backgrounding",
      "--enable-gpu",
      ...(env.SOFTWARE
        ? ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"]
        : []),
    ],
  });
  for (const shot of tasks) await render(shot);
} finally {
  await browser?.close();
  await server.close();
}
