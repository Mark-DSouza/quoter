import { expect, test } from "@playwright/test";
import { readFileSync, appendFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

test("compressed renderer stays within the offline download budget", () => {
  const bytes = gzipSync(readFileSync("public/galaxy-3d.js")).length;
  console.log(`Galaxy bundle: ${bytes} bytes gzipped`);
  expect(bytes).toBeLessThanOrEqual(350 * 1024);
});

test("animation keeps both particle batches single-pass and the quote stationary", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 240 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/quote", route => route.fulfill({
    json: { quote: "Keep going.", author: "Quoter" },
  }));

  // Count actual instanced draws submitted by Three.js, including any extra
  // back-face passes. Measure frame times separately from the CI budget.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "gpu", { value: undefined });
    const frames = window.renderSamples = [];
    const gl = WebGL2RenderingContext.prototype;
    const original = gl.drawElementsInstanced;
    gl.drawElementsInstanced = function (mode, count, type, offset, instances) {
      if (this.canvas.hasAttribute("data-particles") && count > 6 && frames.length < 16) {
        const time = document.timeline.currentTime;
        if (frames.at(-1)?.time !== time) frames.push({ time, submitted: performance.now(), calls: 0, triangles: 0 });
        const frame = frames.at(-1);
        frame.calls++;
        frame.triangles += count * instances / 3;
      }
      return original.apply(this, arguments);
    };
  });
  await page.goto("/");
  const canvas = page.locator("#galaxy canvas");
  await expect(canvas).toHaveAttribute("data-particles", "230000");
  const card = page.locator("#card");
  await expect(card).toContainText("Keep going.");
  const initial = await card.boundingBox();
  await page.waitForFunction(() => window.renderSamples.length >= 15);
  const frames = await page.evaluate(() => window.renderSamples.slice(4, 14));
  expect(await card.boundingBox()).toEqual(initial);
  expect(errors).toEqual([]);
  const fps = 1000 * (frames.length - 1) / (frames.at(-1).submitted - frames[0].submitted);
  const summary = `Chromium frame submissions at 360×240 (software renderer): ${fps.toFixed(1)} fps, ${frames[0].calls} particle draws, ${frames[0].triangles} triangles per frame.`;
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
  for (const frame of frames) {
    expect(frame.calls).toBe(2);
    // 35–50% dots (two triangles), remaining ribbons (16), rounded to batches of 64.
    expect(frame.triangles).toBeGreaterThanOrEqual(2070000);
    expect(frame.triangles).toBeLessThanOrEqual(2555000);
  }
});
