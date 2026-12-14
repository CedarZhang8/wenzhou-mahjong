import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "browser.spec.ts",
  timeout: process.env.CI ? 240000 : 120000,
  expect: { timeout: 15000 },
  workers: 1,
  use: {
    baseURL: process.env.PLAYWRIGHT_TEST_ORIGIN || "http://127.0.0.1:5173",
    viewport: { width: 1440, height: 960 },
    launchOptions: {
      channel:
        process.env.BROWSER_CHANNEL || (process.env.CI ? "chromium" : "chrome"),
      args: [
        "--enable-unsafe-swiftshader",
        ...(process.env.CI || process.env.SOFTWARE
          ? ["--use-angle=swiftshader"]
          : []),
      ],
    },
  },
  webServer: process.env.PLAYWRIGHT_TEST_ORIGIN
    ? undefined
    : {
        command: "npm run dev",
        url: "http://127.0.0.1:5173",
        reuseExistingServer: true,
        timeout: 30000,
      },
  reporter: "list",
});
