# Quoter

A tablet on the wall that shows the latest motivational quote, fed once an hour by the Claude Warmup scheduled task.

## Language

**Quote**:
The current saying and its author: the one record the wall display shows. There is only ever one; a new quote replaces the old one.
_Avoid_: message, entry

**Fetched time** (`fetchedAt`):
When the Worker received the quote, stamped by the Worker and never by the sender.
_Avoid_: timestamp, created at

**Stale**:
Describes a quote whose fetched time is more than 3 hours ago, a sign that the hourly pipeline has stalled.
_Avoid_: old, expired

**Wall display**:
The page shown full-screen on the tablet on the wall. Any other browser on the same URL shows the same quote.
_Avoid_: kiosk, dashboard

**Warmup**:
The hourly run of the Claude Warmup scheduled task. Its purpose is to start a Claude usage window; publishing the quote is a side effect.
_Avoid_: cron, job
