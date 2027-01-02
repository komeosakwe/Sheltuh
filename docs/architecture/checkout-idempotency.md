[Architecture index](README.md)

## Checkout idempotency

Payment audit item 4 (`supabase/migrations/20261109000400_checkout_attempts.sql`,
`lib/server/checkout-attempts.ts`, `lib/api/checkout-attempt.ts`). Before it,
every paid checkout request made a new pending order and a new Stripe Checkout
Session, so a double click or a retry after a lost response made two of each
(and, seated, a second hold attempt).

- **The key.** Every checkout request may send an `Idempotency-Key` header: a
  random (version 4) UUID the client keeps for one attempt at one basket
  (lowercased; anything else, the nil UUID or another version or variant
  included, is a 400 `invalid_idempotency_key`). It's **optional for now** (owner
  decision D8): without it, the server makes one up, so the request behaves
  exactly as before (a new order every time). Our own client always sends
  one. Free checkouts honour it too ("Free orders" below). Plan for the
  next release: require it on paid checkouts (a 400 without it) once the
  current client has been live long enough that no cached old page still
  posts without it.
- **The attempt** (`private.checkout_attempts`, one row per key; the key is
  unique on its own, so a key reused for another event is caught). Its
  fingerprint is a SHA-256 of the event, kind, the canonical basket (ticket
  type ids and quantities, map version and seat ids, sorted), the
  normalised buyer email (trimmed, lowercased), the tracking code and, only
  when there is one, the Support Sheltüh amount (so a basket without it
  hashes as it always did, and a replay with another amount is a 422).
  Prices aren't in it: they come from the database, and a replay returns
  the order as it was made.
- **Answers for a key already used:**
  - the same basket while its session is open (order pending, session and
    any hold unexpired): **200** with the same `{url, orderId}` (`url` is
    our payment page, `/checkout/pay?order=…`, which reads the embedded
    session's client secret itself; seated also `holdExpiresAt`),
    `Idempotent-Replayed: true`, `private, no-store`;
  - still being made by another request (a live lease): **409**
    `checkout_in_progress`, `Retry-After` and `retryAfterSeconds` (2);
  - a different basket, buyer, tracking code, promo code or event: **422**
    `idempotency_key_reused`;
  - its checkout ended (the order was cancelled, Back from the payment page,
    or failed, or the session or hold expired): **409** `checkout_expired`,
    "start a new checkout" (the client then uses a new key);
  - its order is paid, or was paid and then refunded or is being refunded:
    **409** `checkout_completed`, worded for what happened (only a `paid`
    order says "check your email for your tickets"; `oversold_refund_required`
    says it's being refunded in full, `refunded` that it was, with no
    tickets);
  - the key belongs to another client: **409** `checkout_other_client`
    (below), with no URL or order id;
  - its last try failed: tried again (below).
  The first look is a plain read, before the request's own checks, so a
  replay isn't refused for seats its own order holds or tickets sold since.
  A seated request refused for taken seats looks again, so a double click
  racing its twin gets the twin's answer rather than "taken".
  `begin_checkout_attempt` then decides again under the row lock.
- **Bound to the requester.** The attempt stores the requester's client key
  (the same keyed IP hash as the per-client limits). A request with the
  same key from a different client key gets 409 `checkout_other_client`
  ("started from another connection; start a new checkout"): it can't read
  the order id (the confirmation page's credential) or the payment page's
  URL, retry the attempt or take over its lease, and the attempt is
  unchanged.
  A key leaked from one buyer's page is therefore useless elsewhere. A
  buyer whose address changes mid-attempt (wifi to mobile) gets the 409,
  and the client starts a new attempt. With no usable IP header (never on
  Vercel) or no `STRIPE_WEBHOOK_SECRET`, the client key is null and null
  matches only null: the binding then fails open for those requests (they
  can replay each other's attempts, as before this change), logged as for
  the limits.
- **Concurrency.** Two requests with one new key both insert; the second's
  `on conflict` waits for the first to commit and then sees its live lease
  (409). The lease is 90 seconds, above the route's `maxDuration` (60), so
  it only lapses once its request is gone; a later request then takes over.
  Lock order: the attempt row, the limit counters, then (releasing an old
  order) the seat lock and the order. Nothing that holds a seat lock or an
  order row goes on to lock an attempt. Finishing locks the attempt, then
  the order.
- **Stripe.** `checkout.sessions.create` gets `idempotencyKey:
  checkout-session-<orderId>`, a 15-second timeout and one network retry.
  The session is the embedded one described in "Payment flow" (`ui_mode`
  `embedded_page`, `return_url`, Adaptive Pricing off, nothing saved),
  built from the order as stored (lines, fee, email, title; seated: the
  seats), with `expires_at` fixed by the order: its creation + 33 minutes
  (general admission, `GA_CHECKOUT_SESSION_MINUTES`) or + 31 (seated), so a
  call repeated for the same order sends the same parameters. (The
  checkout's own pay deadline, 15 minutes, comes first: "Checkout pay
  deadline". An attempt replays only until then; after it, the same key is
  409 `checkout_expired`.) Failures:
  - **No answer** (connection error or timeout, Stripe's 429, or a 409
    because the same key is still running there): the outcome is unknown;
    the attempt is marked failed: **503** `payment_provider_unavailable`.
    General admission keeps the order and its ticket holds: a retry with the
    same key reuses it and repeats the call with the same Stripe key, so if
    the first call did make a session, Stripe returns that one. A seated
    order is released at once, seats freed: the client never got its id, so
    nothing else could release its holds before they lapse (20 minutes); a
    retry with the same key holds the seats again under a new order. (If
    Stripe did make a session for the released order, nobody is shown it,
    and a payment for a failed order is refunded in full.) Reuse needs the
    order still pending, with no session recorded, and younger than 2
    minutes (general admission: its `expires_at`, creation + 33, then still
    reaches Stripe over 30 minutes ahead even through the retry's own
    worst-case call of about 33 seconds; 2 minutes covers the first
    request's 503 and the client's retry, keeps most of the 15-minute pay
    window, and bounds reusing an old price snapshot) or 15
    seconds (seated, which only keeps an order when the request that made
    it died: Stripe refuses an `expires_at` less than 30 minutes ahead,
    it's fixed at creation + 31, and a retry starting within 15 seconds
    reaches Stripe in time even through its own call's 15-second timeout
    and one network retry; 15 seconds was chosen over 32-minute sessions,
    which once changed the timings buyers were told). Otherwise the old
    order is released (seats freed) and a new one made, with a new Stripe
    key.
  - **Anything else** (an API error, which Stripe replays for the same key,
    or an invalid request), or a session without a client secret: the order
    is released (failed, seats freed), **500**; a retry with the same key
    makes a new order.
  A session Stripe made for an order we then released is an orphan whose
  client secret nobody gets (the payment page reads only the session
  recorded on a pending order); it expires on its own (33 minutes, seated
  31). A duplicate session isn't a duplicate charge in itself: a buyer pays
  only in the form our payment page mounts for the order's recorded
  session, and a payment for a failed order is refunded automatically
  ("Payment flow" step 3).
- **Limits** (owner decision D7), general admission paid checkouts only:
  the per-minute limit from the embedded checkout (10 a minute per client,
  `CHECKOUT_RATE_LIMITS.paidCheckout`, bucket `paid_checkouts`; "Payment
  flow", **429** "…in the last minute") and the per-10-minute ones, all
  taken by `begin_checkout_attempt` only when a new order is about to be
  made (never for replays,
  in-progress answers, reused orders or refusals decided earlier: sold out,
  bad input, payouts not set up), in the same subtransaction as a new
  attempt's row, so a refusal writes nothing: per client (its keyed IP hash,
  as for seat holds, `lib/server/client-key.ts`; an IPv6 address by its
  /56) 20 per event and 60 across events, each per 10 minutes: **429**
  `client_rate_limited` ("You've started a lot of checkouts…"). Per event,
  across clients, 600 per 10 minutes (`CHECKOUT_LIMITS.perEventAlert`) is an
  **alert-only circuit breaker** (a manager decision after the security
  review: as a refusal, about 30 addresses could use it up and lock real
  buyers out of an on-sale). Crossing it refuses nobody; it queues an
  `ops_alert` about the event (title and id only), at most one per event per
  window and 10 a day platform-wide, emailed to `OPS_ALERT_EMAIL` straight
  after the response, and logs a warning with the event id. Per client
  fails open, with a log line and no request detail, when there's no IP
  header or `STRIPE_WEBHOOK_SECRET` isn't set; the circuit breaker still
  counts.
  Seated checkouts keep their own limits (`SEAT_HOLD_LIMITS`: per client in
  `begin_checkout_attempt`, per event in `hold_seats`): nothing is counted
  twice.
- **Client** (`lib/checkout-attempt-runner.ts`, shared with the native app;
  the web's set is `lib/api/checkout-attempt.ts`, used by `createCheckoutSession`
  and `createSeatedCheckout`, with `crypto.randomUUID()`; the app's is
  `mobile/src/api/checkout.ts`, with expo-crypto's): one key per event and
  basket, at most 15 minutes old (the pay window); a request in
  flight is shared, so a double click sends one request; a network failure
  or 503 is retried once, and an in-progress 409 after its Retry-After (each
  wait at most 5 seconds) up to 20 times and 35 seconds of waiting in all,
  which covers the server's worst case for the first request (a 15-second
  Stripe call and its one network retry), all with the same key. The key is dropped
  after a success and after any other 4xx; a 5xx or network failure keeps
  it, so the next press resumes the same attempt. `checkoutErrorCode(err)`
  reads the code (`CheckoutErrorCode`, `lib/api/types.ts`).
- **Retention** (D11): attempts are deleted 2 days after creation
  (`purge_operational_data`); first, an order a failed attempt kept pending
  with no session recorded is marked failed.
- **Tests**: `tests/server/checkout-attempts.test.ts` (replay, double click,
  mismatch, another client, in progress, expired, completed and its
  wording, Stripe failures and retries with the Stripe key checked and
  Stripe's messages kept out of the logs, limits and the surge alert, no
  key, seated double click and
  retries, purge; its concurrency cases need `TEST_DATABASE_URL`), and
  `tests/api-orders.test.ts` (the client's key lifecycle).

### Free orders

`supabase/migrations/20261225000000_free_order_keys.sql`,
`lib/server/handlers/free-orders.ts`. Free checkouts used to ignore the key,
so the client's automatic resend after a lost answer booked twice (or was
refused for the tickets or seats its own first try had taken).

- **One transaction, no lease.** A free order needs nothing outside the
  database, so its attempt is written with the order
  (`place_free_order_once`, `request_free_order_once`) and is never seen
  half-made. Two requests at once queue on an advisory lock on the key; the
  second gets the first's answer. A request refused (409) because its own
  twin just took the last tickets or seats gets the twin's answer too.
- **The same key and basket** (the fingerprint above): the first answer
  again, the same status (201 or 202) and body, `Idempotent-Replayed: true`.
  No second order, email or use of any allowance. Another basket, buyer or
  event is a 422 `idempotency_key_reused`, and paid and free share the keys.
  If a ticket's price changed between two tries, the key still answers for
  the order it made.
- **Who gets it.** A member's order goes only to the account that placed it
  (`member_id`), from any connection: its URL holds the order id. Any other
  account, or a request without a valid token, gets 409
  `checkout_other_client` and nothing about the order. A token that couldn't
  be checked, because Supabase Auth is failing, is a 503 `auth_unavailable`
  instead (`Deps.checkAccessToken`, free checkouts only: everywhere else such
  a request still counts as signed out), so the client keeps its key and can
  try again. A guest's 202 names no order, so it isn't bound to a connection
  (and none is recorded). It is recorded and repeated the same way when the
  address had used up its hourly links, so the header doesn't tell the two
  apart. Those rows are
  bounded by a limit per visitor and address ("Free tickets", per visitor).
- **A guest's link is sent once.** The booking is recorded before its email
  goes out, so a request can keep the booking and never send the link (it
  lost the database's answer, or stopped). A repeat then puts a new token on
  the order and sends that (`renew_free_order_link`). Every sender first
  claims the link with its token (`claim_free_order_link`): only the order's
  current token can, and a claimed link is never renewed, so there is never a
  second email. A claim that errors is tried again, a few times over about
  four seconds, since the guest already has their "check your email".
- **Refusals record nothing** (sold out, a limit, the 503 caps): the same key
  can be tried again. If the confirmation email can't be sent, the order and
  its attempt go together, so the same key books again.
- **Later**: an order since refunded is `checkout_completed`; one that's gone,
  or a guest's link past its 24 hours, `checkout_expired`.
- **Without a key** nothing changes: every request books, and no attempt is
  recorded.
- **Deploy order**: either way round. Without the migration the key is
  ignored, as before, with one warning in the log.
- **Not covered**: a member whose session lapses between the two tries gets
  the 409, and booking again then goes the guest way (they already have the
  tickets by email). If the server dies between claiming a guest's link and
  handing it to the mail server, a repeat of that key says "sent" although
  nothing was: the price of never sending two. The client drops the key on
  that answer, so booking again sends one.
- **Tests**: `tests/server/free-order-idempotency.test.ts`,
  `tests/server/auth-token-check.test.ts`.

### Accepted limits (checkout idempotency)

- **The header is optional.** Until it's required, a client that sends no
  key (an old cached page, a script) still makes a new order per request;
  the per-client limits bound it.
- **An unpaid checkout holds its general admission tickets, and a limited
  promo code's use,** for as long as it's open ("General admission holds";
  "Promo codes", accepted limits: buyers can still book at full price).
  Checkouts are closed at their 15-minute pay deadline (the sweeper, every 2
  minutes: "Checkout pay deadline"; Stripe's `checkout.session.expired` at
  33 minutes is the backstop). The event-wide limit on new checkouts only
  alerts. Shared addresses share the per-client 20 (as for seat holds), and
  an IPv6 /56 shared by a few customers of one ISP counts as one client.
- **No IP header, no binding.** Off Vercel (or with
  `STRIPE_WEBHOOK_SECRET` unset), requests have no client key: the
  per-client limits are skipped and attempts aren't bound to a requester
  (null matches null), each logged. On Vercel the header is always set.
- **A kept order can sit pending.** After a 503, if the buyer never retries,
  a general admission order stays `pending` until the sweeper fails it at its
  pay deadline (or the payment page does, if it's read). It has no session,
  so it doesn't block a refund-policy edit ("Refund policy"), and its
  tickets are held only for the short first hold ("General admission
  holds"). A seated one is released at once.
- **A reload loses the key.** Keys live in page memory, so a reload starts a
  new attempt; a seated buyer may then see their own earlier hold as
  "taken" until it's released (Back from the payment page) or lapses.

