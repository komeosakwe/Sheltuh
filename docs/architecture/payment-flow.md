[Architecture index](README.md)

## Payment flow

1. `POST /api/events/[eventId]/checkout` (guest, no account):
   - Prices come from the database, never the client.
   - An event that has ended (`ends_at <= now()`, the definition used
     everywhere) takes no new order or seat hold, paid or free: 409 "This
     event has ended." The database enforces it for every caller: the
     `orders_not_ended` trigger refuses any insert into `orders` for an
     ended event (share-locking the event row, as `orders_sheltuh_only`
     does), which covers this insert, `hold_seats`, `place_free_order`,
     `request_free_order` and their seated forms, and the API maps it to the
     same 409 (`supabase/migrations/20261103000100_refuse_ended_event_orders.sql`).
     `fulfil_order` doesn't check it: a payment Stripe confirms after the
     end, for an order made before it, is still fulfilled (the buyer was
     charged).
   - A ticket type that waits for the one above it to sell out can't be in a
     new order: 409 `code: "ticket_locked"` (see "Sequential ticket
     releases"), checked early in `assertAvailable` and enforced by the
     `orders_tiers_open` trigger.
   - An optional `buyerName` (`parseBuyerName`, `lib/server/order-input.ts`:
     cleaned, 1–80 characters, a letter or number, no control or invisible
     characters, no "@" or links, else 400 `fieldErrors.buyerName`) is stored
     on the order with the notice stamp (`orders.buyer_name`,
     `details_notice_at`), whatever the order's kind (paid or free, general
     admission or seated: the insert, `hold_seats`, `place_free_order`,
     `place_free_seated_order`, `request_free_order`,
     `request_free_seated_order`). It is part of the checkout attempt's
     fingerprint, appended only when there is one, so a basket without it
     hashes as before and a replay with another name is 422
     `idempotency_key_reused`. The Stripe session and the logs never carry
     it: it is read by the Orders view, the ticket email (the other tickets'
     rows of an order with several) and the buyer's own ticket page
     (`CustomerOrder.buyerName`, with control of the order, never once support
     has changed its email, and not for the paying browser after the event
     ends; see "Organiser orders"). `/checkout/pay` says above Stripe's form
     that the name and email are shared with the organiser.
   - `buyerEmail`: required for a free order; for a paid one, optional on the
     API for one release (the checkout UI is to ask for it on every
     checkout, owner decision Q4; an older client leaves it to Stripe's form).
     Its format (`fieldErrors.buyerEmail`), then the typo list and DNS (400
     `code: "email_typo"` / `"email_no_mail"`, with any `suggestion`; see
     "Buyer email checks"), after a paid checkout's replay check (a replay
     never depends on DNS) and before anything is written. A paid order's
     address prefills Stripe's form (`customer_email`).
   - An optional `trackingCode` is stored on the order only if it's one of
     the event's tracking codes (anything else is silently ignored). It's
     attribution only: it never changes the price, the status, or what's
     sent to Stripe.
   - A paid order needs card payments to be configured:
     `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` set, and of the same mode as
     `STRIPE_SECRET_KEY` (`pk_test_` with `sk_test_`/`rk_test_`, `pk_live_`
     with `sk_live_`/`rk_live_`; `lib/server/stripe-keys.ts`). Otherwise it's
     a 503 "Card payments aren't available right now." after the usual
     404/409/400 checks and before any order, seat hold or hold attempt is
     written or Stripe is called, so a misconfigured deploy leaves nothing
     behind. The server logs which variable is wrong and the modes, never a
     key's value. Free tickets don't need it. The key is inlined at build
     time (`Deps.stripePublishableKey`, a literal `process.env` reference), so
     the server checks the same value the browser's bundle was built with.
   - Then (general admission; seated has its own per-client hold limit) one
     hit on the client's paid checkout allowance
     (`CHECKOUT_RATE_LIMITS.paidCheckout`: 10 a minute per client, bucket
     `paid_checkouts`, keyed and failing open as the seat-hold limit: see
     "Reserved seating"), taken inside the checkout attempt with its
     per-10-minute limits (20 per event, 60 in all; "Checkout idempotency"),
     only when a new order is about to be made. Over any of them: 429
     `code: "client_rate_limited"`, nothing written in any bucket and
     Stripe not called. The 404/409/400/503 refusals, a settled answer for
     the request's `Idempotency-Key` (a replay, "in progress"), and a retry
     that reuses a kept order never count; free orders have their own
     limits. A buyer starts one, or a few after going Back: 10 leaves
     room for several buyers on one address (venue wifi, a phone network's
     shared address) and bounds the pending orders and Stripe sessions one
     client can make.
   - The order is inserted as `pending` *before* Stripe is called, so a
     payment can never arrive without an order to attach it to.
   - A checkout is one attempt per `Idempotency-Key`: a repeat gets the
     same order and session, never a second one, and Stripe is asked with a
     per-order idempotency key (see "Checkout idempotency" below).
   - An optional `supportCents` (Support Sheltüh, general admission and
     seated) is validated here and stored on the order before Stripe is
     called (see "Support Sheltüh"; paused by default: refused unless
     `NEXT_PUBLIC_SUPPORT_SHELTUH` is `1`).
   - A Checkout Session is created as a destination charge to the
     organiser's Express account, with `application_fee_amount` set to the
     booking fee plus any Support Sheltüh (so the organiser's transfer is
     the same with or without it). (With `DELAYED_PAYOUTS=1`, the order
     is a `transfer` order instead: a charge on the platform with no
     `transfer_data` or `application_fee_amount`, and the organiser's share
     is sent after the event: see "Delayed payouts".) It's an embedded session (`ui_mode: "embedded_page"`) with
     a `return_url` of `{NEXT_PUBLIC_SITE_URL}/checkout/success?session_id={orderId}`
     (no `{CHECKOUT_SESSION_ID}` template: the order id is the only id the
     return page needs), and no `success_url` or `cancel_url` (that mode
     has neither; Back is our own link). Line items, fees, transfer,
     metadata, `customer_email` and `client_reference_id` are what the hosted
     session had. The checkout itself can be paid for 15 minutes from when it
     started (`CHECKOUT_PAY_MINUTES`; see "Checkout pay deadline"); Stripe's
     own session is only an outer bound: general admission sessions expire
     after 33 minutes (`expires_at`, `GA_CHECKOUT_SESSION_MINUTES`; Stripe's
     default is 24 hours and its minimum 30 minutes), which bounds how long
     the client secret is any use and how long a form already on screen could
     still be paid if expiring the session at the deadline failed; seated
     sessions after 31 minutes (see "Reserved seating").
   - Both sessions (general admission and seated) carry the same payment
     options (`SESSION_PAYMENT_OPTIONS`, `lib/server/checkout-attempts.ts`,
     which builds both sessions from the stored order):
     - `adaptive_pricing: { enabled: false }`, pinned whatever the Dashboard
       says. Buyers pay exactly the A$ total from `lib/fees.ts` that every
       page shows (ACL all-inclusive pricing). Left on, Stripe could charge
       a buyer abroad a converted amount plus its conversion fee.
     - No `payment_method_types`, `excluded_payment_method_types`,
       `payment_method_configuration` or `wallet_options`, so the
       platform's Dashboard payment methods apply (cards, Apple Pay, Google
       Pay and Link: step 2).
     - Nothing is saved for later: no `customer`, `customer_creation`,
       `saved_payment_method_options` or `payment_intent_data.setup_future_usage`.
       Anyone holding the order id can load the form, so it must never show
       a member's saved card.
     The API tests assert all three (`expectSessionPaymentOptions`,
     `tests/server/helpers/api.ts`) on both kinds of session.
   - If Stripe errors, or returns no `client_secret` (nobody could mount the
     form, so nobody could pay), the general admission order is marked
     `failed` (a seated one releases its holds) and the checkout is a 500;
     if Stripe didn't answer at all, the checkout is a 503: a general
     admission order is kept for a retry with the same key, a seated one is
     released at once, seats freed (see "Checkout idempotency").
     A missing `NEXT_PUBLIC_SITE_URL` fails the same way, since the
     `return_url` is built in that step.
   - The 201 is `{url, orderId, orderAccess?}` (seated adds `holdExpiresAt`),
     `private, no-store`, with `url` our payment page, `/checkout/pay?order={orderId}`
     (relative). The client secret isn't in it: the payment page reads it.
     `orderAccess` is the order access token (see "Buyer email checks"),
     also in a replay to the same client (only when the request had a client
     key: a replay bound to no client has none), never to another. It's
     optional: left out without `STRIPE_WEBHOOK_SECRET` (nothing to sign
     with) and in an unbound replay; without it the confirmation page shows
     what any device sees: the masked email while the order has an address
     that has never been changed (none once the buyer or support has changed
     it), and support's address.
   - Free orders skip Stripe: see "Free tickets" below.
2. The buyer pays on our payment page, `/checkout/pay?order={orderId}`, in
   Stripe's embedded Checkout form: an iframe served by Stripe, mounted with
   Stripe.js. Card details go from that iframe to Stripe; they never touch
   Sheltüh's servers or our page's own code. The page is under
   `/checkout/*`, so it gets `no-referrer` and `noindex` (below).
   - It reads `GET /api/orders/by-session/{orderId}/payment`
     (`getOrderPayment`), not the checkout's response, so a reload, a new
     tab, or Back then Forward all work, and the client secret is never
     stored in the browser. The order id is the only credential, as for the
     other `/orders/by-session` routes. Every answer is `private, no-store`
     (`OrderPaymentLookup`, `lib/api/types.ts`):
     - an id that isn't shaped like one: 404 without a query;
     - then one hit on the client's allowance (`paymentPerClient`: 30 reads
       a minute per client, bucket `order_payment`, unknown ids included, so
       it also bounds trying ids); over it, 429 before the order is read;
     - unknown, or a guest's free booking (not a card checkout): 404;
     - `done`: the order is `paid`, `refunded` or `oversold_refund_required`
       (Stripe isn't asked);
     - `closed`: the order is `failed` (`reason: "time_up"` once its pay
       deadline has passed, else `"ended"`);
     - `closed`, `reason: "time_up"`: the pay deadline (the order's creation
       plus 15 minutes, by the database's clock) has passed and the order is
       still pending. This read closes it for good, as Back from the payment
       page does: one hit on the order's allowance (below), Stripe's session
       expired, the order failed and its seats released ("Checkout pay
       deadline"). Stripe already having the payment is `processing`
       instead, and nothing changes; if Stripe can't be asked, it's
       `closed` (`unconfirmed`: never "not charged") and the sweeper
       finishes the job;
     - 409 while the order has no Stripe session yet (as the cancel route),
       never once the deadline has passed (then `closed`, `time_up`);
     - otherwise one hit on the order's allowance (`paymentPerOrder`: 20 a
       minute per order however many clients ask, bucket
       `order_payment:order`, keyed on an HMAC of the order id; 429 over it,
       Stripe not asked), then Stripe's session is retrieved. Only these
       answers call Stripe, so only they count per order. `complete` →
       `processing`
       (`delayed: true` while the payment hasn't cleared, for a payment
       method that takes time). `expired`, or past its `expires_at` →
       `closed` (`ended`). `open` → `closed` (`unavailable`) if the event can no longer be booked: not
       published (unpublished by its organiser or an admin, or its organiser
       suspended, which unpublishes every event: what `fulfil_order`
       refuses), or ended (`ends_at <= now()`, as for new orders); else
       `sold_out` if a line's tickets aren't all left or (seated) one of its
       seats is sold, blocked, gone or held by another order (a non-binding
       read, `openOrderState`; `fulfil_order` decides); else `open`, with
       the session's `clientSecret`, `expiresAt` (the pay deadline, or
       Stripe's own expiry if that were ever sooner), `serverTime` (the
       database's clock, moved on by the time the answer took, for a
       countdown on a client whose clock is off), and a summary priced on
       the server: event title and slug, date, venue name and suburb, each
       line's all-inclusive unit and line totals (`calculateOrderSummary`,
       `lib/fees.ts`), whether that line includes a fee the buyer pays
       (`buyerPaysFee`: its ticket type is buyer-pays and paid; per line, so
       an order mixing fee policies says "incl. fee" only where it applies)
       and its seats, and the order's subtotal, buyer fee and total. Never the order, event or organiser ids, the fee split, the
       buyer's email or any other Stripe id.
     - `closed` and `sold_out` carry `eventTitle`, `eventSlug` (when the
       event still has one) and `seated`, for the way back; `closed` also
       carries `reason` (`CheckoutClosedReason`: `time_up`, `unavailable`,
       `ended`, or `unconfirmed` when Stripe couldn't be asked past the
       deadline: never say "not charged" then).
   - The limits are `CHECKOUT_RATE_LIMITS` (`lib/server/handlers/orders.ts`):
     fixed windows on `take_client_rate_limit`, no migration (new bucket
     names). The page reads this on load, on Back-Forward and at expiry, and
     the return page once, so 30 a minute covers several buyers on one
     address; the per-order 20 caps Stripe retrieves for one order from any
     number of addresses. The per-client limit fails open (logged, no
     request detail) without a client IP; both fail open without
     `STRIPE_WEBHOOK_SECRET`. A 429 is `{error}`, `private, no-store`,
     `Retry-After: 60`.
   - Before the pay deadline it writes nothing but those counters; it never
     logs anything about the order or the secret. An
     `open` session without a client secret (a hosted session from before
     embedded checkout) is a 500, logged without the order or session id.
   - `closed` for an unbookable event (`unavailable`), and `sold_out`, only
     change what the page shows. Stripe's session stays open until it
     expires or is cancelled, and a form that was already mounted can still
     be paid; the webhook then settles that payment as any other (step 3:
     refunded if the event is unpublished or the tickets are gone, fulfilled
     if it has only ended). `closed` for `time_up` is binding: the session
     is expired first, and a payment Stripe takes anyway (a form mid-payment
     at that instant) is refunded in full ("Checkout pay deadline").
   - Stripe sends the buyer to the `return_url` when the form completes, and
     also back from a redirect-based payment method, whether or not it was
     paid; the return page tells those apart (step 5).
   - Leaving: the page's Back link goes to the event page (general
     admission: its ticket selector cancels the order this tab stored and so
     releases any ticket holds, "General admission holds"; a tab closed
     without Back leaves them until the pay deadline's sweep) or the
     seat page (seated, which cancels the order and releases the seats: see
     "Reserved seating", "Back from the payment page").
   - Stripe's form is branded in Stripe's Dashboard (white background, black
     button: `docs/supabase-setup.md` §2), not in code. Stripe.js loads on
     this page only.
   - **Wallets and Link** are switched on in the Dashboard, not in code
     (Settings → Payment methods; `docs/supabase-setup.md` §2, step 5). Stripe
     shows Apple Pay, Google Pay and Link in the embedded form only on a
     registered payment method domain where that method is `active` (the
     Stripe SDK's own description of payment method domains). Each domain
     serving `/checkout/pay` is registered with `npm run payment-domains`
     (`scripts/register-payment-domains.ts`, which checks by default and
     exits non-zero unless all three are active) or in the Dashboard. Link
     prefills the buyer's email when the checkout sent one (`customer_email`);
     Link's saved cards are behind Link's own one-time code to the buyer, so
     whoever holds the order id still can't pay with them. **Unverified**
     (sandbox checklist items 11–13): whether one registration covers test
     and live mode (the script reports `livemode`, so run it with each key);
     whether Apple Pay still needs
     `/.well-known/apple-developer-merchantid-domain-association` (if Stripe's
     error message asks for it, serve it from `public/.well-known/`;
     `proxy.ts` matches only `/checkout/pay`); that with destination charges
     and no `on_behalf_of` the platform's payment method settings and
     domains apply, not the connected account's; Link's availability in
     Australia. Afterpay, Klarna, Zip and PayPal stay off (no buy-now-pay-later
     without repricing; the owner's planning notes, private).
3. `POST /api/stripe/webhook`:
   - The signature is verified.
   - `checkout.session.completed` (when the session is paid) or
     `async_payment_succeeded` → `fulfil_order`, but only when the session
     charged exactly the order's stored total in AUD (`amount_total` =
     `total_cents`, Support Sheltüh included, and `currency` = `aud`;
     `moneyMismatch`, `lib/server/handlers/orders.ts`). The session
     is built from the stored order, so this is defence in depth: on a
     mismatch (or a session with no amount or currency) nothing is issued
     or taken. `private.fail_mismatched_order` marks the order `failed`
     (with the payment intent recorded, and a seated order's holds
     released) and opens an `amount_mismatch` payment exception (one open
     per order; details: the reason, `amountChargedCents`, `currency`, the
     order's `totalCents`, `supportCents` and `orderStatus`), always
     `urgent`, with an ops alert. The payment is then refunded in full as a
     failed order's is (`refundPaymentForFailedOrder`: `reverse_transfer`,
     `refund_application_fee`, metadata reason `amount_mismatch`, chosen from
     the exception so every retry sends the same parameters; idempotency key
     `failed-order-refund-<order>`, and `stripe_refund_id` recorded). A
     redelivery finds the order `failed` and goes the failed-order way: no
     second refund. A refund call that errors answers 500 and Stripe's
     redelivery asks again. An admin checks the refund in Stripe and
     resolves the exception. Free orders never reach this (no Checkout
     Session), and the refund path for oversold orders is unchanged. A
     payment for an order that had already failed records the payment
     intent before Stripe is asked for the refund too, so the refund's
     `charge.refunded` finds it.
   - The order's own address wins: `fulfil_order` is given Stripe's
     `customer_details.email` only for an order without one (an older client
     that left the email to Stripe's form), so the address checked on our
     page (and prefilled into Stripe's form) is never replaced by whatever
     was typed there (see "Buyer email checks").
   - If `fulfil_order` finds the tickets sold out, or the event no longer
     published, the payment is refunded straight away (`reverse_transfer`
     and `refund_application_fee`, idempotency-keyed per order). The order
     becomes `refunded` only when Stripe reports the refund succeeded;
     `refund.updated` / `refund.failed` settle pending ones. A refund call
     that errors returns 500, so Stripe redelivers and it's retried.
   - `expired` / `async_payment_failed` → the order is marked `failed`.
   - A payment (`completed` and paid, or `async_payment_succeeded`) for an
     order that's already `failed` (its checkout errored or was cancelled, or
     its session expired, before Stripe reported the payment) is logged
     (`console.warn`, short reference) and refunded in full the same way
     (`reverse_transfer`, `refund_application_fee`, idempotency key
     `failed-order-refund-{orderId}`); the refund id and payment intent are
     recorded on the order, which stays `failed`, so a redelivery asks
     nothing more. A refund call that errors returns 500 (Stripe redelivers);
     a refund that fails later is logged by `refund.updated` / `refund.failed`.
   - `payment_intent.succeeded` / `payment_intent.canceled`: the native
     app's checkout only, acted on only for the payment intent recorded on
     the order its `metadata.orderId` names (see "App checkout"); every web
     Checkout Session's own payment intent is ignored there.
     `payment_intent.payment_failed` isn't subscribed to (ignored if sent): a
     payment intent left payable is cancelled at the pay deadline.
   - `charge.refunded` → `record_payment_refund` (see "Refunds made in
     Stripe").
   - `refund.updated`, `refund.failed`, `charge.refund.updated` →
     `record_refund_status` (see "Refunds made in Stripe"). Our own refund
     call's answer goes through it too, with no Stripe event id or time (the
     webhook's event is the checkout's, not the refund's).
   - A refund call Stripe answers with `charge_already_refunded` (the charge
     was already refunded in full, e.g. in the dashboard) is done, not a 500:
     an oversold order is marked `refunded`, a failed one stays `failed`.
     An automatic refund with no payment intent on record opens a
     `manual_refund_required` exception.
   - Any other event type is acknowledged (200) and ignored.
   - Inventory (`quantity_sold`) is only taken here. Until then a paid
     checkout's general admission tickets are held (`private.ticket_holds`,
     released as the order leaves pending), so nobody else is sold them,
     unless the order holds nothing (it's then fulfilled first-to-pay, or
     refunded): see "General admission holds".
   - Seated orders: see "Reserved seating" (holds, `expires_at`, Back from
     the payment page, and releasing seats on expiry or failure).
4. Once an order is paid (free orders included), the buyer is emailed their
   ticket codes over SMTP (`lib/server/email.ts`) through a durable outbox
   (`private.email_outbox`, `lib/server/email-outbox.ts`):
   - `fulfil_order` queues the job in the same transaction that marks the
     order paid, so it can't be lost; a redelivered webhook never reaches
     that point again, and `(order_id, kind)` is unique.
   - The first attempt runs straight after the response (`Deps.defer`, Next's
     `after()`), for that order only. `GET /api/cron/email-outbox` (bearer
     `CRON_SECRET` compared in constant time) sends everything else that's
     due, and records the run in `private.cron_runs`. Vercel Cron calls it
     every 5 minutes (`vercel.json`, Vercel Pro; docs/schedules.md); on
     Hobby, Supabase Cron with `pg_net` did, with the secret in Supabase
     Vault (`docs/supabase-setup.md` §3; unschedule it on Pro). Calling it
     every 5 minutes, or from both at once, is safe: a run takes at most 100
     jobs, stops claiming after 30 seconds (so the last one claimed can
     still be sent within the route's 120-second `maxDuration`), and with
     nothing due its drain is one indexed "anything due?" probe
     (`anyEmailJobDue`) instead of a lease attempt per phase. There's no in-request retry: a second SMTP attempt inside
     `after()` would share the route's `maxDuration` with the first (each can
     take about 20 seconds of timeouts), a failure after the server accepted
     the message would mean a duplicate email, and the 5-minute runner
     already retries within minutes.
   - Workers lease one job at a time (`claim_email_jobs`, `for update skip
     locked`, 2-minute lease), so concurrent workers never take the same job;
     only the lease holder can record the outcome (`finish_email_job`). A
     worker that dies leaves a lease that expires and is retried.
   - Retries after 1 min, 5 min, 30 min, 2 h and 6 h (±20% jitter); the 6th
     failed attempt is final (`failed`, the dead letter an admin resends). An
     order that's no longer paid, or has no address, fails at once. A delay
     is the earliest the next attempt can run; it runs on the next call of
     the cron route. Retry timeline after a failed first send:

     | Runner | 2nd attempt | 3rd attempt | 6th (last) attempt |
     | --- | --- | --- | --- |
     | every 5 minutes | within about 6 min | within about 17 min | 7 to 11 hours later |
     | daily Vercel Cron only | up to about 24 hours | at the next day's run | 4 to 5 days later |
   - `GET /api/admin/emails/health` (admin) shows whether it's working:
     per kind and in total, due, overdue (more than 15 minutes), the oldest
     overdue age, waiting, sending, expired leases and failed jobs, when the
     cron route last finished a run, and whether `CRON_SECRET` is set. Counts
     only. Overdue jobs don't raise an ops email (those are tied to payment
     exceptions), but with `SENTRY_DSN` set the cron run reports them to
     Sentry: after a run that had something to send, if any job is still
     overdue (15 minutes; 2 hours for reminders and organiser messages,
     `BULK_EMAIL_OVERDUE_AFTER_MINUTES`), one "Email queue overdue" issue
     with the counts (`checkEmailQueueOverdue`, `lib/server/monitoring.ts`).
     The run itself checks in with Sentry Crons (`email-outbox`), so a
     missed or failing run is noticed too (docs/DEPLOYMENT.md, "Error
     tracking (Sentry)").
   - Delivery is at-least-once: a crash between SMTP accepting the message
     and recording it means it's sent again.
   - A mail failure never touches the order. `tickets_emailed_at` is set when
     a send succeeds.
   - Admins see jobs at `/admin/emails` (order reference and masked address
     only), can find one by its order's reference, resend one (20 per admin
     per hour, once per job per 5 minutes) and change its order's email (see
     "Buyer email checks"). A resend refused for the job (unknown, being sent, too soon)
     doesn't count towards the 20.
   - Errors are stored and logged with addresses redacted, and logs name an
     order by its short reference (`#7C1F2E0A`), never its id.
   - The email (`lib/server/ticket-email.ts`) is rebuilt from the order on
     every attempt, images included, so the outbox stores no content. It
     is built on the shared layout (`lib/server/email-kit.ts`, below) with
     its own ticket (`ticketCard`, docs/design/ticket-email.md), to the
     owner's Dec 2026 design: white, Instrument Sans and IBM Plex Mono
     self-hosted under `public/fonts/` with Helvetica / Courier New
     fallbacks, light only. The HTML holds what the design draws and nothing
     else: the wordmark, "Order #… · Confirmed", SEE Ü THERE. (an image, alt
     "See you there."), "Your tickets are confirmed."; a ticket for each
     live ticket ("Admit one · Sheltüh", the event's photo, title and
     venue, a dashed rule, date, time and ticket type, the QR, its code,
     "Show this at the door · ticket n of N"), up to
     `TICKET_EMAIL_MAX_FULL_TICKETS` (8); the first live ticket's wallet
     buttons (`ticketWalletLinks`), captioned "Adds ticket n of N" when
     there are several (the others' passes are on the ticket page); "tell a
     friend to tell a friend.", "Need help?" and the footer. A seat is one
     more field. A ticket already sent on (see "Ticket transfers") is drawn
     as sent ("Sent to {name} · accepted {date}", "This QR code no longer
     works"), with no code and no QR. Tickets past the cap are a ruled row
     each ("Ticket n of N", name and type, View: the ticket page), with no
     code. What the design leaves out is one tap away, with nothing drawn
     for it: the order line, the photo and the title link to
     `/checkout/success` for the order. All of it is in the plain-text part:
     "View your ticket(s)" and "Manage order" (that same link), the date,
     venue, address and directions, the Google, Apple `.ics` and Outlook
     calendar links (`lib/calendar.ts`), the host, last entry, the
     organiser's line on the ticket, "Before you go", the order summary
     (each line's all-inclusive amount from `lib/fees.ts`, left out if the
     lines don't add up to the total), the refund policy with
     `TICKET_EMAIL_ACL_STATEMENT`, the share links (WhatsApp, Messages,
     Email, Share page) and, with two or more live tickets, that each QR is
     one person's (`otherTicketsNote`), "Don't post screenshots of your
     tickets" and, only while sending is open (`ticketSendingOpen`: the
     flag on, the ticket's price allowed by `TICKET_TRANSFER_RULES`, before
     the cut-off), "Not arriving together? Send a friend their ticket" (the
     ticket page's `?send=n`). The buyer's name, also only there, is
     passed in only when support hasn't changed the order's email (the
     ticket page's `withBuyerName` rule; `ticketEmailBuyerName` in
     `lib/server/email-outbox.ts`). For an event that's no longer published
     (unpublished, back in draft or review, rejected) the photo, date,
     venue, links and wallet buttons are replaced by "This event is no
     longer listed. Contact support@…"
     (the ticket page's rule, and the public routes' `status =
     'published'`); the tickets still go out, and a resend follows the
     event's status at the time. The wordmark is a PNG (black on
     transparent, shown at 152×34 and 104×24,
     `public/email/headline/wordmark.png`, embedded as base64 in
     `lib/server/email-display.ts`, both written by
     `scripts/render-email-display.ts`) attached inline (`cid:`) like
     the QR codes, so it shows where Outlook blocks remote images; alt text
     "Sheltüh". The remote images are decorative and on the site's own
     origin, the same for everyone with no order data: the headline and the
     two dots in `public/email/headline/`, and the event's own photo
     (cropped to 232px tall where the client can, cut at that height where
     it can't). Gmail clips HTML over 102 KB: past 90 KB
     (`TICKET_EMAIL_HTML_BUDGET`; the largest order checkout allows is 400
     people) full tickets give way only if even no rows fit, then as many
     rows as the space left takes, and the rest are one line pointing at
     the ticket page ("Tickets n–N are on your ticket page", or "Ticket N
     is…" for one). The plain-text part has a line for every ticket: the
     entry code for each full ticket (the ones with a QR in the HTML), a
     View link for the rest. Each full ticket whose code matches
     `TICKET_CODE_PATTERN` gets its QR code (`SH1:` + code, level H,
     version 2, the plain symbol with nothing cleared: `ticketQrMatrix` in
     `lib/ticket-qr.ts` over the vendored encoder `lib/qr/qrcodegen.ts`; the
     ticket page's `TicketQr` adds the ü, the email doesn't) as a 1-bit PNG
     on its own white ground, a quiet zone in the image that keeps it
     scannable when a client darkens the cells around it
     (`ticketPosterQrPng` in `lib/server/qr-image.ts`: 176px of code, with
     28px of white at the sides, 24px above and 17px below, drawn at 3x;
     `tests/ticket-qr-decode.test.tsx` decodes it with ZXing at every shown
     size, on white and on black) attached inline (`cid:`, a
     multipart/related part, `EmailMessage.inlineImages`, named
     `ticket-<n>-qr.png`, never after the
     code), so it shows even where remote images are blocked. Alt text
     names the ticket and points at the backup code printed beneath it, and
     the plain-text part tells text-only readers to show the entry code
     (the QR is in the full email). A code that doesn't match the pattern
     gets no QR. Emails sent before QR codes (and the plain-text part) rely
     on the door typing in the code, which check-in accepts the same way;
     emails sent before Dec 2026 carry the earlier QR with the ü, which
     still scans. **Owner decision (14 Dec 2026):** every live ticket's QR in
     the email, as Figma "Ticket email v3" shows (this replaces the Nov 2026
     decision to put only the first ticket's QR in it). Accepted risk: the
     buyer's original ticket email keeps every ticket's original QR, so a
     ticket sent on later still has its old QR in that email; the door
     refuses the old code as `transferred`. The encoder was verified by
     decoding over a thousand codes, as matrices, PNGs and rendered email,
     with two independent decoders (jsQR, ZXing) outside the repo; the tests
     check the symbol's structure against the standard and pin a
     decoder-verified matrix. Email clients themselves aren't tested. Every customer and
     organiser email (the ticket email around its own card, the reminder,
     the holder message, free-ticket confirmation, waitlist, follower,
     invites and the welcome / onboarding emails) is built on one layout,
     `lib/server/email-kit.ts`, to the owner's Dec 2026 designs: a white
     600px column, the black wordmark over a hairline, two dots and a mono
     label, a Bootzy headline (always an image with alt text), ruled rows,
     body text in Regular with headings and values in Bold, an orange call
     to action with a white label, and one footer (no company line until the
     owner confirms it). Table layout and inline styles, Instrument Sans and
     IBM Plex Mono self-hosted, `mso-padding-alt` on the buttons, the
     preheader hidden with `mso-hide:all`, so the emails can't drift apart;
     `tests/server/email-brand.test.ts` holds every builder to it. The admin
     review and ops alert emails are the same with an outlined "Admin" tag,
     the organiser's own text under "As submitted by the organiser:", and a
     footer line saying why the reader got it. The sign-in emails
     (`supabase/templates/`) are generated from the same kit and pasted into
     Supabase by hand (`supabase/templates/README.md`). No
     email is left on the classic ivory page of `lib/server/email-layout.ts`
     (only its helpers, `escapeHtml` and the wordmark, are still shared).
     Organiser emails A4 (7 days after approval) and A5 (the morning after
     each event) are built (`lib/server/onboarding-email.ts`) but not sent:
     their triggers need new onboarding / outbox kinds, a migration.
   Free orders require the buyer's email address at checkout; a paid one
   has the address typed on our page (checked, and prefilled into Stripe's
   form) or, from an older client, the one Stripe's form collected. The same outbox carries waitlist emails
   (see "Waitlist"), claimed by the same workers (`claim_outbox_jobs`).
5. `/checkout/success?session_id=<order id>` polls
   `GET /api/orders/by-session/<id>`. The unguessable order id is the
   credential, so the response is only what that page shows: status, short
   reference, event title and slug, a masked email (`m***@example.com`;
   none once the order's email has been changed, except for the paying
   browser, which also gets the full `email` and `emailChange`: see "Buyer
   email checks"),
   subtotal, buyer fee, total; only while the order is `paid`, `eventListed`
   (whether the event is still published) and, only while it is, the
   event's current start and end, venue name and suburb (public event
   details; never the street address), and the ticket codes with type
   names, seat (reserved seating) and each ticket's `checkedInAt` (when it
   was admitted at the door, or null), so each ticket on the page shows the
   event (or, once it's unlisted, "This event is no longer listed" with the
   support address and no link to its page), its QR and backup code, and
   "Ready to scan" or "Checked in 8:42 pm"; and, for a refunded or
   refund-pending order, `refundReason`: `oversold` (no tickets were ever
   issued) or `refunded` (paid, then refunded in full; its tickets are void).
   Never the order, event or organiser ids, fee split, Stripe ids, line
   items or any of the order's timestamps but `createdAt` (when it was
   placed, for a paid order's receipt). Every response is `private, no-store`, an id that isn't shaped
   like one (`ord_` + 32 hex) is a 404 without a query, and a pending order
   reveals only its status. `/checkout/*` pages send `Referrer-Policy:
   no-referrer` and `X-Robots-Tag: noindex, nofollow` (`next.config.ts`).
   This page only reads. While the order is still pending after a couple of
   polls, it can ask `GET …/payment` once to tell a payment Stripe already
   has (`processing`: keep waiting, and the tickets follow by email if it's
   slow to clear) from a redirect-based payment that was cancelled or
   failed (`open`: nothing charged, with a way back to the payment page) or
   a checkout that's over (`closed`, `sold_out`).

### Accepted risks (embedded checkout)

- **The payment iframe sits on our page (PCI).** With Stripe's hosted page,
  nothing of ours ran beside the card form. Now `/checkout/pay` hosts
  Stripe's iframe, so a script injected into that page could, for example,
  overlay or replace the form. The card fields themselves are still
  Stripe's, in Stripe's iframe. The SAQ A eligibility criteria in PCI DSS
  v4.0.1 ask the merchant to confirm its site isn't susceptible to attacks
  from scripts that could affect the e-commerce system; check the current
  SAQ and Stripe's guidance before going live. **Follow-up: a strict
  Content Security Policy (nonces) on `/checkout/pay`.** It's being added
  as `Content-Security-Policy-Report-Only` on `/checkout/pay` first (the
  frontend's change), to be enforced once its reports are clean; any later
  site-wide CSP has to allow Stripe's hosts (Stripe publishes the list; it
  wasn't verified here).
- **The client secret goes to whoever has the order id.** The same model as
  the other `/orders/by-session` routes: the id is `ord_` + 32 hex, a
  UUIDv4, so 122 random bits (6 of its 128 are fixed by the format), sent
  only to the client that made the order (and in Stripe's `return_url`),
  and to a signed-in account whose verified email is the order's buyer
  email (My tickets, `GET /me/tickets`), only once it's paid, refunded or
  oversold: never a pending order's, so never one whose session can still
  be paid,
  never a `Referer` (`no-referrer`), never cached (`no-store`). With the
  secret, someone can mount the form and pay for that order; they can't
  change its amount. They can read what the form shows, until the session
  is expired at the pay deadline (15 minutes; Stripe's own expiry, 33
  minutes for general admission and 31 seated, if that fails): the order's
  line items and total (what our summary shows anyway) and, when the buyer
  typed one at checkout, the prefilled email address (`customer_email`).
  That is personal information, so the id stays a credential: never logged
  in full (short references only), and the expiry is kept short.
- **Order ids in request logs.** The id is in the path of
  `/api/orders/by-session/{orderId}/…` and in the query of
  `/checkout/pay?order=` and `/checkout/success?session_id=`, so Vercel's
  request logs hold it. Before adding a
  log drain or sharing logs, redact `ord_[0-9a-f]{32}` in them (replace
  with the short reference, or `ord_[redacted]`).
- **`GET …/payment` and paid checkout are rate-limited per client and per
  order, not globally.** A client with many addresses (a botnet, rotating
  IPv6 /64s) gets 30 payment reads and 10 paid GA checkouts a minute per
  address; the per-order limit still caps Stripe retrieves at 20 a minute
  per order, and trying ids is futile at 122 bits. A shared address with
  many real buyers (a phone network's CGNAT during a big on-sale) could
  meet a 429; the page then says to wait a minute. Raise
  `CHECKOUT_RATE_LIMITS` if it bites.
- **`closed` for an event that can't be booked isn't binding.** The
  session stays payable until the pay deadline expires it (15 minutes;
  Stripe's own 33 or 31 minutes if that fails) for a form already on screen. Such a
  payment is refunded automatically if the event is unpublished, and
  fulfilled if the event has only ended (`fulfil_order` is unchanged).
- **`no-referrer` on `/checkout/pay`.** Whether Apple Pay, Google Pay and
  Link work with it is unverified (sandbox checklist below). If the wallets
  don't appear on a domain whose methods are all `active`, the fallback is
  `strict-origin` on `/checkout/pay` only: it sends the origin, never the
  path or `?order=`. That changes `next.config.ts` (the `/checkout/*`
  headers), the page's own referrer meta in `app/checkout/pay/page.tsx` and
  the header assertion in `e2e/checkout-pay.spec.ts`; don't make it without
  a sandbox run showing it's needed.
- **Wallets and Link need a registered domain.** Per-deployment
  `*.vercel.app` preview URLs can't be registered ahead of time, so they
  show cards only. Test wallets on a stable preview domain (e.g.
  `preview.sheltuh.com.au`, registered in test mode) and on
  `sheltuh.com.au`.
- **In-app browsers.** Most discovery happens on Instagram, and whether
  Apple Pay or Google Pay appear inside its in-app browser (or the installed
  iOS app's standalone window) is unverified. Link and card entry still work
  there. An "open in your browser" hint would be a product decision.
- **Wallet iframes and the CSP.** Wallets and Link run inside Stripe's
  iframe, which our Report-Only policy doesn't govern; no CSP change is
  expected (unverified: the sandbox run must show no violations). There's
  no `Permissions-Policy` header today; any future one must allow
  `payment`.
- **Stripe.js on the payment page only.** Better for privacy, but Stripe's
  fraud checks (Radar) get fewer signals than with Stripe.js on every page.
- **Redirect-based payment methods** (if enabled in the Dashboard) can
  return outside the installed iOS app's standalone window.
- **Preview deploys.** The `return_url` uses `NEXT_PUBLIC_SITE_URL`, so a
  preview needs its own value or buyers return to production.
- **A session without a client secret** is left to expire in Stripe rather
  than expired straight away; its order is already failed (or its seats
  released), so a payment on it would be refunded as for any failed order.
- **Hosted sessions from before the deploy** still use `success_url` and
  `cancel_url` for up to 24 hours, so `/checkout/cancelled` stays (see "Not
  built yet").

### Owner sandbox checklist (embedded checkout)

Nothing below has been run against Stripe: the automated tests use a fake
Stripe. Run it in **test mode** before going live, with the Stripe CLI and
a local server (`npm run dev`, port 3000).

1. **Setup.** In `.env.local`: `STRIPE_SECRET_KEY` (`sk_test_…`) and
   `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (`pk_test_…`) from the **same**
   Stripe account (Developers → API keys). Run
   `stripe listen --forward-to localhost:3000/api/stripe/webhook`, put the
   `whsec_…` it prints in `STRIPE_WEBHOOK_SECRET`, then restart `next dev`
   (the publishable key is read at build/start). An organiser with payouts
   set up and a published event with a paid ticket type are needed.
2. **Success.** Pay with `4242 4242 4242 4242` (any future date, any CVC).
   Expect: the return page shows the tickets; `stripe listen` shows
   `checkout.session.completed` answered 200; in Stripe the payment has the
   application fee and the transfer to the connected account. This also
   proves Stripe accepts a `return_url` without `{CHECKOUT_SESSION_ID}`.
3. **Decline.** Pay with `4000 0000 0000 0002`. Expect: the form shows the
   decline, nothing redirects, the order stays `pending`
   (`select status from orders where id = '<order id>'`). Then pay with
   `4242…` in the same form: it succeeds as in 2.
4. **3D Secure.** Pay with `4000 0025 0000 3155`. "Complete" on the
   challenge succeeds as in 2; "Fail" shows an error and the order stays
   `pending`.
5. **Duplicate delivery.** Find the `checkout.session.completed` event id
   (`evt_…`) in `stripe listen`'s output or Developers → Events, then
   `stripe events resend evt_…`. Expect a 200, no new tickets, no second
   ticket email, `quantity_sold` unchanged. If the resend doesn't reach
   `stripe listen`, use the Dashboard's Resend on a deployed test endpoint.
6. **Sold out.** Set a ticket type's quantity to 1. Open its checkout in
   two browsers (or a normal and a private window) and pay in both. Expect:
   one gets the ticket; the other's order is refunded in full (refund,
   transfer reversed, application fee refunded) and its return page says
   so. Pressing Checkout once it's sold out gives the 409.
7. **Seated expiry.** Start a seated checkout, then
   `stripe checkout sessions expire cs_…` (the session id is the order's
   `stripe_checkout_session_id`). Expect: `checkout.session.expired` is
   answered 200, the seats are free again on the seat page, and reloading
   `/checkout/pay?order=…` shows the checkout has closed. Also: Back from
   the payment page releases the seats straight away.
8. **Reload.** Reload `/checkout/pay?order=…` on an open checkout. Expect
   the form to mount again: this proves `sessions.retrieve` returns the
   session's `client_secret`, which `GET …/payment` depends on.
9. `stripe trigger checkout.session.completed` (a session the app doesn't
   know) is answered 200 and changes nothing.
10. If a redirect-based method is enabled (Dashboard → Settings → Payment
    methods), cancel it at the provider: the return page offers to go back
    to the payment page, and nothing was charged.
11. **Wallets.** First `npm run payment-domains -- <domain>` with the test
    key: Apple Pay, Google Pay and Link all `active` (exit 0). Then, over
    HTTPS on that domain (not localhost, not a `*.vercel.app` URL): Apple Pay
    in iPhone Safari and in the installed iOS app; Google Pay in Android
    Chrome and desktop Chrome; and note what Instagram's in-app browser shows
    on iOS and Android. For each payment: the tickets are issued, Stripe
    shows the application fee and the transfer, and DevTools shows no
    Report-Only CSP violations on `/checkout/pay`. If the wallets don't
    appear although the domain's methods are active, see the `no-referrer`
    accepted risk above before changing anything.
12. **Link.** Signed out: pay with a test card, choosing to save it with
    Link; then start another checkout with the same email and pay with Link
    (one-time code, then one tap). Signed in: the email arrives prefilled.
    Both: tickets issued, fee and transfer as in 2, no CSP violations. Also
    (unverified, "Buyer email checks"): with an email typed on our page,
    whether Stripe's form lets the buyer edit the prefilled address; if it
    does, type another one and check the tickets still go to ours.
13. **Adaptive Pricing.** The form shows only A$ amounts, the total matches
    our summary to the cent, and Stripe → the payment shows AUD with no
    currency conversion (unverified for a buyer abroad: try a VPN if one is
    to hand).
14. `/checkout/pay` responses carry `Referrer-Policy: no-referrer` and
    `X-Robots-Tag: noindex, nofollow`; no other page requests
    `js.stripe.com`.

