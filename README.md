# Quoter

Shows the latest motivational quote, large and full-screen, on an old Android tablet on the wall. Live at
https://quoter.markdsouza434.workers.dev (any browser can open it).

The quote comes from "Claude Warmup", an hourly Claude Code cloud scheduled task whose real job is to start a Claude
usage window. Read [ADR 0001](docs/adr/0001-claude-warmup-triggers-each-quote.md) before replacing it with a cron
job. Terms are defined in [GLOSSARY.md](GLOSSARY.md).

## How it fits together

```
Claude Warmup (hourly at :43 UTC, Haiku)
  fetches a quote: zenquotes.io, falling back to dummyjson.com
  └─ POST /api/quote  (Authorization: Bearer QUOTER_TOKEN)
       └─ Worker "quoter" stores {quote, author, fetchedAt} under one key in KV (QUOTES)
            └─ the page fetches GET /api/quote on load, every 5 minutes, and when it becomes visible
```

- **Worker** (`src/index.ts`): one Cloudflare Worker on the free tier. It serves `public/` as static assets and handles
  `/api/quote`.
  - `GET` (public, never cached): returns the stored quote, or 404 before the first one.
  - `POST`: needs the bearer token (401 without it). The body is `{"quote", "author"}`, both non-empty strings of at
    most 1000 characters once trimmed (400 otherwise). The Worker sets `fetchedAt` itself and overwrites the
    previous quote.
  - Any other method gets 405.
- **Page** (`public/`): the quote display uses plain HTML, CSS and ES5 JavaScript because the tablet's Chrome version is
  unknown. It fits the text to the screen, dims between 22:00 and 07:00 local time, shifts the text
  a few pixels on each new quote (against burn-in), and shows "Last new quote N h ago" when the quote is stale
  (fetched more than 3 hours ago). It keeps the last good quote in localStorage, and a service worker
  (`public/sw.js`) caches the app shell so the page starts offline. It is installable as a full-screen PWA and asks
  for a Wake Lock where the browser supports one. Each of these features is checked for before use.
- **Galaxy**: `public/galaxy.js` seeds a scene from the current hour, animates it and handles Canvas 2D fallback.
  The WebGPU/WebGL 2 renderer in `scene/riotters.js` adapts the [Galaxy Scene HTML export by Riotters R&D](https://riotters.dev/galaxy-scene).
  The GPU renderer keeps 230,000 particles and draws on each animation frame. The lighter Canvas 2D
  fallback targets 30 fps on older tablets, including WebGL 2 devices without float color buffers.
  Both renderers pause when hidden and show a still scene when reduced motion is enabled.
- **Scheduled task** (`scheduled-task/prompt.md`): the canonical prompt. It is a bash script, and the prompt tells
  Haiku to run it verbatim. Haiku is unreliable when it rewrites the script itself. The Worker URL is written into
  the script; the token comes from the environment.

## Develop and test

```sh
npm ci
npm run build       # bundles Three.js and the scene into public/galaxy-3d.js
npm test            # Vitest in a local Workers runtime with in-memory KV
npm run typecheck
```

The dev, test and deploy scripts build the galaxy automatically. Rerun `npm run build` after editing `scene/`
while the dev server is running. The generated script is gitignored. Quoter registers the service worker
without waiting for the 3D script. Once the core files are cached, the worker waits up to four seconds to
cache the optional script. If that download stalls or fails, the saved quote and Canvas 2D galaxy still
work offline. A later successful download can populate the cache.

### Continuous integration

Pull requests and pushes to `main` run two GitHub Actions jobs. The first checks TypeScript, the Worker API,
offline assets, and particle geometry. The second runs Chromium against a local Worker on port 8799 with
isolated KV storage. It needs no production secrets.

To run the browser suite on Ubuntu 24.04 with Node 24 and DejaVu fonts installed, use

```sh
npx playwright install --with-deps --only-shell chromium
npm run test:browser
```

Playwright compares day and night screenshots using a fixed clock and quote. The motion check isolates particle
trails so twinkling stars alone cannot pass it. Other checks cover rotation, reduced motion, hourly scene
changes, GPU fallback and offline startup with a cached, missing or stalled 3D script.
For intentional visual changes, run
`npm run test:browser -- --update-snapshots=all` on Linux, review the PNGs in `e2e/` and commit them. CI uploads
screenshots, diffs and traces on failure for seven days.

The performance checks limit the gzipped GPU bundle to 350 KiB and check the two instanced particle draws
and triangle counts at full density. Software-rendered FPS is reported in the job summary. Compare FPS and
power consumption on the wall tablet itself before drawing conclusions about hardware performance.

### Manual checks

To check it by hand, put `QUOTER_TOKEN=<any local value>` in `.dev.vars` (gitignored), run `npm run dev`, POST a
quote to `http://localhost:8787/api/quote` with that token, and open the page.

When you change the list of shell files in `public/sw.js`, bump its `CACHE_NAME`.

## Deploy

```sh
npx wrangler login   # once
npm run deploy
```

The shell is fetched network-first, so the tablet picks up a deploy on its next load while online.

To rebuild in another Cloudflare account, create the KV namespace (`npx wrangler kv namespace create QUOTES`), put
its id in `wrangler.jsonc`, deploy, and set the token (below). The `workers.dev` URL will change: update it in
`scheduled-task/prompt.md`, the scheduled task, its network allowlist and your `.env`.

## Local secrets

`.env` (gitignored) holds `QUOTER_URL` and `QUOTER_TOKEN` for manual curl tests and is the only local copy of the
token. `.env.example` lists the names. Never commit a token.

```sh
set -a; . ./.env; set +a
curl -sS "$QUOTER_URL/api/quote"
# This replaces the quote on the wall until the next hourly run:
curl -sS -X POST "$QUOTER_URL/api/quote" \
  -H "Authorization: Bearer $QUOTER_TOKEN" -H 'Content-Type: application/json' \
  -d '{"quote": "Test quote", "author": "Me"}'
```

## Set or rotate QUOTER_TOKEN

The token lives in two places, and they must match: the Worker secret and the scheduled task's cloud environment.
Between the two steps, hourly runs get a 401, so do both between runs (they happen at :43).

1. Generate a new value (for example `openssl rand -hex 32`) and save it as `QUOTER_TOKEN` in `.env`.
2. Set the Worker secret. It takes effect immediately, with no redeploy:
   `grep ^QUOTER_TOKEN= .env | cut -d= -f2- | npx wrangler secret put QUOTER_TOKEN`
3. In claude.ai, open the environment settings of the cloud environment that "Claude Warmup" uses and set
   `QUOTER_TOKEN` there. This has to be done in the UI: the scheduled-task API can't set environment variables.
4. Check: run the POST above with the new token, or run the task once by hand and look for `POST /api/quote: HTTP 200`
   in its log.

## The scheduled task

"Claude Warmup" runs hourly at :43 UTC on Haiku and is managed at claude.ai/code/routines. Its cloud environment
needs two things, both set in the claude.ai environment settings UI because the scheduled-task API can't set them:

- the `QUOTER_TOKEN` environment variable
- network access to `quoter.markdsouza434.workers.dev`, `zenquotes.io` and `dummyjson.com`

To change the task, edit `scheduled-task/prompt.md` first and then paste it into the task, so that the repo stays the
canonical copy. Keep the instruction to run the script verbatim. When zenquotes rate-limits, it returns its notice as
a quote by "zenquotes.io", which the script treats as a failure and falls back to dummyjson.

## Tablet setup

1. Open the live URL in Chrome and install it from Chrome's menu ("Install app" or "Add to Home screen"). Launch it
   from the home-screen icon: it opens full-screen with no browser bar.
2. Turn on Developer Options (usually by tapping "Build number" seven times under Settings → About tablet), then turn
   on Developer Options → "Stay awake while charging".
3. Keep the tablet plugged in.

The tablet's Android and Chrome versions are still unknown. On a browser too old for service workers, the page still
shows and refreshes quotes; only offline startup and installing as an app are lost.
