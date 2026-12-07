Publish a motivational quote to the wall display by running this Bash script exactly as written, in a single Bash call. Do not split it up or rewrite it.

```bash
set -u
: "${QUOTER_TOKEN:?QUOTER_TOKEN is not set in the cloud environment}"
# Primary source: zenquotes returns a JSON array; take "q" and "a" from the first element.
resp=$(curl -sS --max-time 20 https://zenquotes.io/api/random || true)
QUOTE=$(printf '%s' "$resp" | jq -r '.[0].q // empty' 2>/dev/null || true)
AUTHOR=$(printf '%s' "$resp" | jq -r '.[0].a // empty' 2>/dev/null || true)
SOURCE=zenquotes
# Fallback: dummyjson returns a JSON object; take "quote" and "author".
# Also fall back when zenquotes rate-limits: it then returns its notice as a quote by "zenquotes.io".
if [ -z "$QUOTE" ] || [ -z "$AUTHOR" ] || [ "$AUTHOR" = "zenquotes.io" ]; then
  resp=$(curl -sS --max-time 20 https://dummyjson.com/quotes/random || true)
  QUOTE=$(printf '%s' "$resp" | jq -r '.quote // empty' 2>/dev/null || true)
  AUTHOR=$(printf '%s' "$resp" | jq -r '.author // empty' 2>/dev/null || true)
  SOURCE=dummyjson
fi
if [ -z "$QUOTE" ] || [ -z "$AUTHOR" ]; then
  echo "FAILED: no usable quote from zenquotes or dummyjson"
  exit 1
fi
echo "Quote ($SOURCE): $QUOTE — $AUTHOR"
# Publish. jq builds the body so quotation marks in the quote stay valid JSON.
body=$(mktemp)
status=$(jq -n --arg quote "$QUOTE" --arg author "$AUTHOR" '{quote: $quote, author: $author}' |
  curl -sS --max-time 20 -o "$body" -w '%{http_code}' \
    -X POST https://quoter.markdsouza434.workers.dev/api/quote \
    -H "Authorization: Bearer $QUOTER_TOKEN" \
    -H 'Content-Type: application/json' \
    --data-binary @- || true)
echo "POST /api/quote: HTTP $status"
cat "$body"; echo
case "$status" in
  2??) echo "OK: quote is live" ;;
  *) echo "FAILED: quote was not published"; exit 1 ;;
esac
```

Then reply with one line: the quote, its author, and the HTTP status. If the script failed, say so plainly and include its output. Never print the value of QUOTER_TOKEN.
