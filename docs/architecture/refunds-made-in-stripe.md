[Architecture index](README.md)

## Refunds made in Stripe

Refunds of paid orders are made in the Stripe dashboard (there's no refund
button in the app). Stripe tells us with `charge.refunded`, whose charge
carries its payment intent, its cumulative `amount_refunded`, and `refunded`
(true once the whole charge is refunded). The webhook passes those to
`private.record_payment_refund` (`supabase/migrations/20261020000000_payment_refunds.sql`):

- **Order states.** `pending` → `paid` (fulfilled) → `refunded` (refunded in
  full). The automatic path for orders that couldn't be fulfilled is
  separate: `oversold_refund_required` → `refunded`, settled by
  `refund.updated` / `refund.failed` by refund id. `charge.refunded` only
  ever changes a `paid` order, or one whose refund was left to a person (a
  `manual_refund_required` exception), refunded in full by hand.
- **Full refund** of a paid order: it becomes `refunded`, the amount is
  recorded, and its inventory is released (each line item's quantity off its
  ticket type's `quantity_sold`), so the tickets can be sold again. Its ticket
  rows are kept but void: `GET /orders/by-session` no longer returns their
  codes (`refundReason: "refunded"`), the ticket email refuses an order that
  isn't paid, and check-in must accept `paid` orders only.
- **Only a full refund voids** (`20261111000300_refund_no_inference.sql`,
  an owner decision with Support Sheltüh paused): Stripe's `refunded`, or a
  cumulative `amount_refunded` of at least `total_cents`. No refund's
  purpose is inferred from its amount: a refund of the tickets only (every
  cent but an order's Support Sheltüh), of the support only, or of anything
  else short of the total is partial. (`20261110000200_support_ticket_refund.sql`
  voided an order with support once `total_cents − support_cents` was
  refunded; an amount can't tell that from a support-only refund, and the
  early path didn't follow it, so it was removed. Orders it voided stay
  voided.) Voiding tickets without a full refund is a manual step: there's
  no admin "void tickets" action yet (the runbook, `docs/supabase-setup.md`).
- **Partial refund**: `amount_refunded_cents` is recorded and the order stays
  `paid` with valid tickets. It's logged (`console.error`, by short order
  reference) and opens a `partial_refund` payment exception (with an ops
  alert) for someone to decide what to do, e.g. refund the rest; a later full
  refund closes it.
- **Before the payment is recorded.** `fulfil_order` stores the payment
  intent, so a `charge.refunded` processed before the order's payment webhook
  (only possible if that webhook failed and is awaiting Stripe's retry) finds
  no order. If the charge's `transfer_data.destination` is one of our
  organisers' accounts (for a charge made for delayed payouts, which has no
  `transfer_data`: the account of the organiser of the order its metadata
  names), it's kept (`early_charge_refunds`, `deferred`) and
  applied when the payment arrives, by the same rule as after fulfilment:
  in full (Stripe's `refunded`, or at least `total_cents`), the order
  becomes `refunded` with no inventory taken and no tickets or email (owner
  decision D1; the buyer's page says `refundReason: "refunded"`); in part
  (anything less, a tickets-only or support-only refund included), the
  tickets are issued, the amount recorded and a `partial_refund` exception
  opened (D2), exactly as a partial refund after fulfilment leaves the
  order. So the outcome doesn't depend on which of Stripe's events arrives
  first.
  Both take the payment intent's advisory lock first, so a refund racing its
  own fulfilment waits for it and then sees the paid order.
- **Payment exceptions** (`private.payment_exceptions`, `GET
  /api/admin/payment-exceptions`): a refund Stripe reports `failed`,
  `canceled` or `requires_action` (from any of the three refund events, for
  our automatic refunds and dashboard ones alike) opens a
  `refund_not_completed` exception for that refund, `urgent` when its order
  was already voided. A later `succeeded` for the same refund closes it; a
  failure after that reopens it (a card refund can go from succeeded to
  failed). Nothing restores tickets or refunds again automatically (D4): an
  admin re-refunds in the Stripe dashboard and resolves the exception with a
  note. One reported before the payment had an order (an early refund) is
  matched to the order at fulfilment.
- **Out of order, and confirmed.** Stripe doesn't promise delivery order.
  Each refund's newest applied event is kept (`refund_status_marks`), and an
  older one delivered later is `stale`: it changes nothing (no exception,
  no alert, no order change). Before reporting a refund as `failed`,
  `canceled` or `requires_action` (an event, or our own refund call's
  answer, which may be Stripe's stored replay of an older state), the app
  asks Stripe for the refund's current status (`refunds.retrieve`) and acts
  on that; if Stripe can't be reached, the reported status stands and the
  mark is what protects. Logged by Stripe's error type and code only.
- **Whose refund.** A refund's `metadata.orderId` (our automatic refunds
  set it) is trusted only when that order's payment intent is the refund's
  own; otherwise the refund is matched by payment intent, as a dashboard
  refund is.
- **Ops alerts**: each exception opened (or reopened) queues an `ops_alert`
  outbox job, at most 20 per 24 hours, emailed to `OPS_ALERT_EMAIL` (the
  order's short reference, amounts, statuses and Stripe's event id: never the
  buyer, the order id or the payment intent). Unset: logged with
  `console.error` and skipped; the exception is still listed. Sent straight
  after the response and by the outbox cron. Known limit: a long outage with
  many paid orders can use up the day's 20. The exceptions past them aren't
  emailed, so after an outage read the list, not only the emails.
- **Known limit: a host whose Stripe account has changed.** A refund that
  arrives before its order's payment is recorded is held only when the payment
  went to an organiser's current account. For an older one it isn't matched:
  the webhook logs and ignores it, and the check for payments that never
  settled leaves the order to a person (`payment_unchecked`).
- **Idempotent.** Stripe redelivers: a delivery for an order already
  `refunded`, or a partial one that doesn't raise the recorded amount, is
  `unchanged`. Two deliveries at once serialise on the order row, so
  inventory is released exactly once.
- **Not ours.** A payment intent no order has (another integration's
  payment, or a malformed event) is acknowledged with 200 and logged by
  Stripe's event id, never a 500, so Stripe doesn't retry it for days.
- **Refund status events for dashboard refunds** (`refund.updated` /
  `refund.failed` / `charge.refund.updated` without `metadata.orderId`; only
  our automatic refunds carry one) never change the order: `charge.refunded`
  records the refund. They raise or resolve payment exceptions (above). They're logged
  by Stripe's event id and, when the refund's payment intent is one of our
  orders', that order's short reference, so a dashboard refund that failed
  is visible: `failed`, `canceled` and `requires_action` with
  `console.error`, any other status with `console.info`
  (`recordRefundStatus`, `lib/server/handlers/orders.ts`).
- **Support Sheltüh in refunds.** A full refund (dashboard or ours) returns
  everything the buyer paid, support included: `charge.refunded` records
  the charge's whole `amount_refunded`, which includes it. Our automatic
  refunds (an oversold order, a payment for a failed order) refund the
  whole payment with `reverse_transfer` and `refund_application_fee`: the
  organiser's transfer (which never held support) is reversed, and the
  application fee (the booking fee plus support) is returned, so Sheltüh
  gives the support back. A full refund in the dashboard should choose
  both options too, as ours do: reversing the transfer without refunding
  the application fee makes the organiser's side pay back Sheltüh's booking
  fee and support. Partial refunds are split by hand, as before: Stripe
  reverses the transfer and the application fee in proportion to the amount
  refunded, so to refund only the tickets (and keep the support), or only
  the support, work out the split in Stripe (the runbook). The order
  records the amount refunded to the buyer; anything short of the whole
  `total_cents` (a tickets-only refund included) leaves it `paid`, its
  tickets valid, with a `partial_refund` exception.
  With destination charges Stripe transfers the whole charge to the
  organiser and collects the application fee back, so the transfer object
  shows `total_cents` while the organiser's net is `total_cents −
  application_fee_cents − support_cents`.
- Logs name an order only by its short reference (`#7C1F2E0A`): never its id,
  the buyer, or the payment intent.

### Accepted limits (refunds)

- **Disputes (chargebacks) are only alerted about** ("Payment checks and
  alerts"): a disputed order stays `paid`. Handle disputes in the Stripe
  dashboard; if one is lost, refund-and-void isn't automatic.
- **Partial refunds don't void anything.** No ticket is cancelled and no
  inventory released for a partial refund, since we can't know which tickets
  (or whether the tickets at all, rather than Support Sheltüh) it was for.
  Refunding the remainder (so the charge is fully refunded) voids the whole
  order. A tickets-only refund that keeps the support leaves the tickets
  valid until an admin voids them, and the app has no action for that yet
  (the runbook). Before or after fulfilment alike.
- **Who's Going opt-ins survive a refund.** An opt-in isn't revisited when
  its order stops being `paid` (as for a changed email; see "Not built yet").
  The member can't opt in again to an event they hold no paid order for.
- **Early refund edge cases.** A refund failure reported before both the
  payment and its `charge.refunded` (out of order) finds nothing to attach to
  and writes nothing; the early refund then still voids the order at
  fulfilment (D3). An early refund row is purged after 35 days, so a payment
  recorded later than that (no Checkout Session lives that long) isn't voided.
  Stripe's refund event semantics (which events report a refund failing, and
  when) are from the SDK types and Stripe's docs, not yet confirmed in test
  mode (card `4000 0000 0000 5126`, `docs/DEPLOYMENT.md`).
  Out-of-order refund events: a `succeeded` delivered before an older
  `requires_action` or `failed` for the same refund leaves a resolved
  tombstone (`refund_status_marks`, with the event's `created` time), so the
  late one is `stale` and raises no exception or alert; and a reported
  failure is confirmed with `stripe.refunds.retrieve` first. Two events of
  the same second go through (fail safe: a person checks), as does a late
  failure when the mark was purged (35 days) and Stripe can't be reached.
  An early partial refund whose order then sells out isn't flagged: the
  automatic refund repays the rest (the early row is marked applied). An
  early refund for an order that had already failed is never applied: the
  failed order's automatic refund repays the rest, or finds the charge
  already refunded, and the row is purged after 35 days.
- **A manual refund of an `oversold_refund_required` order** (its automatic
  refund failed) doesn't change it: `charge.refunded` only acts on `paid`
  orders, and a dashboard refund carries no order id for `refund.updated`.
  After refunding it in Stripe, set it `refunded` in SQL
  (`docs/supabase-setup.md`).
- **A dashboard refund that fails after it voided the order isn't undone**
  (D3, D4). `charge.refunded` can arrive (and void the order, release its
  inventory) before the refund settles; if it then fails or is canceled, the
  order stays `refunded` with void tickets, though the buyer got nothing
  back. Nothing reverses that automatically: an urgent `refund_not_completed`
  exception and an ops alert are the signal; refund again in Stripe and
  resolve it (restoring the order is a reviewed SQL runbook, never automatic).
- **Disputes stay manual** (D12): see the first bullet.
- **The money side is Stripe's.** For a destination charge, a dashboard
  refund only reverses the organiser's transfer and refunds Sheltüh's
  application fee if those options are chosen in Stripe. We record only the
  amount refunded to the buyer.

