# Load testing the checkout

How to rehearse an on-sale rush (hundreds of buyers on one event in the first
minute) without touching Stripe, Supabase or Vercel production.

Stripe forbids load-testing its API, and test mode allows only about 25
requests a second. So the rush runs against a **stand-in**, a small local
program that answers the Stripe calls our server makes, the way Stripe would,
and sends the signed webhooks back. Production can never use it: the server
refuses to start with the stand-in configured on the production deployment or
with a live key (below).

## What this proves, and what it doesn't

**It proves our side:**

- **Oversell safety.** Paid tickets never exceed capacity. The database
  enforces this with `ticket_types_not_oversold` and `fulfil_order`'s row
  lock, and a payment that arrives after a sell-out is refunded.
- **Idempotency.** Each buyer's `Idempotency-Key` makes one order and one
  Stripe session, even across double clicks and retries. A redelivered
  webhook issues nothing twice.
- **Webhook handling under load**: signature checks, fulfilment, refunds.
- **Our throughput and latency**: Postgres locking, the connection pool, and
  how a Stripe 429 surfaces to buyers.

**It doesn't prove Stripe's side.** Stripe's own capacity, its real
latencies, 3-D Secure, declines, and the embedded form in a browser are all
outside it. Two things close that gap:

1. **Ask Stripe to raise the limits.** The default live-mode limit is about
   100 operations a second. Before a big on-sale, write to Stripe support
   with the expected peak; they can raise it.
2. **A small real test-mode run** of at most 20 requests a second, end to
   end. See "Against real Stripe test mode" below.

## The pieces

| File | What it is |
| --- | --- |
| `lib/server/stripe-client.ts`, `lib/server/stripe-api-override.ts` | The server's Stripe client, and the override check. `STRIPE_API_HOST` (with `STRIPE_API_PORT` and `STRIPE_API_PROTOCOL`) points it at a stand-in. **Refused** on `VERCEL_ENV=production`, unless `STRIPE_SECRET_KEY` is `sk_test_`/`rk_test_`, and with a `pk_live_` publishable key. `instrumentation.ts` runs the check when the server starts, so such a server answers 500 to everything and takes no payment. Tests: `tests/server/stripe-client.test.ts`. |
| `scripts/loadtest/stripe-standin.mjs` | The stand-in, in plain Node. It needs no dependencies beyond the app's own `stripe` package, which it uses only to sign webhooks. |
| `scripts/loadtest/checkout-rush.js` | The k6 script: N guest buyers on one event. |
| `scripts/loadtest/db.mjs` | Database steps. `migrate` sets up a scratch database, `seed` creates a fresh event for each run, and `verify` runs the integrity checks after a run. |
| `scripts/loadtest/run.sh` | One run end to end: seed, reset the stand-in, run k6, wait for the webhooks, then report the stand-in's counters and verify the database. |

### Why not `stripe/stripe-mock`?

Stripe's official mock, `stripe/stripe-mock`, is **stateless**. A retrieve
returns fixture data, not the session we created, so the amount and metadata
are wrong and `fulfil_order`'s money check would fail. It also **never sends
webhooks**, so no payment could ever be confirmed. Our flow needs both.

### The stand-in

- **Endpoints.** It implements only what our server calls:
  - Checkout Sessions: create, retrieve, expire.
  - Payment intents: create, retrieve, cancel.
  - Refunds: create, retrieve.
  - Read-only lookups for accounts, external accounts and transfers.

  It keeps every object in memory.
- **Idempotency, as Stripe does it.** The same key and parameters replay the
  stored answer. The same key with other parameters is a 400. The same key
  while the first request is still running is a 409.
- **Latency.** `STANDIN_LATENCY_MS` (default 300) plus up to
  `STANDIN_JITTER_MS` (default 50) on every answer.
- **Rate limiting.** A token bucket answers 429 with `rate_limit`, which the
  SDK raises as `StripeRateLimitError`. There are two knobs:
  - `STANDIN_RATE_LIMIT`: requests a second per endpoint (default 25; 0 turns
    it off).
  - `STANDIN_GLOBAL_RATE_LIMIT`: across all endpoints (default off). Stripe's
    real limit is account-wide, so use `STANDIN_GLOBAL_RATE_LIMIT=25` for
    test mode and `=100` for live mode.
- **The buyer paying.** `POST /_standin/pay` with `{"clientSecret"}` (what the
  payment page handed out) or `{"orderId"}`. The stand-in pays the session or
  the app's payment intent, then after `STANDIN_WEBHOOK_DELAY_MS` (default
  1000) posts the signed events to `STANDIN_WEBHOOK_URL`:
  - `checkout.session.completed` and `payment_intent.succeeded`, as Stripe
    sends both;
  - `charge.refunded` after a refund;
  - `checkout.session.expired` when a session expires;
  - `payment_intent.canceled` when an intent is cancelled.

  Webhooks are signed with `STRIPE_WEBHOOK_SECRET` using Stripe's own
  `generateTestHeaderString`. Failed deliveries are retried with backoff (1,
  2, 4, 8, 16 s). `STANDIN_WEBHOOK_DUPLICATE_RATE` (0 to 1) delivers that
  share of events twice. `STANDIN_AUTO_PAY_MS` pays every session itself after
  that delay.
- **Counters.** `GET /_standin/stats` returns requests and 429s per endpoint,
  sessions, payments, refunds, and webhooks with the app's response times.
  `POST /_standin/reset` clears them.
- **Safety.**
  - Only `sk_test_`/`rk_test_` keys are accepted. A live key gets a 401 and a
    log line that never quotes it.
  - It refuses to start with a webhook URL on `sheltuh.com.au`.
  - It binds to 127.0.0.1 by default. Bound to any other address, it requires
    `STANDIN_CONTROL_TOKEN` (16+ characters), sent as `Authorization: Bearer`
    on `/_standin/*`.

### The k6 script

Each virtual user is one **guest** buyer. Checkout needs no account: no
login, no test users. Every buyer gets its own address from the benchmark
range 198.18.0.0/15, sent as `X-Forwarded-For`, so the per-client limits see
separate buyers, as they do on Vercel. `SHARED_IPS=n` makes buyers share n
addresses instead, as on venue wifi.

Each buyer goes through these steps:

1. **Arrives** in the first `ARRIVAL_SECONDS` (60). `ARRIVAL=spike` (the
   default) front-loads arrivals into the first seconds; `uniform` spreads
   them out.
2. **Picks 1 to 4 tickets**: 1 or 2 tickets 40% of the time each, 3 or 4
   tickets 10% each (about 1.9 a buyer).
3. **Starts checkout** with an `Idempotency-Key`, retried as our client
   retries (`lib/checkout-attempt-runner.ts`):
   - an in-progress 409 after its `Retry-After`;
   - a 503 once;
   - then the buyer presses again, up to twice, with the same key.

   `DOUBLE_CLICK_RATE` (5%) of buyers send the request twice at once.
4. **Loads the payment page** (`GET …/payment`, which reads Stripe's
   session). The buyer reloads it up to 3 times if it's busy.
5. **Spends 3 to 12 s on Stripe's form**, then pays through the stand-in.
   `ABANDON_RATE` (5%) of buyers leave instead.
6. **Waits on the confirmation page**, which polls every 2 s as the real page
   does: one payment check after the second "pending", and "still processing"
   after 12 polls. The script keeps polling for up to 2 minutes, to measure
   late confirmations.

Every buyer ends in exactly one **outcome**:

| Outcome | What happened |
| --- | --- |
| `paid` | Got tickets. |
| `soldOutAtCheckout` | Checkout said it was sold out. |
| `soldOutAtPayment` | The order was made, but the payment page said sold out. |
| `chargedThenRefunded` | Paid after the last tickets went to someone else, so the payment was refunded. |
| `abandoned` | Left on Stripe's form. |
| `gaveUpBusy` | Still 429 or 503 after the retries. |
| `failed` | The order failed after payment. |
| `confirmTimeout` | Not confirmed within the 2 minutes of polling. |
| `error` | Anything else. |

**Thresholds.** The run fails if:

- `paid_tickets` exceeds `CAPACITY`;
- any double click made two orders;
- any paid order had the wrong number of tickets.

**Profiles.** `PROFILE=rush100`, `rush500`, `rush1000` or `rush2000`, or set
`BUYERS=n`.

## Run it locally

You need Node 22, Postgres 16, and [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/).
Run everything from the repo root. Nothing here reads `.env.local`: the
variables are set on the command line, so no real key is ever picked up.

```bash
# 1. A scratch Postgres 16 (any local server you can create databases on), then the schema.
DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres LOADTEST_DB=sheltuh_loadtest \
  node scripts/loadtest/db.mjs migrate

# 2. Shared settings for the next steps. None of these is a real key: the stand-in accepts any sk_test_ value.
export DATABASE_URL=postgres://postgres@127.0.0.1:5432/sheltuh_loadtest
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54399            # nothing listens here; guest checkout never asks
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_loadtest
export NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_standin
export NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3000
export STRIPE_SECRET_KEY=sk_test_standin_loadtest
export STRIPE_WEBHOOK_SECRET=whsec_loadtest_local_only
export STRIPE_API_HOST=127.0.0.1 STRIPE_API_PORT=12111 STRIPE_API_PROTOCOL=http
export EMAIL_DOMAIN_CHECKS=off                                    # no DNS lookups for the fake buyers' addresses
export STANDIN_WEBHOOK_URL=http://127.0.0.1:3000/api/stripe/webhook

# 3. The app, production build.
npx next build && npx next start -p 3000 -H 127.0.0.1 &
#    Its log says "Stripe API override: talking to http://127.0.0.1:12111, not Stripe".

# 4. The stand-in (test-mode-like limits: 25/s per endpoint, 300 ms).
node scripts/loadtest/stripe-standin.mjs &

# 5. A run: 100, 500, 1000 or 2000 buyers on a fresh 300-ticket event.
BASE_URL=http://127.0.0.1:3000 PROFILE=rush500 RESULTS_DIR=loadtest-results scripts/loadtest/run.sh
```

`run.sh` prints three things:

- k6's summary: outcomes, busy answers, and p50/p95 latencies;
- the database's integrity check: oversell, duplicate ticket codes, paid
  orders with the wrong ticket count, orders by status, and paid tickets a
  second over the sale window;
- the stand-in's counters: Stripe calls and 429s per endpoint, and webhooks
  with the app's p50/p95 response.

It saves them as JSON in `RESULTS_DIR` (`loadtest-results/` is in no commit:
delete it or keep it outside the repo). It exits 1 if an invariant broke.

**Variations:**

- `LOADTEST_CAPACITY=1000`: a bigger event.
- `STANDIN_GLOBAL_RATE_LIMIT=100 STANDIN_RATE_LIMIT=0`: live-mode-like
  Stripe.
- `STANDIN_WEBHOOK_DUPLICATE_RATE=0.2`: redelivered webhooks.
- `ARRIVAL=uniform`: a gentler on-sale.
- `SHARED_IPS=20`: venue wifi.
- `APP_PAYMENT_SHEET=1` on the app with `PAYMENT_UI=payment_sheet` on k6: the
  native app's payment intents.

Seed and verify by hand with `node scripts/loadtest/db.mjs seed` and
`node scripts/loadtest/db.mjs verify <eventId>`.

On Windows, run `run.sh` from Git Bash, or run its steps by hand.

**Read local numbers as indicative.** One machine runs the app (one Node
process with a 5-connection pool, `POOL_MAX`), Postgres, the stand-in and k6
together. Production runs many function instances, each with its own pool,
in front of Supabase's pooler.

## Run it against a separate test copy (Vercel preview)

This exercises what local can't: Vercel's function concurrency, cold starts,
Supabase's pooler and network latency. **Never against production or the live
database.**

1. **Set up a test Supabase project of its own**, for example
   `sheltuh-loadtest` on the free tier. Apply the migrations to it
   (`supabase link` to that project, then `supabase db push`). Don't reuse the
   live project, and don't put it on the live project's branch.
2. **Put the stand-in on a reachable host with TLS**, for example a small VM
   behind Caddy, or `cloudflared tunnel --url http://127.0.0.1:12111`. Start it
   with:
   - `STANDIN_BIND=0.0.0.0` and a random `STANDIN_CONTROL_TOKEN`;
   - `STANDIN_WEBHOOK_URL=https://<preview-url>/api/stripe/webhook`;
   - the preview's `STRIPE_WEBHOOK_SECRET`.

   If the preview has Deployment Protection, also set
   `STANDIN_WEBHOOK_BYPASS=<bypass secret>`.
3. **Make a preview deployment from a dedicated branch** (e.g. `loadtest`),
   with environment variables scoped to that branch only (Vercel → Settings →
   Environment Variables → Preview → branch):

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | The test project's pooler URL |
   | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The test project's |
   | `STRIPE_SECRET_KEY` | `sk_test_standin_dummy`: not even a real test key, so nothing can reach Stripe |
   | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_test_standin_dummy` |
   | `STRIPE_WEBHOOK_SECRET` | A random `whsec_…`, shared with the stand-in |
   | `STRIPE_API_HOST`, `STRIPE_API_PROTOCOL` | The stand-in's host name, and `https` |
   | `EMAIL_DOMAIN_CHECKS` | `off` |

   Leave SMTP unset. `VERCEL_ENV` is `preview` there. Were these variables
   ever set on Production, the server would refuse to start.
4. **Seed and run**:

   ```bash
   DATABASE_URL=<test project URL> LOADTEST_REMOTE_DB_OK=this-is-a-test-project \
     node scripts/loadtest/db.mjs seed
   BASE_URL=https://<preview-url> STANDIN_URL=https://<stand-in-host> STANDIN_TOKEN=… \
     VERCEL_BYPASS=… LOADTEST_REMOTE_DB_OK=this-is-a-test-project DATABASE_URL=… \
     PROFILE=rush500 scripts/loadtest/run.sh
   ```

5. **Watch Supabase's connection count and Vercel's function metrics** during
   the run.

**One load generator is one client.** On Vercel, `X-Forwarded-For` is
overwritten by the platform, so every buyer from one machine shares one
address. The per-client limits are 10 paid checkouts a minute and 20 per
event per 10 minutes, so they refuse most buyers with 429
`client_rate_limited`. That's the limit working, not a capacity problem. To
test a real rush on a preview, spread k6 over many source addresses: Grafana
Cloud k6 load zones, or several small VMs each running a slice with
`BUYERS=n`. Don't weaken the limits for a test.

## Against real Stripe test mode (small, end to end)

Use the preview above with a real `sk_test_` key and its webhook endpoint,
and without `STRIPE_API_HOST`. Keep it under Stripe's test-mode limit of 25
operations a second, shared with anyone else using that account: each buyer
is about 2 calls (create, retrieve), so stay at or below 10 buyers a second.

```bash
BASE_URL=https://<preview-url> EVENT_ID=… BUYERS=300 ARRIVAL=uniform ARRIVAL_SECONDS=60 \
  PAY_MODE=none k6 run scripts/loadtest/checkout-rush.js
```

`PAY_MODE=none` stops at the payment page, because nothing can pay Stripe's
real form from k6. It proves session creation and retrieval at about 10
calls a second. Then pay a handful by hand with `4242 4242 4242 4242`, with
3-D Secure (`4000 0025 0000 3155`) and with a decline (`4000 0000 0000 9995`).
Watch the webhooks arrive in the Dashboard, or forward them with
`stripe listen`.

## Results: local, 21 Dec 2026

Setup: one 4-core container running Postgres 16, `next start` (one process,
pool of 5), the stand-in and k6 together. The stand-in answered in
300 ms (+0–50) with 25 requests a second per endpoint and delivered webhooks
after 1 s. Each run used a fresh 300-ticket general admission event at A$25,
a front-loaded arrival over 60 s, 5% double clicks and 5% abandons. The last
column is the 1,000-buyer run again, with live-mode-like Stripe (100 a second
across all endpoints).

| | 100 buyers | 500 | 1,000 | 1,000, live-like Stripe |
| --- | --- | --- | --- | --- |
| Paid orders / tickets | 93 / 168 | 165 / 300 | 167 / 300 | 151 / 300 |
| **Oversell** (paid tickets over 300) | **0** | **0** | **0** | **0** |
| Duplicate orders / tickets / wrong counts | 0 | 0 | 0 | 0 |
| Sold out at checkout | 0 | 178 | 350 | 345 |
| Sold out on the payment page | 0 | 38 | 284 | 105 |
| **Charged, then refunded** (paid after the sell-out) | 0 | **100** | **174** | **379** |
| Abandoned (as configured) | 7 | 18 | 22 | 20 |
| Gave up "busy" | 0 | 1 | 3 | 0 |
| Busy answers seen (503 / any 5xx) | 0 / 0 | 176 / 263 | 611 / 771 | 3 / 68 |
| Stripe 429s (session create / retrieve / refund) | 0 | 176 / 87 / 0 | 611 / 160 / 31 | 3 / 65 / 10 |
| Sold out after | (didn't sell out) | 20 s | 25 s | 20 s |
| Paid tickets a second over the sale | 2.4 | 15.0 | 11.9 | 15.1 |
| Checkout start, p50 / p95 | 0.39 / 0.76 s | 2.3 / 9.3 s | 8.0 / 33.7 s | 4.2 / 15.3 s |
| Payment page, p50 / p95 | 0.36 / 0.74 s | 1.5 / 4.7 s | 5.1 / 8.3 s | 2.7 / 8.3 s |
| Pay → confirmation page shows tickets, p50 / p95 | 2.0 / 2.1 s | 4.1 / 7.1 s | 10.8 / 11.1 s | 11.2 / 12.0 s |
| **Time to a confirmed ticket** (excl. time on Stripe's form), p50 / p95 | **2.8 / 3.5 s** | **8.0 / 15.4 s** | **20.9 / 27.8 s** | **16.9 / 19.0 s** |
| Webhook handled by the app, p50 / p95 | 34 / 173 ms | 167 / 3,636 ms | 455 / 6,421 ms | 360 / 3,992 ms |
| Webhook deliveries failed (after retries) | 0 | 0 | 0 | 0 |

Two notes on the timings:

- "Pay → confirmation" includes the stand-in's 1 s webhook delay and the
  page's 2 s polling. A 2 s floor is the page, not the server.
- Refund calls that Stripe rate-limited answered the webhook 500. The
  stand-in redelivered, as Stripe does, and every one then succeeded (31 and
  10 retries).

**What the numbers say:**

- **Integrity held at every size.** There was no oversell, no duplicate
  order or ticket, and every paid order had exactly its tickets. This held
  through double clicks, Stripe 429s and 503 retries, webhook retries, and
  hundreds of concurrent `fulfil_order` calls.
- **General admission charges people after a sell-out.** Tickets are only
  taken when the payment arrives (by design: "Payment flow", step 3). In a
  rush, everyone who starts checkout before the sell-out can pay, and the
  late ones are refunded. That was 100 of 265 payments at 500 buyers and 174
  of 341 at 1,000. With live-mode Stripe limits, more buyers get through to
  pay: 379 of 530 payments (72%) were refunded. The refunds are correct and
  automatic, but a buyer who is charged and then refunded is a poor
  experience, and each refund still costs Stripe's fee. A short hold on
  general admission tickets at checkout (as seated events already have)
  would turn these into "sold out" before payment. This is a product
  decision for the architect and owner.
- **Stripe's rate limit is the first bottleneck,** not our database. At
  test-mode limits, a Stripe 429 on session create becomes our 503
  `payment_provider_unavailable`. The client retries and the buyer presses
  again, which stretches checkout p95 to 9 s (500 buyers) and 34 s (1,000
  buyers). With live-mode limits the 503s almost vanish (611 → 3).
- **The payment page answers 500 to a Stripe 429** on its session retrieve
  (logged as "Unhandled API error"). A 503 with `Retry-After` would be the
  better answer. It's a follow-up, not a data risk.
- **Our webhook p95 grows to 4–6 s on one process with 5 connections.**
  `fulfil_order` serialises on the ticket type row, by design. Production
  spreads requests over many instances, so a preview run (above) gives the
  real figure.
