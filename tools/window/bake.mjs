// Start the local dev server, then FFMPEG=/path/to/ffmpeg node tools/window/bake.mjs
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
const fps = 24,
  duration = +process.env.LENGTH || 12;
const browser = await chromium.launch({
  channel:
    process.env.BROWSER_CHANNEL ||
    (process.platform === "win32" ? "msedge" : "chrome"),
  args: [
    "--enable-unsafe-swiftshader",
    ...(process.env.SOFTWARE ? ["--use-angle=swiftshader"] : []),
  ],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (c) => {
    if (c.type() === "error") errors.push(c.text());
  });
  await page.route("**/exposure", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><html><body></body></html>",
    }),
  );
  await page.goto("http://127.0.0.1:5173/exposure");
  await page.evaluate(
    async ({ fps, duration }) => {
      document.body.replaceChildren();
      window.bake = await (
        await import("/tools/window/room.js")
      ).setup(fps, duration);
    },
    { fps, duration },
  );
  const encoder = spawn(
    process.env.FFMPEG || "ffmpeg",
    [
      "-loglevel",
      "error",
      "-y",
      "-f",
      "image2pipe",
      "-framerate",
      String(fps),
      "-i",
      "-",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      process.env.CRF || "22",
      "-preset",
      "slow",
      "-g",
      "48",
      "-movflags",
      "+faststart",
      process.env.OUT || "client/art/window.mp4",
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const done = once(encoder, "close");
  try {
    for (let n = 0; n < fps * duration; n++) {
      const data = Buffer.from(
        await page.evaluate((i) => window.bake(i), n),
        "base64",
      );
      if (errors.length) throw Error(errors[0]);
      if (process.env.PREVIEW && n % 12 === 0)
        writeFileSync(process.env.PREVIEW + n + ".jpg", data);
      if (!encoder.stdin.write(data)) await once(encoder.stdin, "drain");
      if (n % fps === 0) console.log(n / fps);
    }
  } finally {
    encoder.stdin.end();
    if ((await done)[0] !== 0) throw Error("Encoding failed");
  }
} finally {
  await browser.close();
}
