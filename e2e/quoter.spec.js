import { expect, test } from "@playwright/test";

const quote = { quote: "The only way out is through.", author: "Robert Frost" };
const noon = new Date("2026-12-19T12:00:00Z");

async function fixedQuote(page) {
  // Avoid the stale marker depending on the runner's current date.
  await page.route("**/api/quote", route => route.fulfill({ json: quote }));
  await openQuote(page);
}

async function openQuote(page) {
  await page.goto("/");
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

  test("reloads the saved quote and the GPU bundle without the network", async ({ page, context, request }) => {
    await page.setViewportSize({ width: 320, height: 200 });
    const result = await request.post("/api/quote", {
      headers: { Authorization: "Bearer local-e2e" },
      data: quote,
    });
    expect(result.ok()).toBeTruthy();
    await openQuote(page);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    const response = await page.reload();
    expect(response.fromServiceWorker()).toBe(true);
    await expect(page.locator("#quote")).toHaveText(quote.quote);
    await expect(page.locator("#galaxy canvas")).toHaveAttribute("data-particles", "230000");
  });
});
