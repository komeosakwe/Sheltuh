[Architecture index](README.md)

## App checkout

The native app (`mobile/`) sells paid tickets with Stripe's PaymentSheet
instead of the web's embedded form (this is the server side; the app's
screens come separately). It is the same paid checkout, with a payment
intent in place of the Checkout Session, and no migration.

- **Off by default (dark launch).** `APP_PAYMENT_SHEET=1` (server-only,
  never `NEXT_PUBLIC_`; `paymentSheetEnabled`,
  `lib/server/payment-sheet-flag.ts`, read on each request) lets a
  checkout ask for `paymentUi: "payment_sheet"`. Unset or anything else:
  such a checkout (general admission or seated, paid or free) is a 503
  `PAYMENT_SHEET_OFF`, "Paying in the app isn't available yet."
  (`fieldErrors.paymentUi` too), thrown by `parsePaymentUi` after its 400
  for an invalid value and before anything is written or Stripe is called:
  no order, hold, checkout attempt, rate-limit hit or Stripe object. A
  checkout without `paymentUi` (the web's, and the app's own web checkout,
  `mobile/src/fan/checkout/options.ts` `opensWeb: true`) is unaffected.
  A 503, like member photo uploads (a feature that exists but is switched
  off), not ticket sending's 404. New checkouts only: an order already
  paying by payment intent (which can exist only if the switch was on when
  it was made) keeps `GET …/payment` (its client secret), Back, the
  sweeper and the webhook, so switching it off never strands a buyer
  part way through 3D Secure or a retried card; the payment intent is
  cancelled at the order's pay deadline as ever, so the exposure after
  switching it off ends within `CHECKOUT_PAY_MINUTES`. **Keep it off until
  both** (1) the webhook endpoints (test and live) subscribe to
  `payment_intent.succeeded` and `payment_intent.canceled` (below), and
  (2) card-testing protection is in place for this path (a signed-in
  requirement, a per-order or per-client decline limit, or Stripe Radar
  rules): whoever holds the order id gets a raw client secret and the
  publishable key and can confirm the payment intent again and again until
  the pay deadline, which an anonymous caller could use to test stolen
  cards.

- **The request.** `POST /api/events/[eventId]/checkout` takes an optional
  `paymentUi: "payment_sheet"` (`CheckoutPaymentUi`, `lib/api/types.ts`;
  `parsePaymentUi`, `lib/server/order-input.ts`), general admission and
  seated alike. Any other value is a 400 `fieldErrors.paymentUi` on any
  checkout; a free order ignores a valid one. With it, `buyerEmail` and
  `buyerName` are required (400 `fieldErrors.buyerEmail` / `buyerName`,
  `requirePaymentSheetDetails`): the app has no Stripe form to collect an
  email in. It's appended (tagged) to the attempt's fingerprint, only when
  set, so a web basket hashes as before and the same `Idempotency-Key`
  sent in the other mode is a 422 `idempotency_key_reused`: one attempt's
  Stripe object is only ever of one kind. Everything else is unchanged:
  the limits, the 503 without a matching publishable key, holds, the
  response (`{url, orderId, orderAccess?, holdExpiresAt?}`; the app uses
  `orderId`).
- **The payment intent** (`paymentIntentParams`,
  `lib/server/checkout-attempts.ts`), made after the order, from the stored
  order, so a retry for the same order sends the same parameters:
  `amount` = the order's `total_cents` (support included), `currency:
  "aud"`, `payment_method_types: ["card"]` (`APP_INTENT_PAYMENT_METHODS`:
  cards, which Apple Pay and Google Pay are to Stripe; never the
  Dashboard's automatic methods, which would admit delayed methods that
  need no redirect, such as BECS Direct Debit or PayTo, once switched on
  there: a payment `processing` for days, then failing, would outlive the
  pay deadline), `metadata: {orderId, eventId}`; a destination
  order gets `application_fee_amount` (booking fee + support) and
  `transfer_data.destination`, a `transfer` order (`DELAYED_PAYOUTS`)
  `transfer_group: orderId` instead, as for a session. No `customer`,
  ephemeral key, `setup_future_usage` or `receipt_email`: anyone holding
  the order id can load the sheet, so no saved card is ever offered, and
  the ticket email is ours. Stripe idempotency key
  `payment-intent-<orderId>`, `STRIPE_SESSION_REQUEST`. The fee change
  guard is kept: before Stripe is called, the order's lines are priced by
  `lib/fees.ts` as a session's would be, and a kept order whose stored
  total no longer matches is ended (409 `checkout_expired`). Stripe errors
  are handled as for a session (503 and the order kept, or released for
  seats; 500 and released; 500 and released without a client secret).
  A payment intent that was made but never handed out, with its id known
  (Stripe gave no client secret, or `finish_checkout_attempt` found the
  order closed meanwhile: 409 `checkout_expired`), is cancelled, best
  effort (`cancelUnusedPaymentIntent`, `UNUSED_INTENT_CANCEL_REQUEST`: 10
  seconds, no retry; a failure is logged by type, code and short
  reference, never thrown). Not on `lost` (another request holds the
  attempt and gets the same payment intent back).
  Tests: `expectIntentPaymentOptions` (`tests/server/helpers/api.ts`).
- **One column.** The payment intent's id is recorded where a session's is,
  `orders.stripe_checkout_session_id`, by `finish_checkout_attempt`. So the
  refund policy lock (`event_has_payable_orders`), same-key reuse and
  replay, the purge and the sweeper's claim cover it with no SQL change.
  Code tells the two apart by prefix (`isPaymentIntentId`: `pi_` against
  `cs_`) only where Stripe is called. The attempt replays until the pay
  deadline (a payment intent has no expiry of its own). Anything reading
  that column as "a Checkout Session id" (a runbook, a support query) must
  allow for `pi_` ids.
- **`GET …/payment`** for a `pi_` order, after the same rate limits and
  deadline handling: the payment intent is retrieved
  (`BUYER_STRIPE_REQUEST`). `requires_payment_method`,
  `requires_confirmation`, `requires_action` → `open` (or `unavailable` /
  `sold_out` as for a session), with the payment intent's `clientSecret`,
  `expiresAt` = the pay deadline, and `paymentSheet: {publishableKey}`
  (`OrderPaymentSheet`), the server's own key (`Deps.stripePublishableKey`,
  matched to the secret key's mode by `checkPublishableKey`), so the app
  never builds one in and test and live can't be mixed; a 503 when the
  server has no matching key. `succeeded` → `processing`; `processing` →
  `processing`, `delayed: true`; `canceled` → `closed` (`ended`). The web
  payment page (`components/checkout/CheckoutPayment.tsx`) shows "This
  checkout was started in the Sheltüh app" for an answer with
  `paymentSheet` and never mounts Stripe's form for it.
- **Closing** (`closeStripeSession`, `lib/server/handlers/orders.ts`, now
  for either kind): a payment intent is cancelled
  (`cancellation_reason: "abandoned"`); when Stripe refuses, it's read
  back: `canceled` counts as expired (released), `succeeded` as complete
  and paid (left to the webhook), `processing` as complete and not yet
  paid (nothing released); anything else (a payment under way, 3D Secure
  open) or no answer throws, so nothing is released. The cancel route
  (Back), the deadline read (`unconfirmed` on a throw) and the sweeper
  (`lib/server/handlers/checkout-expiry.ts`) all use it. The sweeper's
  outcomes and back-off are as for sessions (a missing payment intent
  counts as `missing`), except that a payment intent still `processing` is
  recorded as an `error` (counted `failed`), not `complete`: it's looked at
  again with the same back-off (2 minutes, doubling to an hour) until it
  succeeds (then `complete`, left to the webhook) or fails, when Stripe
  makes it payable again (`requires_payment_method`) and the next run
  cancels it and releases the order. The deadline read and Back ask again
  on their next call too. Cards rarely sit in `processing` at all; this
  covers the few that do.
- **The webhook.** `payment_intent.succeeded` and
  `payment_intent.canceled` (`handlePaymentIntentEvent`) are acted on only
  when the payment intent is the one recorded on the order its
  `metadata.orderId` names; everything else is acknowledged and ignored,
  above all each web Checkout Session's own payment intent (a `transfer`
  order's carries the same metadata), which its `checkout.session.*`
  events settle. `succeeded` takes the session's paths: an
  `oversold_refund_required` order retries its refund; a `failed` order
  (cancelled, closed at its deadline, or a money mismatch) is refunded in
  full (`refundPaymentForFailedOrder`); a pending one is fulfilled only
  when `amount_received` and `currency` are its stored total in AUD
  (`moneyMismatch`, which now takes amounts so both kinds share it), else
  `fail_mismatched_order` and a full refund. The order's own email is
  used (the app always sends one). `canceled` fails a pending order and
  releases a seated order's holds (`failPendingOrder`, shared with
  `checkout.session.expired`). `payment_intent.payment_failed` isn't
  subscribed to (and is ignored if sent): the buyer can try again in the
  same sheet, and a payment intent that is still payable at the pay
  deadline is cancelled by the deadline read, Back or the sweeper (which
  rechecks one it found `processing`, above). `charge.refunded` and the
  refund events need nothing new: fulfilment records the payment intent on
  the order as for a session.
  - **An outer bound.** A payment intent has no expiry of its own, so a
    pending order whose payment succeeded later than a web Checkout
    Session could have been paid (`APP_PAYMENT_LATEST_MINUTES` from the
    order's creation: `GA_CHECKOUT_SESSION_MINUTES`, 33, for general
    admission, `SEAT_HOLD_LIMITS.stripeSessionMinutes`, 31, seated) is
    failed (seats released) and refunded in full
    (`refundPaymentForFailedOrder`, reason `paid_after_order_failed`)
    instead of fulfilled: our cancel at the deadline never landed (Stripe
    unreachable, no sweeper). "When" is the Stripe event's own `created`,
    so a redelivery days later is judged by when the payment happened.
    Between the pay deadline and this bound a payment is fulfilled, as a
    session's would be.
  - **Not the order's payment intent.** One whose `metadata.orderId` names
    an order that records no Stripe object, or another payment intent, is
    logged by short reference (never its id) and, when it succeeded, a
    `manual_refund_required` payment exception is raised (one open per
    order, with the payment intent's id and `details.reason`
    `unrecorded_payment_intent`) with an ops alert; nothing is fulfilled
    or refunded automatically. An order that records a Checkout Session
    (`cs_…`) is the web's: its payment intent is ignored silently.
- **Deploy order:** the server with `APP_PAYMENT_SHEET` unset, then the
  Stripe webhook endpoint's `payment_intent.succeeded` and
  `payment_intent.canceled` events (test and live mode,
  `docs/supabase-setup.md` §2, `docs/DEPLOYMENT.md`), then card-testing
  protection for the path (above), then `APP_PAYMENT_SHEET=1` (tried on a
  Preview deployment in test mode first), and only then an app build that
  sends `paymentUi`. Without the events, app payments are taken but only
  settled half an hour later, with an alert ("Payment checks and alerts"):
  the payment page and the sweeper find the payment intent `succeeded` and
  leave the order pending.
- **Tests:** `tests/server/app-checkout.test.ts` (the switch off: the
  503 for general admission, seated and free with nothing written or
  asked of Stripe, the 400 kept, the web's checkout unaffected, an
  existing app order still payable; the parameters,
  destination, transfer, support and seated orders; the 400s, the
  cross-mode 422, the 503s; Stripe errors, the kept order's retry and the
  fee guard; each payment intent status on `…/payment`; the deadline, Back
  and the sweeper; the webhook's paths, a web payment intent ignored,
  `charge.refunded`; the card-only method list; an unused payment intent
  cancelled; Stripe's `idempotency_error` for a kept order retried with
  different parameters; a `processing` payment intent rechecked by the
  sweeper until it fails (cancelled, released) or succeeds; the outer
  bound; a payment intent that isn't the order's; logs; and, with
  `TEST_DATABASE_URL`, the webhook
  racing the sweeper, the payment page and Back, a double press, two
  deliveries at once, and a seated release race), plus cases in
  `checkout-attempts`, `checkout-expiry`, `payment-refunds` and
  `order-transfers` (an app transfer order through the payouts job's
  charge check).

### Accepted risks (app checkout)

- **No Stripe-side expiry.** A Checkout Session expires at 31 or 33
  minutes whatever we do; a payment intent never does. Its bound is our
  own cancel: the deadline read, Back, and the sweeper every 2 minutes
  (without `CRON_SECRET` or Vercel Pro, only the first two). A payment
  taken on an order we've failed is refunded in full automatically, and so
  is one on a still-pending order past the webhook's outer bound
  (`APP_PAYMENT_LATEST_MINUTES`, above).
- **Cancelling mid-3D Secure** (a payment intent in `requires_action`
  when the deadline passes): Stripe refuses or accepts the cancel; we
  release nothing on a refusal (`unconfirmed`, retried). What Stripe does
  with a challenge still open in the sheet is unverified: the owner's
  sandbox run on an EAS build covers it.
- **The order id is the credential**, as on the web: whoever holds it can
  load the sheet (never a saved card) and pay for the order, nothing more.
- **Orphan payment intents whose id we never learnt.** When Stripe didn't
  answer the create call (timeout, connection error, 409, rate limit), it
  may still have made the payment intent. A general admission order is
  kept and its retry gets that same payment intent back (same idempotency
  key); a seated order is released at once, and an order nobody retries is
  closed by the sweeper with nothing to cancel. Either way the payment
  intent stays in Stripe awaiting a payment method, uncancelled: we have no
  id to cancel, and repeating the create to learn it would make one where
  none exists. Nobody holds its client secret (only `GET …/payment` hands
  one out, for the payment intent recorded on a pending order), so nobody
  can pay it; were it somehow paid, the webhook raises
  `manual_refund_required` (above). Ones whose id we know are cancelled.

