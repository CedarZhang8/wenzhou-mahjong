import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "browser.spec.ts",
  timeout: process.env.CI ? 240000 : 120000,
  expect: { timeout: 15000 },
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5173",
    viewport: { width: 1440, height: 960 },
    launchOptions: {
      channel: process.env.CI ? "chromium" : "chrome",
      args: [
        "--enable-unsafe-swiftshader",
        ...(process.env.CI ? ["--use-angle=swiftshader"] : []),
      ],
    },
  },
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: true,
    timeout: 30000,
  },
  reporter: "list",
});
