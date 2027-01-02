[Architecture index](README.md)

## Payment checks and alerts

Alerts that have no payment exception behind them go through
`lib/server/ops-notice.ts`: a log line, a Sentry issue (when it's on) and an
email to `OPS_ALERT_EMAIL`, holding short order references and Stripe's own
ids, never a buyer's details. A notice can name its own area and button (the
default is payments, and Stripe). One that would repeat is logged each time,
and told to Sentry and emailed once per window (`platform_rate_limits`, bucket `ops_notice:{key}`, kept a day, so no
window is longer); a failed email gives its turn back. Where the alert mustn't
be lost, `emailOpsNoticeOnce` sends it before going on and records it only
once it has gone.

- **Stripe's mode.** Every webhook event is checked against the secret key's
  mode before anything is read or changed (`webhookModeAction`,
  `lib/server/stripe-keys.ts`), by the event's `livemode` and its object's:
  - a live event on a deployment with a test key is a **500** and an alert:
    nothing is settled with the wrong key, and Stripe delivers it again for
    up to 3 days, so it settles once the key is right;
  - a test event where only live payments count (a live key, or Vercel's
    Production) is a **200** that changes nothing, with an alert, unless it's
    a connected account's (Stripe sends those to live Connect endpoints too).
  - On Production a test secret key also turns card checkouts off (503), so
    nobody starts a payment that wouldn't be fulfilled.
    `STRIPE_ALLOW_TEST_MODE=1` allows test payments there for a smoke test.
- **A payment whose webhook never settled its order** (the event was lost, or
  kept failing here). From half an hour after the order, the
  checkout-expiry cron (`settleUnreportedPayments`,
  `lib/server/handlers/payment-recovery.ts`) asks Stripe about orders still
  pending whose checkout the sweeper found complete, at most every 30
  minutes each, for two weeks. Those paid are alerted about, then settled by
  the webhook's own functions (the same amount check, `fulfil_order` and
  refund keys), so the event arriving as well changes nothing twice. A session
  stays `paid` whatever happens to the money later, so its charge is read
  first (`findUnreportedPayment`):
  - refunded: recorded as its `charge.refunded` would have been, so in full
    the order becomes `refunded` and nothing is issued, and in part the
    tickets are issued with a `partial_refund` exception ("Before the payment
    is recorded", below);
  - disputed (`payment_disputed`), for an event that has ended
    (`event_ended`), or not readable, or whose session names another order
    (`payment_unchecked`): a
    `manual_refund_required` exception with that reason, alerted once.
    Nothing is issued, emailed or refunded, and the order stays `pending`
    until a refund in Stripe settles it or a person does. So does one that
    still can't be checked or settled a day after the order
    (`payment_unchecked`), unless it's flagged already. A `payment_unchecked`
    exception closes by itself (`closeUncheckedPayments`) once the order's
    tickets are issued or its refund is made, by its event or by this. It
    never replaces an open one about another payment of the order
    (`unrecorded_payment_intent`), nor closes when it's about one.
  The charge is read again just before the order is settled. The alert leaves
  out orders already flagged, and is waited for at most 5 seconds. A run stops
  starting work at its time limit (15 seconds), but always settles one order
  it found; one it didn't reach is the next run's. `docs/runbooks.md`, "Paid
  orders that were never confirmed", lists what's waiting.
- **Disputes (chargebacks).** `charge.dispute.created` and
  `charge.dispute.closed` are each emailed to the admins once
  (`lib/server/handlers/disputes.ts`; an event resent more than a day later is
  emailed again): the order's reference, the amount,
  Stripe's reason and the date to answer by. A dispute has a deadline, so if
  the email can't be sent the webhook answers 500 and Stripe delivers it
  again. It's also kept as a `payment_dispute` payment exception
  (`record_payment_dispute`), resolved by itself when it's won. Nothing is
  refunded, voided or taken from the organiser automatically. One closed in
  our favour whose payment no order has on record says to look for an open
  exception: its buyer may have paid without getting tickets.
- **Checkouts nobody paid.** The name and email typed into a card checkout
  that was never paid are cleared 30 days after it was made
  (`UNPAID_DETAILS`, `lib/server/handlers/unpaid-details.ts`;
  `clear_unpaid_order_details`), hourly after the checkout sweep. The order,
  its choices and amounts stay. A pending one counts only when its checkout
  was a test-mode one the sweep has given up on (Stripe says it doesn't
  exist). Any order with a sign of a payment, and every other pending one, is
  left alone.
- **Connected accounts' events** come from a second endpoint with its own
  signing secret (`STRIPE_CONNECT_WEBHOOK_SECRET`, optional, tried after the
  first). An event with an `account` never touches an order:
  `account.updated` re-reads that host's account and sets
  `organisers.payouts_enabled` (`syncConnectedAccount`), as opening Payouts
  does; anything else is a 200 that changes nothing. A host whose payouts
  Stripe pauses can't sell paid tickets until they're back (checkout's 409),
  so if they have a paid event on sale the admins are emailed, at most once a
  day per host; if that email fails, the event is a 500 and comes again. An
  event signed with this secret but with no `account` is our own, sent to the
  wrong endpoint: a 500 and an alert until the endpoints or their secrets are
  put right, so none is lost.
- **Telling the buyer.** An order charged but not fulfillable (sold out, or
  the event stopped taking bookings, before the payment) gets one email
  saying so and that they'll get everything they paid back
  (`lib/server/order-refund-email.ts`), queued before the refund is asked
  for. It's the order's `ticket_email` job (one per order), which sends this
  instead of tickets; a paid order refunded later in Stripe's dashboard
  doesn't get it.
- **Our own refunds that don't go through** (an order charged but not
  fulfillable, or paid after it had failed). One that ends `failed`,
  `canceled` or needing action is a `refund_not_completed` exception (below).
  One Stripe refuses when asked (a 4xx) is a `manual_refund_required`
  exception, reason `refund_refused`, alerted once per order however often
  the event is redelivered; once a person refunds it in full in Stripe, its
  `charge.refunded` marks the order `refunded` (`settleRefundByPerson`). One that never reached Stripe is tried again
  hourly by the checkout-expiry cron
  (`lib/server/handlers/payment-recovery.ts`, the same idempotency key) from
  an hour to 16 days after the order, and becomes an exception, reason
  `refund_unconfirmed`, after a day. One Stripe says was already refunded in
  full is recorded on the order and not asked about again. Only one
  `manual_refund_required` exception is open per order: raised again for
  another reason, it takes that reason and is alerted about again. Once an
  admin resolves a `manual_refund_required` exception for a payment, no automatic
  refund of it is asked for again, however often its event comes
  (`settledByPerson`): refund these only in Stripe, where a second refund of
  the same payment is refused.

