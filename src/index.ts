const QUOTE_KEY = "current";
const MAX_LENGTH = 1000;

interface Quote {
  quote: string;
  author: string;
}

interface StoredQuote extends Quote {
  fetchedAt: string;
}

const NO_CACHE = { "cache-control": "no-store, max-age=0" };

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_CACHE, ...headers } });
}

async function getQuote(env: Env): Promise<Response> {
  const stored = await env.QUOTES.get(QUOTE_KEY, "json");
  if (stored === null) return json({ error: "No quote yet" }, 404);
  return json(stored);
}

async function sha256(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
}

// Compares digests rather than raw strings so both sides are always the same
// length: timingSafeEqual needs that, and it keeps the token's length secret.
async function isAuthorized(request: Request, env: Env): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer (.+)$/i.exec(header);
  if (!match || !env.QUOTER_TOKEN) return false;
  const [given, expected] = await Promise.all([sha256(match[1]), sha256(env.QUOTER_TOKEN)]);
  return crypto.subtle.timingSafeEqual(given, expected);
}

// A usable field is a string that is non-empty and at most MAX_LENGTH once trimmed.
function cleanField(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_LENGTH ? trimmed : null;
}

async function parseQuote(request: Request): Promise<Quote | null> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const { quote, author } = body as Record<string, unknown>;
  const cleanQuote = cleanField(quote);
  const cleanAuthor = cleanField(author);
  if (cleanQuote === null || cleanAuthor === null) return null;
  return { quote: cleanQuote, author: cleanAuthor };
}

async function setQuote(request: Request, env: Env): Promise<Response> {
  if (!(await isAuthorized(request, env))) return json({ error: "Unauthorized" }, 401);
  const parsed = await parseQuote(request);
  if (parsed === null) {
    return json({ error: `Body must be {"quote", "author"}: non-empty strings of at most ${MAX_LENGTH} characters` }, 400);
  }
  const record: StoredQuote = { ...parsed, fetchedAt: new Date().toISOString() };
  await env.QUOTES.put(QUOTE_KEY, JSON.stringify(record));
  return json(record);
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/quote") {
      switch (request.method) {
        case "GET":
        case "HEAD":
          return getQuote(env);
        case "POST":
          return setQuote(request, env);
        default:
          return json({ error: "Method Not Allowed" }, 405, { allow: "GET, HEAD, POST" });
      }
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
