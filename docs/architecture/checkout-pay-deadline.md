[Architecture index](README.md)

## Checkout pay deadline

Owner request ("Checkout screen needs to timeout"), 15 minutes, for general
admission and seated card checkouts alike
(`supabase/migrations/20261123000000_checkout_pay_deadline.sql`,
`lib/server/handlers/checkout-expiry.ts`, `getOrderPayment` and
`closePendingCheckout` in `lib/server/handlers/orders.ts`,
`CHECKOUT_PAY_MINUTES` in `lib/checkout-window.ts`, re-exported with
`SEAT_HOLD` by `lib/api/types.ts`). The native app's checkouts keep the
same deadline: their payment intent is cancelled where a session is
expired (see "App checkout").

- **The deadline** is the order's `created_at` plus `CHECKOUT_PAY_MINUTES`
  (15), judged by the database's clock. No column: it's derived. The order
  is made when the buyer presses Checkout, so the 15 minutes include
  loading the payment page. A same-key retry that reuses a kept general
  admission order (at most 2 minutes old) keeps its deadline.
- **Stripe's session is an outer bound.** Stripe refuses an `expires_at`
  less than 30 minutes ahead, so sessions keep 33 minutes (general
  admission, `GA_CHECKOUT_SESSION_MINUTES`, which leaves room for a
  same-key retry's call) and 31 (seated). The deadline is enforced by
  expiring the session ourselves.
- **The client contract** (`OrderPaymentLookup`, `lib/api/types.ts`):
  `open` carries `expiresAt`, the deadline (or Stripe's expiry if that were
  ever sooner; the same instant on every read of one order), and
  `serverTime`, the database's clock when it answered, so a countdown can
  allow for a client clock that's off. The payment page shows a countdown
  to that deadline (docs/design/checkout-pay.md §5.2), replaces Stripe's
  form with "Time's up" at zero, and re-reads 1 second after the deadline
  (at least 5 seconds after the last read). `closed` carries `reason`: `time_up` (the
  window is over: closed for good, nothing charged, seats released),
  `unavailable` (the event can't be booked right now), `ended` (cancelled
  or failed before the window was over) or `unconfirmed` (the window is
  over but Stripe couldn't be asked whether the buyer paid at the last
  moment: the pages say "We couldn't confirm your payment. Check your email
  for tickets before trying again.", never "you haven't been charged"; the
  payment page asks again every 10 seconds, 3 times, and the return page
  keeps polling the order, so a payment Stripe took still shows). A failed order read after its
  window says `time_up` whatever ended it. `SEAT_HOLD.stripeMinutes` (what
  the seat page tells buyers: "holds your seats for 15 minutes") is the
  same 15, and `SEAT_HOLD.holdMinutes` is 20. The client's checkout key
  (`lib/api/checkout-attempt.ts`) is dropped after 15 minutes, and the
  server's attempt replays only until the deadline (`finish_checkout_attempt`
  records it as the attempt's `session_expires_at`), so a press after it is
  a new checkout, never the closed one.
- **Closing on read.** `GET …/payment` past the deadline, for a pending
  order: one hit on the order's allowance (Stripe is asked), then
  `closePendingCheckout`, the path Back from the payment page uses
  (`cancelPendingOrder`): Stripe's session expired first (a refusal is read
  back: already `expired` is fine, `complete` means Stripe has the payment:
  `processing`, nothing released), then `private.release_seat_holds` (the
  order `failed`, a seated order's holds cleared; nothing changes unless
  it's still pending). Answer `closed`, `time_up`. If Stripe can't be asked
  (unreachable, the session still open with a payment under way, or not
  found), the answer is `closed`, `unconfirmed`: nothing is released, a
  warning is logged without the order or session, and the sweeper tries
  again. Every Stripe call of the buyer's requests (this route and the
  cancel route, deadline or not) is bounded: 10 seconds and one network
  retry (`BUYER_STRIPE_REQUEST`), inside the routes' 60-second
  `maxDuration`. A kept order with no session past its deadline is
  released without asking Stripe (it used to be a 409 until the 2-day purge).
- **The sweeper**, `GET /api/cron/checkout-expiry` (bearer `CRON_SECRET`,
  `lib/server/cron-auth.ts`; Vercel Cron every 2 minutes, `vercel.json`,
  which needs Vercel Pro), for checkouts nobody reads again (a tab closed
  or left in the background). Workers (4) lease one overdue order at a
  time (`private.claim_overdue_checkouts`: pending, no guest confirmation
  token, a total above 0, created at least 15 minutes ago, oldest first;
  order rows locked `for no key update … skip locked`, a 90-second lease in
  `private.checkout_expiry_checks`), expire its Stripe session (10-second
  timeout, no automatic retry) and record the outcome
  (`private.finish_checkout_expiry`, one transaction): `expired` (now,
  already, or no session) releases the order through
  `private.release_checkout_order` and deletes the row, whoever holds the
  lease (Stripe has closed the session, so releasing is right and
  idempotent); `complete` is never looked at again (the webhook settles
  it); an error is retried after 2, 4, 8, 16, 32 minutes, then hourly, and
  nothing is released meanwhile. A session Stripe says doesn't exist (404
  `resource_missing`: say, the wrong Stripe account or mode) is never
  released for it: it's retried the same way and given up after 24 tries
  (`CHECKOUT_EXPIRY_MAX_MISSING`, about 20 hours), with a `gave_up=N`
  warning (`20261124000000_checkout_expiry_missing.sql`). Each run also
  warns `stale_complete=N` (counts only) while any session it found
  complete still has a pending order an hour after the checkout started: a
  webhook may have been lost (such orders are settled from half an hour on:
  "Payment checks and alerts"). At most 50 orders per run and none started
  after 25 seconds, so a sweep ends within 45 (the route's `maxDuration` is
  120, for those payment checks). Two runs at once never take the same order. A claim that
  picked an order another claim leased and committed after the claim's
  snapshot (READ COMMITTED: the order no longer locked, the other's lease
  not yet visible) claims nothing for it at the insert's `on conflict`; it
  then picks again in a fresh statement, up to 5 times, so an empty claim
  means nothing is claimable right now (or, after 5 lost races in a row,
  that others hold what it tried) and a worker can stop the run on it; the
  next run takes whatever is left
  (`20261202000000_checkout_expiry_claim_retry.sql`). It logs counts
  only, and answers its counts (`claimed`, `released`, `complete`,
  `settled`, `failed`, `leaseLost`), `private, no-store`, plus `gaveUp` and `staleComplete`. The claim also
  deletes up to 100 bookkeeping rows whose order has left `pending`.
  Indexed: `orders_pending_card_created_idx` (`created_at` where pending and
  no confirmation token), a small partial index the claim walks from the
  oldest overdue order.
- **Never touched:** paid, refunded or being-refunded orders (only `pending`
  is claimed or released), a session Stripe reports complete (`processing`,
  including a delayed payment method that hasn't cleared), and guests' free
  bookings (no payment page; the free-order confirm flow is unchanged and
  out of scope). Free orders made at once (a member's own verified email)
  are never pending.
- **A payment that completes anyway.** A form mid-payment as the session is
  expired, or a payment Stripe takes for any order we've failed, reaches
  the webhook's existing "paid for an order that already failed" path
  ("Payment flow" step 3): refunded in full (`failed-order-refund-<order>`,
  `reverse_transfer`, `refund_application_fee`), no tickets, no inventory,
  no seat (the released seats may already be someone else's). Stripe
  answering a payment for a seated order as complete after its deadline but
  before it was closed is fulfilled as usual (its seats are still held, or
  free, or it's the oversold refund).
- **Lock order:** the claim locks order rows (never waiting for one) before
  bookkeeping rows; the finish takes `release_checkout_order`'s locks (the
  seat lock and the order, or the order) before its bookkeeping row. No cycle
  with `fulfil_order`, `release_seat_holds` or the checkout attempts.
- **Tests:** `tests/server/checkout-expiry.test.ts` (the timings, the
  deadline in the payment state and at its boundary, closing on read for
  general admission and seats, Stripe complete, delayed, unreachable or
  already expired, the kept order with no session, the per-order limit,
  same-key replay ending at the deadline, Back still releasing; the
  sweeper's auth, what it picks and leaves alone, idempotency, back-off,
  leases, its bound and its logs; a late `checkout.session.completed`
  refunded with no tickets or double-sold seat; and, with
  `TEST_DATABASE_URL`, three sweeps at once, sweeps racing the payment
  page and paying webhooks, and a claim racing another claim's commit).

### Accepted limits (checkout pay deadline)

- **The last seconds.** A buyer who submits payment just as the deadline
  passes may have it refused by Stripe (the session expired) or, if the
  payment was already under way, taken and then refunded automatically.
  The countdown (frontend) is what makes this rare. What Stripe does when a
  session with a 3DS challenge open is expired is unverified: the
  test-mode check in `docs/DEPLOYMENT.md` covers it before go-live.
- **The countdown's own "Time's up".** At zero the payment page says the
  buyer wasn't charged before the server has answered (it asks again 1
  second later and changes to the order, or to "couldn't confirm", on that
  answer). If that re-read itself fails (the buyer's connection), the panel
  stays as it is.
- **Up to about 2 minutes late.** Without a read of the payment page, an
  overdue checkout's seats are released by the next sweep (every 2
  minutes, 50 orders a run); a backlog beyond that waits for later runs,
  and the holds lapse at 20 minutes regardless.
- **Needs Vercel Pro and `CRON_SECRET`.** Hobby refuses a deploy with a
  2-minute cron. Without `CRON_SECRET` the sweeper refuses every call; then
  only the payment page's reads, Stripe's own expiry (31/33 minutes) and the
  hold's 20 minutes close abandoned checkouts.

