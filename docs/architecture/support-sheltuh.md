[Architecture index](README.md)

## Support Sheltüh

An optional amount a buyer adds to a paid checkout, which goes entirely to
Sheltüh, the platform (`lib/support.ts`, migration
`20261110000100_order_support.sql`). It's never called a donation: Sheltüh
is a partnership, not a charity, and nothing says or implies it's tax
deductible. It isn't a fee: `lib/fees.ts` doesn't know about it, and no
booking fee is charged on it.

- **Paused by default** (owner decision, 27 Oct 2026). `isSupportSheltuhEnabled()`
  in `lib/support.ts` is true only when `NEXT_PUBLIC_SUPPORT_SHELTUH` is
  exactly `1` (unset: off). The same helper drives the checkout UI (no
  choice shown) and the API: while off, any `supportCents` other than
  omitted, null or 0 is **400** `fieldErrors.supportCents` ("Support
  Sheltüh isn't available right now", `SUPPORT_PAUSED`), checked before its
  other rules, with nothing written (no order, attempt or Stripe call).
  Next.js inlines `NEXT_PUBLIC_` variables at build time, in the server's
  bundle too, so turning it on or off takes a new deployment. Orders that
  already carry support are fulfilled, shown and refunded as below.
- **Input.** `POST /api/events/{eventId}/checkout` (general admission and
  seated) takes an optional `supportCents` (when it's on): omitted, null or 0 is none;
  otherwise a whole number of cents from A$1 to A$500
  (`SUPPORT_MIN_CENTS`, `SUPPORT_MAX_CENTS`), else **400**
  `fieldErrors.supportCents`. Only an order with a paid ticket may carry it
  (a free order never goes through Stripe): **400**
  `fieldErrors.supportCents` for a wholly free one. The UI's one-tap amounts
  (A$2, A$5, A$10, `SUPPORT_PRESETS_CENTS`) and Other are a client matter:
  nothing is pre-selected. No other money field from the client is read.
- **Idempotency.** The amount is part of the attempt's fingerprint (only
  when above 0, so a basket without it hashes as before): the same key and
  amount replays (200), another amount is **422** `idempotency_key_reused`
  ("Checkout idempotency").
- **Storage.** `orders.support_cents`, written with the pending order in the
  same statement (general admission: the API's insert; seated:
  `private.hold_seats`), before Stripe is called. `total_cents` includes it
  (what the buyer pays); `subtotal_cents`, `buyer_fee_cents` and
  `application_fee_cents` (the booking fee) never do. Database checks:
  0 to 50000, only with a paid ticket, and in the total.
- **Stripe.** The session is built from the stored order only
  (`lib/server/checkout-attempts.ts`): one more line after the tickets and
  their booking fees, "Support Sheltüh", `unit_amount` the amount, quantity
  1; and `application_fee_amount` = booking fee + support, so Sheltüh keeps
  all of it and the organiser's transfer (total − application fee) is
  exactly what it is without support. An order without support gets the
  very same parameters as before, and a retry for the same order the same
  ones.
- **Example.** Two A$30 buyer-pays tickets (booking fee A$2.30 each) and
  A$5 support: subtotal A$60, buyer fee A$4.60, support A$5, total A$69.60;
  application fee A$4.60 + A$5 = A$9.60; the organiser's transfer A$60,
  the same as without support (A$64.60 − A$4.60). Stripe's processing fee
  comes out of the platform's share, as ever.
- **Buyers see it** as its own line: `OrderPaymentSummary.supportCents` (the
  payment page) and `CustomerOrder.supportCents` (the ticket page), each
  only when above 0, with `totalCents` including it; and in the ticket
  email's order summary (HTML and text), above the total, which says
  "incl. booking fees and Support Sheltüh".
- **The checkout UI** (`components/checkout/SupportSheltuh.tsx`, state and
  the Other amount's parsing in `lib/support-choice.ts`): right above
  Checkout in the ticket selector and the seat page (in its phone sheet),
  only while the order has a paid ticket (the choice is dropped when the
  last one goes) and never in an organiser's seat-map preview. A native
  radio group drawn as chips, nothing pre-selected; tapping the chosen chip
  again, Space on it, or Remove clears it. Other takes A$1 to A$500 in whole
  cents, with its error by the field (an invalid amount stops Checkout).
  The legend says "(optional)", and who gets it ("It goes to Sheltüh, not
  the event organiser.") is said with the blurb, before the chips; only
  Remove is under them. Other's hint and error share one slot two lines
  tall (whichever shows is the field's description), so the error that
  appears when the field is left, which pressing Checkout does, moves
  nothing below it: Checkout stays under the press. Below A$1: "The
  smallest amount is A$1."; above A$500: "The most you can add is A$500.".
  Other chosen but left empty is none: Checkout clears it (nothing shown as
  chosen) and sends nothing. Adding an amount is announced with "Choose it
  again or press Remove to take it off." The chips go to one column in a
  narrow container (below 10rem, e.g. large text on a phone) and their
  labels wrap rather than overflow. The amount is its own summary line and
  in the total; the API's 400 `fieldErrors.supportCents` is shown by the
  chips. The payment page shows the line outside the phone fold ("Show n
  tickets"), and the ticket page shows it with a thank-you.
- **Refund terms.** Wherever the buyer sees the event's refund policy on an
  order with support (the payment page, the ticket page, the ticket email
  in HTML and text), one more sentence follows it: "Support Sheltüh is
  refunded only if your whole order is refunded." (`SUPPORT_REFUND_NOTE`).
- **Organisers' figures in Sheltüh exclude it.** Analytics gross, fees and
  net, and tracking links' gross, use `total_cents − support_cents`
  ("Organiser analytics"); per-ticket figures come from the line items,
  which never include it. Their transfer and payouts don't include it
  either.
- **Known limit: the organiser's Stripe dashboard.** With destination
  charges, support travels in `application_fee_amount`, so an organiser's
  Stripe Express dashboard may show it inside the charge's "fee" (the
  platform's application fee is shown as one amount). Sheltüh's own pages
  never show it to them, but Stripe's can. Orders paid by separate charge and
  transfer ("Delayed payouts") don't have this: the organiser receives a
  transfer of their own amount only, and the support never leaves the
  platform. Destination orders (every order made before that is switched on)
  keep the limit.
- **Refunds.** See "Refunds made in Stripe": a full refund returns it; a
  refund of everything but the support voids the tickets and keeps it
  (`20261110000200_support_ticket_refund.sql`); other partial refunds stay
  manual (the runbook in `docs/supabase-setup.md`,
  "Refunding a paid order", has the dashboard recipes). Payment exceptions
  and their ops alerts carry the order's `supportCents`.

