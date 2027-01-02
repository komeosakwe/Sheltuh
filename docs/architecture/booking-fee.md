[Architecture index](README.md)

## Booking fee

6% of the ticket's face value, rounded to the nearest cent (half a cent
up), plus A$0.50, per paid ticket; free tickets carry none, and a paid
ticket costs at least A$1.00 (`MIN_PAID_TICKET_CENTS`, whose fee, 56 cents,
stays below it). It's defined only in `lib/fees.ts` (`BOOKING_FEE_RATE`,
`BOOKING_FEE_FLAT_CENTS`); the UI's prices and the checkout API's order
totals both come from it, and buyer-facing copy uses `describeBookingFee()`
so it can't drift. The database holds no rate: an order records the amounts
the API computed (`buyer_fee_cents`, `application_fee_cents`, `total_cents`)
and nothing recomputes them later. Owner decision, October 2026: 6% +
A$0.50, up from September 2026's 4% + A$0.50 (`docs/PROJECT_CONTEXT.md`).

Who pays it is set per ticket type (`feePolicy`). A new event starts on
the organiser absorbing it (the editor's "I absorb it", `DEFAULT_FEE_POLICY`
in `components/dashboard/editor/manage/manage-summary.ts`; owner decision,
December 2026, over the Figma frames' "Buyer pays"), so buyers see the
ticket price as is until the organiser chooses "Buyer pays".

**Changing the booking fee** (edit `lib/fees.ts`, then the tests that pin
amounts):

- **Existing orders keep their recorded fee.** Paid, refunded and pending
  orders aren't repriced; refunds, payment exceptions and analytics read
  the stored amounts, so they stay consistent with what Stripe charged.
- **Checkouts already open keep their Stripe amount.** A Checkout Session
  created before the change was priced from its order and isn't changed by
  a deploy. The webhook fulfils only when the session's `amount_total`
  equals the order's stored `total_cents` (`moneyMismatch`,
  `lib/server/handlers/orders.ts`), so an old session paid after the
  change matches its old order and is fulfilled as normal. The app's
  payment intents (see "App checkout") are made for the stored total and
  checked the same way (`amount_received`), under the same guard below.
- **A kept order isn't sent at the new fee.** The session's booking fee
  lines are priced by `lib/fees.ts` when the session is made, while the
  order's total was fixed when the order was. They can only differ for an
  order made before a change and reused by a retry after it (Stripe didn't
  answer; within `CHECKOUT_ATTEMPT.gaReuseWithin` or `seatedReuseWithin`).
  `runPaidCheckout` checks the session's line total against the stored
  `total_cents` before calling Stripe; on a difference it ends the attempt
  (the order failed, any seats released) with 409 `checkout_expired`, and
  the buyer's next press makes a new order at the current fee. Without the
  check, that session would charge more than the order and the webhook
  would refund it in full as an `amount_mismatch`.
- **Organisers who absorb the fee see a larger deduction** from each new
  sale (an A$30 ticket: A$2.30 instead of A$1.70), and buyer-pays prices
  rise by the same amount; the change applies only to sales after the
  deploy.

