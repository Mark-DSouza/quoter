import { expect, test } from "@playwright/test";
import { BATCH } from "../scene/ribbons.js";

const quote = { quote: "The only way out is through.", author: "Robert Frost" };
const noon = new Date("2026-12-19T12:00:00Z");

async function fixedQuote(page) {
  // Avoid the stale marker depending on the runner's current date.
  await page.route("**/api/quote", route => route.fulfill({ json: quote }));
  await openQuote(page);
}

async function openQuote(page, waitUntil = "load") {
  await page.goto("/", { waitUntil });
  await expect(page.locator("#quote")).toHaveText(quote.quote);
  await expect(page.locator("#author")).toContainText(quote.author);
  await expect(page.locator("#galaxy")).toHaveAttribute("aria-hidden", "true");
}

test("daytime GPU scene at full density", async ({ page }) => {
  await page.clock.setFixedTime(noon);
  await fixedQuote(page);
  await expect(page.locator("#galaxy canvas")).toHaveAttribute("data-particles", "230000");
  await expect(page).toHaveScreenshot("daytime.png");
});

test("GPU particles move and switch to the next hour's scene", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 200 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // The noon preset has no surface ripples. Omit the star and dot quads
  // so changing their brightness cannot pass the orbital motion check.
  await page.addInitScript(batch => {
    const gl = WebGL2RenderingContext.prototype;
    const draw = gl.drawElementsInstanced;
    gl.drawElementsInstanced = function (mode, count) {
      if (count === 6 || count === 6 * batch) return;
      return draw.apply(this, arguments);
    };

    // Read back the completed frame directly instead of racing the compositor.
    Object.defineProperty(navigator, "gpu", { value: undefined });
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type === "webgl2") options = { ...options, preserveDrawingBuffer: true };
      return original.call(this, type, options);
    };
  }, BATCH);
  await page.clock.install({ time: noon });
  await page.clock.pauseAt(new Date("2026-12-19T12:59:56Z"));
  await fixedQuote(page);

  const frame = async () => {
    await expect(page.locator("#galaxy canvas")).toHaveAttribute("data-particles", "230000");
    return page.locator("#galaxy canvas").evaluate(canvas => canvas.toDataURL());
  };
  const first = await frame();
  const card = page.locator("#card");
  const position = await card.boundingBox();
  // Skip to the last animation frame of the two-second interval.
  await page.clock.fastForward(1984);
  await page.clock.runFor(16);
  const moved = await frame();
  expect(moved !== first, "The particle trails should move without twinkling stars or dots").toBe(true);
  await page.clock.fastForward(2000);
  const next = await frame();
  expect(next !== moved, "The hour boundary should change the scene").toBe(true);
  expect(await card.boundingBox()).toEqual(position);
  await expect(page.locator("#quote")).toHaveText(quote.quote);

  // A restart at 13:00 must reproduce the result of crossing the boundary.
  // This distinguishes reseeding from simply advancing the old animation.
  await page.reload();
  const reloaded = await frame();
  expect(reloaded === next, "The new scene should match a fresh load at 13:00").toBe(true);
});

test("WebGL 2 without float color buffers keeps the working 2D scene", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 200 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "gpu", { value: undefined });
    const gl = WebGL2RenderingContext.prototype;
    const original = gl.getExtension;
    gl.getExtension = function (name) {
      if (name === "EXT_color_buffer_float" || name === "EXT_color_buffer_half_float") {
        window.floatBufferRequested = true;
        return null;
      }
      return original.call(this, name);
    };
  });
  await fixedQuote(page);
  await page.waitForFunction(() => window.floatBufferRequested);
  await expectCanvasFallback(page);
});

async function expectCanvasFallback(page) {
  const canvas = page.locator("#galaxy canvas");
  await expect(canvas).not.toHaveAttribute("data-particles");
  const visible = await canvas.evaluate(element => {
    const ctx = element.getContext("2d");
    return ctx && ctx.getImageData(0, 0, 32, 32).data.some((v, i) => i % 4 !== 3 && v > 0);
  });
  expect(visible).toBe(true);
}

test("night on a phone when the GPU bundle fails to load", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-12-19T23:00:00Z"));
  await page.route("**/galaxy-3d.js", route => route.abort());
  await fixedQuote(page);
  await expect(page.locator("html")).toHaveClass("night");
  await expect(page.locator("#stale")).toBeHidden();
  await expect(page).toHaveScreenshot("night-phone.png", { threshold: 0.03 });
});

test("reduced motion freezes the fallback until the next hour", async ({ page }) => {
  await page.route("**/galaxy-3d.js", route => route.abort());
  await page.setViewportSize({ width: 320, height: 200 });
  await page.clock.install({ time: noon });
  await page.clock.pauseAt(new Date("2026-12-19T12:30:00Z"));
  await fixedQuote(page);
  const pixels = () => page.locator("#galaxy canvas").evaluate(canvas => {
    const data = canvas.getContext("2d").getImageData(0, 0, 32, 32).data;
    return data.reduce((sum, value) => sum + value, 0);
  });
  const initial = await pixels();
  await page.clock.fastForward(29 * 60000);
  expect(await pixels()).toEqual(initial);
  await page.clock.fastForward(60000);
  expect(await pixels()).not.toEqual(initial);
});

test("long quotes stay on screen when the tablet rotates", async ({ page }) => {
  const text = "We are what we repeatedly do. ".repeat(15).trim();
  await page.route("**/api/quote", route => route.fulfill({ json: { ...quote, quote: text } }));
  await page.route("**/galaxy-3d.js", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#quote")).toHaveText(text);
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.locator("#card").evaluate(card => {
      const rect = card.getBoundingClientRect();
      return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
        card.scrollWidth <= card.clientWidth && card.scrollHeight <= card.clientHeight;
    })).toBe(true);
  }
});

test.describe("offline startup", () => {
  test.use({ serviceWorkers: "allow" });

  test.beforeEach(async ({ page, request }) => {
    await page.setViewportSize({ width: 320, height: 200 });
    const result = await request.post("/api/quote", {
      headers: { Authorization: "Bearer local-e2e" },
      data: quote,
    });
    expect(result.ok()).toBeTruthy();
  });

  async function reloadOffline(page, context) {
    // Do not wait for the optional script to finish before checking control.
    await openQuote(page, "domcontentloaded");
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    const response = await page.reload();
    expect(response.fromServiceWorker()).toBe(true);
    await expect(page.locator("#quote")).toHaveText(quote.quote);
  }

  test("reloads the saved quote and the GPU bundle without the network", async ({ page, context }) => {
    await reloadOffline(page, context);
    await expect(page.locator("#galaxy canvas")).toHaveAttribute("data-particles", "230000");
  });

  for (const stalled of ["page", "worker"]) {
    test(`offline startup survives a stalled GPU request from the ${stalled}`, async ({ page, context }) => {
      let held;
      await context.route("**/galaxy-3d.js", route => {
        const source = route.request().serviceWorker() ? "worker" : "page";
        if (source === stalled && !held) {
          held = route; // Leave the request pending through activation.
          return;
        }
        return route.abort();
      });

      await reloadOffline(page, context);
      expect(held).toBeDefined();
      await expectCanvasFallback(page);
    });
  }

  test("installs the core shell even when the optional GPU bundle is missing", async ({ page, context }) => {
    let workerRequestedBundle = false;
    await context.route("**/galaxy-3d.js", route => {
      if (route.request().serviceWorker()) workerRequestedBundle = true;
      return route.fulfill({ status: 404, body: "" });
    });
    await reloadOffline(page, context);
    expect(workerRequestedBundle).toBe(true);
    await expectCanvasFallback(page);
  });
});
