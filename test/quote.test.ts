import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const BASE = "https://quoter.test";

interface StoredQuote {
  quote: string;
  author: string;
  fetchedAt: string;
}

function get(path = "/api/quote") {
  return exports.default.fetch(`${BASE}${path}`);
}

function post(body: string, token: string | null = "test-token", scheme = "Bearer") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token !== null) headers.authorization = `${scheme} ${token}`;
  return exports.default.fetch(`${BASE}/api/quote`, { method: "POST", headers, body });
}

function postQuote(quote: unknown, author: unknown, token?: string | null) {
  return post(JSON.stringify({ quote, author }), token);
}

async function storedQuote(): Promise<StoredQuote> {
  const res = await get();
  expect(res.status).toBe(200);
  return (await res.json()) as StoredQuote;
}

describe("the page", () => {
  it("is served as HTML at /", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain('id="quote"');
  });

  it("links a stylesheet that is served as CSS", async () => {
    const page = await (await get("/")).text();
    expect(page).toContain('href="/style.css"');
    const res = await get("/style.css");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/css");
  });
});

describe("the service worker", () => {
  it("is served as JavaScript at /sw.js, for a root-wide scope", async () => {
    const res = await get("/sw.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
  });

  it("is revalidated on every request, so a new deploy reaches the tablet", async () => {
    const res = await get("/sw.js");
    const cacheControl = res.headers.get("cache-control") ?? "";
    expect(cacheControl).toMatch(/no-cache|no-store|max-age=0\b/);
  });
});

describe("/api/quote with an unsupported method", () => {
  it.each(["PUT", "DELETE", "PATCH"])("responds to %s with an uncacheable 405 and an Allow header", async (method) => {
    const res = await exports.default.fetch(`${BASE}/api/quote`, {
      method,
      headers: { authorization: "Bearer test-token" },
    });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD, POST");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
});

describe("POST /api/quote", () => {
  it("stores a valid quote, which a later GET returns with a server-set fetchedAt", async () => {
    const before = Date.now();
    const res = await postQuote("Well begun is half done.", "Aristotle");
    expect(res.status).toBe(200);

    const got = await get();
    expect(got.status).toBe(200);
    expect(got.headers.get("cache-control")).toContain("no-store");
    const body = (await got.json()) as StoredQuote;
    expect(body.quote).toBe("Well begun is half done.");
    expect(body.author).toBe("Aristotle");
    expect(body.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    const fetchedAt = Date.parse(body.fetchedAt);
    expect(fetchedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(fetchedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("accepts the auth scheme in any letter case", async () => {
    const res = await post(JSON.stringify({ quote: "Case matters not.", author: "RFC 7235" }), "test-token", "bearer");
    expect(res.status).toBe(200);
    expect((await storedQuote()).quote).toBe("Case matters not.");
  });

  it.each([
    ["no token", null],
    ["the wrong token", "wrong-token"],
    ["a token that only shares a prefix", "test-token-but-longer"],
  ])("rejects a request with %s with 401 and leaves the quote unchanged", async (_label, token) => {
    await postQuote("Original", "Keeper");

    const res = await postQuote("Intruder", "Stranger", token);
    expect(res.status).toBe(401);

    expect((await storedQuote()).quote).toBe("Original");
  });

  const tooLong = "x".repeat(1001);

  it.each([
    ["invalid JSON", "{not json"],
    ["a JSON array", JSON.stringify(["quote", "author"])],
    ["JSON null", "null"],
    ["a missing quote", JSON.stringify({ author: "Aristotle" })],
    ["a missing author", JSON.stringify({ quote: "Well begun is half done." })],
    ["an empty quote", JSON.stringify({ quote: "", author: "Aristotle" })],
    ["a whitespace-only author", JSON.stringify({ quote: "Well begun.", author: "  \n\t " })],
    ["a non-string quote", JSON.stringify({ quote: 42, author: "Aristotle" })],
    ["a non-string author", JSON.stringify({ quote: "Well begun.", author: { name: "Aristotle" } })],
    ["a quote over 1000 characters", JSON.stringify({ quote: tooLong, author: "Aristotle" })],
    ["an author over 1000 characters", JSON.stringify({ quote: "Well begun.", author: tooLong })],
  ])("rejects %s with 400 and leaves the quote unchanged", async (_label, body) => {
    await postQuote("Original", "Keeper");

    const res = await post(body);
    expect(res.status).toBe(400);

    expect((await storedQuote()).quote).toBe("Original");
  });

  it("overwrites the previous quote with a second valid POST", async () => {
    await postQuote("First quote", "First Author");
    const res = await postQuote("Second quote", "Second Author");
    expect(res.status).toBe(200);
    const returned = (await res.json()) as StoredQuote;
    expect(returned.quote).toBe("Second quote");

    expect(await storedQuote()).toEqual(returned);
  });

  it("stores the quote and author trimmed of surrounding whitespace", async () => {
    await postQuote("  Padded quote \n", "\tPadded Author ");
    const stored = await storedQuote();
    expect(stored.quote).toBe("Padded quote");
    expect(stored.author).toBe("Padded Author");
  });

  it("accepts a quote and author of exactly 1000 characters", async () => {
    const max = "y".repeat(1000);
    const res = await postQuote(max, max);
    expect(res.status).toBe(200);
  });
});
