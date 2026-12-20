import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

const baseURL = "http://127.0.0.1:8799";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 180000,
  forbidOnly: !!process.env.CI,
  updateSnapshots: "none",
  reporter: "list",
  expect: {
    timeout: 60000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.005,
      stylePath: resolve("e2e/snapshot.css"),
    },
  },
  use: {
    baseURL,
    timezoneId: "UTC",
    viewport: { width: 800, height: 500 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
    screenshot: "only-on-failure",
    trace: process.env.CI ? "retain-on-failure" : "off",
    launchOptions: {
      // Exercise the WebGL 2 renderer without requiring a GPU on GitHub runners.
      args: ["--disable-accelerated-2d-canvas", "--disable-features=WebGPU", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
      env: { ...process.env, FONTCONFIG_FILE: resolve("e2e/fonts.conf") },
    },
  },
  webServer: {
    command: "npx --no-install wrangler dev --local --ip 127.0.0.1 --port 8799 --persist-to .wrangler/e2e --var QUOTER_TOKEN:local-e2e",
    url: baseURL,
    timeout: 120000,
  },
});
