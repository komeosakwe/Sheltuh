#!/usr/bin/env bash
# One checkout-rush run, end to end (docs/load-testing.md): a fresh event, the stand-in's counters reset, a
# warm-up checkout that must show up in the stand-in's counters (proof the app is talking to the stand-in, not
# Stripe), k6, then the stand-in's counters and the database's integrity checks. Exits 1 if any invariant broke.
#
#   PROFILE=rush500 scripts/loadtest/run.sh
#
# Needs: DATABASE_URL (the copy's database, marked as a load-test one: db.mjs migrate, or a TEST Supabase project
# marked by hand),
# BASE_URL (the app: http://127.0.0.1:3000), STANDIN_URL (http://127.0.0.1:12111), and k6 on PATH (or K6=path).
# Optional: PROFILE (rush100) or BUYERS, LOADTEST_CAPACITY (300), LOADTEST_PRICE_CENTS (2500), STANDIN_TOKEN,
# RESULTS_DIR (loadtest-results), VERCEL_BYPASS, PAYMENT_UI with APP_ACCESS_TOKEN and APP_BUYER_EMAIL, and anything
# checkout-rush.js reads (ARRIVAL_SECONDS, ABANDON_RATE, …).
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

# The positive check: one checkout through the app must make a session (or payment intent) on THIS stand-in.
# If the app's Stripe client points anywhere else (real Stripe above all), the counter doesn't move and nothing
# else is sent. The warm-up order is then cancelled (Back), so it holds nothing.
standin_made() {
  curl -fsS ${auth[@]+"${auth[@]}"} "${STANDIN_URL}/_standin/stats" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const s=JSON.parse(d);console.log((s.sessionsCreated||0)+(s.intentsCreated||0))})'
}
app=(-H "content-type: application/json" -H "x-forwarded-for: 198.19.255.254")
[ -n "${VERCEL_BYPASS:-}" ] && app+=(-H "x-vercel-protection-bypass: ${VERCEL_BYPASS}")
if [ "${PAYMENT_UI:-web}" = "payment_sheet" ]; then
  : "${APP_ACCESS_TOKEN:?PAYMENT_UI=payment_sheet needs APP_ACCESS_TOKEN and APP_BUYER_EMAIL (a signed-in, verified test account).}"
  : "${APP_BUYER_EMAIL:?PAYMENT_UI=payment_sheet needs APP_BUYER_EMAIL (the email of that account).}"
  app+=(-H "authorization: Bearer ${APP_ACCESS_TOKEN}")
fi
warm_body="$(node -e '
  const e = process.env, sheet = (e.PAYMENT_UI || "web") === "payment_sheet";
  console.log(JSON.stringify({
    lineItems: [{ ticketTypeId: e.TICKET_TYPE_ID || "ga", quantity: 1 }],
    buyerEmail: sheet ? e.APP_BUYER_EMAIL : "warmup@example.com",
    buyerName: "Warm Up",
    ...(sheet ? { paymentUi: "payment_sheet" } : {}),
  }));')"
warm_file="$(mktemp)"
before="$(standin_made)"
warm_status="$(curl -sS -o "$warm_file" -w '%{http_code}' -X POST "${app[@]}" \
  -H "idempotency-key: $(node -e 'console.log(crypto.randomUUID())')" \
  --data "$warm_body" "${BASE_URL}/api/events/${EVENT_ID}/checkout" || true)"
after="$(standin_made)"
if [ "$warm_status" != "201" ] || [ "$after" -le "$before" ]; then
  rm -f "$warm_file"
  echo "Warm-up checkout: HTTP ${warm_status}, stand-in sessions ${before} -> ${after}." >&2
  echo "REFUSED: the app didn't make its Stripe session on the stand-in at ${STANDIN_URL}. Its STRIPE_API_HOST may point elsewhere (real Stripe?). Nothing more was sent." >&2
  exit 1
fi
warm_order="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).orderId)' "$warm_file")"
rm -f "$warm_file"
curl -fsS -X POST "${app[@]}" "${BASE_URL}/api/orders/by-session/${warm_order}/cancel" >/dev/null || true
echo "Warm-up checkout reached the stand-in (sessions ${before} -> ${after}); its order was cancelled."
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
