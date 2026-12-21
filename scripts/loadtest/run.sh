#!/usr/bin/env bash
# One checkout-rush run, end to end (docs/load-testing.md): a fresh event, the stand-in's counters reset, k6,
# then the stand-in's counters and the database's integrity checks. Exits 1 if any invariant broke.
#
#   PROFILE=rush500 scripts/loadtest/run.sh
#
# Needs: DATABASE_URL (the copy's database: scratch, or a TEST Supabase project with LOADTEST_REMOTE_DB_OK),
# BASE_URL (the app: http://127.0.0.1:3000), STANDIN_URL (http://127.0.0.1:12111), and k6 on PATH (or K6=path).
# Optional: PROFILE (rush100) or BUYERS, LOADTEST_CAPACITY (300), LOADTEST_PRICE_CENTS (2500), STANDIN_TOKEN,
# RESULTS_DIR (loadtest-results), and anything checkout-rush.js reads (ARRIVAL_SECONDS, ABANDON_RATE, …).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${DATABASE_URL:?Set DATABASE_URL (a scratch or test database, never the live one).}"
: "${BASE_URL:=http://127.0.0.1:3000}"
: "${STANDIN_URL:=http://127.0.0.1:12111}"
: "${PROFILE:=rush100}"
: "${K6:=k6}"
: "${RESULTS_DIR:=loadtest-results}"
export BASE_URL STANDIN_URL PROFILE K6_NO_USAGE_REPORT=true
case "$BASE_URL" in *sheltuh.com.au*) echo "Refusing to load-test production." >&2; exit 1 ;; esac

auth=()
[ -n "${STANDIN_TOKEN:-}" ] && auth=(-H "authorization: Bearer ${STANDIN_TOKEN}")
mkdir -p "$RESULTS_DIR"
stamp="$(date +%Y%m%d-%H%M%S)-${BUYERS:-$PROFILE}"

curl -fsS "${STANDIN_URL}/healthz" >/dev/null || { echo "The stand-in isn't answering at ${STANDIN_URL}." >&2; exit 1; }
seed="$(node "$here/db.mjs" seed)"
EVENT_ID="$(node -e 'console.log(JSON.parse(process.argv[1]).eventId)' "$seed")"
CAPACITY="$(node -e 'console.log(JSON.parse(process.argv[1]).capacity)' "$seed")"
export EVENT_ID CAPACITY
curl -fsS -X POST ${auth[@]+"${auth[@]}"} "${STANDIN_URL}/_standin/reset" >/dev/null
echo "Event ${EVENT_ID}: ${CAPACITY} tickets. Profile ${BUYERS:-$PROFILE}."

set +e
"$K6" run --quiet --summary-export "$RESULTS_DIR/$stamp-k6-metrics.json" -e SUMMARY_JSON="$RESULTS_DIR/$stamp-k6.json" "$here/checkout-rush.js"
k6_status=$?
set -e

# Let the stand-in's last webhooks land before reading anything back.
for _ in $(seq 1 60); do
  pending="$(curl -fsS ${auth[@]+"${auth[@]}"} "${STANDIN_URL}/_standin/stats" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const w=JSON.parse(d).webhooks;console.log(w.backlog+w.inFlight)})')"
  [ "$pending" = "0" ] && break
  sleep 2
done
sleep 2
curl -fsS ${auth[@]+"${auth[@]}"} "${STANDIN_URL}/_standin/stats" >"$RESULTS_DIR/$stamp-standin.json"
set +e
node "$here/db.mjs" verify "$EVENT_ID" | tee "$RESULTS_DIR/$stamp-verify.json"
verify_status=${PIPESTATUS[0]}
set -e
node -e '
  const s = require(process.argv[1]);
  const per = Object.entries(s.requests).map(([k, v]) => `${k}: ${v.total} (${v.rateLimited} rate-limited)`).join("\n  ");
  console.log(`Stand-in: ${s.sessionsCreated} sessions, ${s.paid} paid, ${s.refundsCreated} refunds, ${s.rateLimited} answered 429\n  ${per}`);
  console.log(`Webhooks: ${s.webhooks.delivered} delivered, ${s.webhooks.retries} retried, ${s.webhooks.failed} failed; app answered p50 ${s.webhooks.responseMs.p50} ms, p95 ${s.webhooks.responseMs.p95} ms`);
' "$(cd "$RESULTS_DIR" && pwd)/$stamp-standin.json"
echo "Results in $RESULTS_DIR/$stamp-*.json"
[ "$verify_status" -eq 0 ] || { echo "INTEGRITY CHECK FAILED" >&2; exit 1; }
exit "$k6_status"
