import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// An optional WebKit smoke test. The multiplayer cases need Chromium's
// input protocol, so keep the two engines' entry points separate.
export default defineConfig({
  ...base,
  grep: /table preview lets a visitor|table actions:/,
  use: {
    ...base.use,
    browserName: "webkit",
    launchOptions: {},
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  },
});
