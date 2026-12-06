// Storage is shared by the tests in a file but fresh for each file, so the
// "nothing stored yet" case lives alone here.
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

it("GET /api/quote returns an uncacheable 404 before any quote has been stored", async () => {
  const res = await exports.default.fetch("https://quoter.test/api/quote");
  expect(res.status).toBe(404);
  expect(res.headers.get("cache-control")).toContain("no-store");
});
