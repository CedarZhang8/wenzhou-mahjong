// Portable test launcher, including machines with an offline Node runtime.
// Everything is bound to loopback. Closing the task releases all test rooms.
import { spawn } from "node:child_process";
import { createServer } from "vite";
import { createApp } from "../../server/app.ts";

const target = process.argv[2];
if (!["browser", "benchmark"].includes(target))
  throw new Error("Choose browser or benchmark");
const app = await createApp({ host: "127.0.0.1", port: 0, dbPath: ":memory:" });
process.env.GAME_SERVER_PORT = String(app.port);
const web = await createServer({
  server: {
    host: "127.0.0.1",
    port: 5199,
    strictPort: false,
    watch: null,
    open: false,
    hmr: false,
  },
  logLevel: "error",
});
try {
  await web.listen();
  const origin = web.resolvedUrls!.local[0];
  const args =
    target === "browser"
      ? [
          "node_modules/@playwright/test/cli.js",
          "test",
          ...process.argv.slice(3),
        ]
      : ["tests/render-bench.mjs"];
  const env = {
    ...process.env,
    PLAYWRIGHT_TEST_ORIGIN: origin,
    BENCH_URL: origin,
  };
  process.exitCode = await new Promise<number>((resolve, reject) => {
    const run = spawn(process.execPath, args, {
      env,
      stdio: "inherit",
      windowsHide: true,
    });
    run.once("error", reject);
    run.once("exit", (code) => resolve(code ?? 1));
  });
} finally {
  await web.close();
  await app.close();
}
