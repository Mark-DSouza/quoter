# The Claude Warmup scheduled task triggers each quote, not a Cloudflare cron

Each hourly quote comes from "Claude Warmup", a Claude Code cloud scheduled task (hourly at :43 UTC, on Haiku). The task's real job is to start a Claude usage window every hour. Fetching a quote and sending it to `POST /api/quote` is a side effect that gives the task something useful to do. We keep the task as the trigger so that the warmup keeps happening.

## Considered Options

- **A Cloudflare cron trigger on the Worker fetches the quote itself.** Rejected, though it is tempting. It would be cheaper (no model run) and more reliable (no LLM, no cloud environment, no network allowlist), and it would remove the need for a write token on a public endpoint. But it would quietly end the hourly warmup, which is the reason the task exists. Anyone who switches to a cron Worker must keep the warmup running some other way.

## Consequences

- The Worker needs an authenticated write endpoint and a shared `QUOTER_TOKEN`, held in two places: the Worker secret and the task's cloud environment.
- The pipeline depends on Claude's cloud scheduled tasks. When the task fails or stops, the wall keeps showing the last quote and adds a staleness marker after 3 hours.
- Haiku runs the publishing script in `scheduled-task/prompt.md` and has to be told to run it verbatim. A paraphrased script is the likeliest way for a run to break.
