[Architecture index](README.md)

## Sequential ticket releases

An organiser can make a general admission ticket type wait for the one above
it: "Opens when the ticket above sells out" (owner request; a launch needs
Early bird, then Second release, then Final release, each only when the last
is gone). Order is `ticket_types.position`; the setting lives on the
dependent tier (`opens_after_previous`, never the first, never a seated one:
`ticket_types_lock_not_first`, `ticket_types_lock_ga_only`)
(`supabase/migrations/20261117000000_ticket_release_lock.sql`,
`lib/server/handlers/ticket-lock.ts`, `private.ticket_type_locks`,
`private.set_ticket_lock`).

- **Waiting.** A tier is waiting while `opens_after_previous` is set, there is
  a tier above it, and something in that tier is free to buy: it has no
  `sold_out_at`, and its unsold tickets less those held by live checkouts
  ("General admission holds"; seats for a seated tier) are more than 0.
  `private.ticket_type_locks(event)` is the only definition; everything below
  calls it. `sold_out_at` is sticky (trigger `ticket_types_sold_out_at`, never
  cleared), so releasing more of the first tier, or a refund giving a ticket
  back, doesn't shut the next tier again. A chain waits link by link: the
  third tier opens when the second sells out, and the second is waiting for
  the first.
- **Held isn't sold.** While everything left above is in people's checkouts,
  the next tier opens, so one abandoned checkout can't stop an event's
  sales. If a hold ends unpaid, the first tier can be bought again and the
  next waits again (`sold_out_at` is set only by real sales). An order
  already made keeps going: a retry of it isn't checked again. On a database
  without the holds migration only sold tickets count, as before.
- **Enforcement.** The `orders_tiers_open` trigger (before insert on
  `orders`, after `orders_sheltuh_only`; it share-locks the event itself too,
  so it never depends on trigger order) refuses
  an order with a waiting tier in its line items (`check_violation`,
  constraint `orders_tiers_open`): paid, free (member or guest) and
  `hold_seats` alike. The checkout reads the locks first (`assertAvailable`)
  and answers 409 `code: "ticket_locked"` naming the tier it waits for; a
  trigger refusal (a toggle racing the checkout) maps to the same code.
  `fulfil_order` is unchanged: an order made before the tier was locked still
  fulfils. A guest's free order confirmed after a tier was locked is
  fulfilled too.
- **Setting it.** Two ways. In the ticket types an editor saves
  (`opensAfterPrevious` on a `TicketTypeInput`; drafts, and an admin's edit):
  absent keeps the stored value, a boolean sets it, `true` on the first ticket
  is a 400 (`fieldErrors["ticketTypes[0].opensAfterPrevious"]`), `true` on a
  seated tier a 400 (`ticketTypes[i].opensAfterPrevious`), and a seat map
  can't put seats on a waiting tier (400 `template…`). `replace_ticket_types`
  forces the first position to false (reordering can't leave the first tier
  waiting). A flag-only admin edit is a change (logged `edited`, not
  `unchanged`). And on a published event, by the organiser alone:
  `PUT /events/{id}/ticket-types/{id}/lock` (`set_ticket_lock`), allowed even
  when the tier has sales (it only affects new orders), with the rules in
  the function's table row. Another organiser's event or an unknown tier is a
  404.
- **Reads.** A ticket type in an event record carries `opensAfterPrevious`
  (only when true) and, while it is waiting, a read-only
  `opensAfter {ticketTypeId, name}` (public, organiser and admin shapes; built
  in `EVENT_COLUMNS`). The public shape's `soldOut` is unchanged, and a
  waiting tier is never sold out. The UI's "From" price and free-ticket
  counts skip waiting tiers (`pricedTicketTypes`).
- **Not built.** No waitlist email when a tier opens. No locks on seated tiers
  or on external events. No order other than `position`: reordering keeps the
  setting on the tier, which then waits for whichever tier is now above it.
- **Accepted risks.** `sold_out_at` is never cleared, so a tier that sold out
  once keeps the next one open (by design: refunds don't re-lock). A free
  tier above a paid one can be emptied by the free-ticket abuse "Free tickets"
  accepts (catch-all inboxes), which opens the paid tier below for good; the
  organiser can still turn the lock off or release more of the free tier, but
  can't re-arm it. Pending guest free orders and open paid sessions made
  before a lock was turned on still complete (the toggle is for new orders).

