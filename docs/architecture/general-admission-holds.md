[Architecture index](README.md)

## General admission holds

`supabase/migrations/20261230000000_ga_ticket_holds.sql`. A paid checkout
holds its general admission tickets from the moment its order is made, as
seats are held, so in a sell-out rush late payers are refused before they
pay instead of being charged and refunded.

- **Holding.** `create_ga_order` makes the pending order and its holds in
  one transaction (`hold_order_tickets`); a seated order's general admission
  lines are held by `hold_seats` with its seats. Each hold is a row in
  `private.ticket_holds` (order, ticket type, people, `expires_at`). The
  window is the seats' (`SEAT_HOLD.holdMinutes`, 20: the 15-minute pay
  deadline plus time for a last-moment payment to be confirmed;
  `GA_HOLD_LIMITS` in `lib/server/handlers/orders.ts`). The ticket type row
  is locked (`for no key update`, id order, after the event's share lock and
  any seat lock), then: fewer unsold than asked is `sold_out`; enough unsold
  but not beside other orders' live holds is `held_by_others`. Either rolls
  the order back. The API answers 409 with the early check's wording, the
  second with `code: "tickets_held"` ("in other people's baskets ... try
  again in a few minutes"), and gives back what the refused try took from
  the client's checkout limits.
- **Held or unheld.** An order can also be made `unheld`: kept with no hold
  row (all or nothing). The API carries on as for a held one, and it goes to
  whoever pays first, as every order did before holds: fulfilled if the
  tickets are there, otherwise refunded in full. That's an order past its
  client's limits, one made while the event's holds are stopped, or any while
  `TICKET_HOLDS_OFF=1` (every event; "Limits"). A seated order's seats are
  held either way.
- **Short first, then full.** A general admission order's hold lasts
  `GA_HOLD_LIMITS.firstHold` (3 minutes) until the order's Stripe session or
  payment intent is recorded; the `orders_extend_ticket_holds` trigger then
  gives it the full window in the same transaction. So a checkout Stripe
  never answered, which nobody can pay for, doesn't keep tickets. The first
  length covers the slowest checkout that can still succeed (a retry within
  `CHECKOUT_ATTEMPT.gaReuseWithin`, then Stripe's timeouts): change them
  together. If a hold did lapse first, it's made again when the tickets are
  still free, and otherwise the answer doesn't say `ticketsHeld`.
- **Paid, webhook late.** When the sweeper learns that Stripe already has an
  order's payment, it keeps the order's tickets and seats until the order
  settles, at most `PAID_HOLD_FOR` (2 hours) from when it was made
  (`extend_order_hold`), and the order stops counting towards its client's
  limits. The app's card payment still `processing` is kept as long, but
  goes on counting until it's paid, as it can still fail. A Checkout Session
  that's complete but unpaid (a delayed payment method, which
  `docs/supabase-setup.md` keeps off) isn't held longer than any other: once
  it clears it's fulfilled if its tickets are still there, refunded if not.
- **Releasing.** A trigger on `orders` deletes the holds when an order
  leaves `pending` for any reason: paid (the hold becomes the sale), Back
  (the cancel route), the pay deadline (the payment page's read, the
  sweeper), Stripe's `checkout.session.expired` / failure and
  `payment_intent.canceled`, a money mismatch, the oversold path, and the
  purge of abandoned attempts. A hold also lapses at `expires_at` without
  anything running (every reader checks `expires_at > now()`); the next
  hold on the tier deletes lapsed rows under its lock. A checkout kept for a
  same-key retry after Stripe didn't answer keeps its first hold, and the
  early check excludes the request's own order.
- **Selling.** `fulfil_order` locks the tier, then takes a line the order
  holds (live) if it's unsold, as ever: nobody else can take held tickets.
  Any other line has to fit beside other orders' live holds:
  `quantity_sold + people + held by others <= quantity_available`.
  A payment that arrives after its own hold lapsed is still fulfilled if the
  tickets are there, otherwise it takes the oversold path and is refunded
  in full (the backstop, unchanged). Free bookings take their tickets the
  same way (all go through `fulfil_order`), so none can take held tickets,
  whether it races the hold or comes later. A member's is refused (409,
  usually `tickets_held` from the early check). A guest's link answers 409
  `tickets_held` ("in other people's baskets right now") and stays good for
  its 24 hours: `confirm_free_order` leaves the booking as it was, as when a
  promo code has no use left, and fails it as `sold_out` only when the
  tickets really are sold. The API's early check is only the first,
  friendlier refusal (`tests/server/ga-ticket-holds.test.ts`, with
  real-Postgres races).
- **Promo codes** ("Promo codes"). A code's use is its pending order, and
  the discounted price is on the order's lines, so a hold and a use start
  and end together: a checkout refused for its tickets undoes the order and
  keeps no use, and one that runs out of time or is left gives back both. A
  hold that lapses first (an order still pending past its deadline) changes
  neither the price nor the count.
- **Duplicates.** A request that finds its own twin (the same
  Idempotency-Key, a double click) holding the last tickets is answered as
  its twin was, not told they're in someone else's basket.
- **Back on the web.** The checkout's answer (a same-key replay's and a
  retry's too) says `ticketsHeld: true` when its tickets are held. The ticket selector then stores the pending order in
  `sessionStorage` before going to the payment page
  (`lib/seating/pending-checkout.ts`), and releases it through the cancel
  route when the buyer comes back: the payment page's Back link (which also
  stores it, for a payment page opened on its own), the browser's Back
  (`pageshow`), a reload, or the next Checkout, which tries first if an
  earlier try failed. A failed release never stops the new checkout; if that
  one is then refused for want of tickets, it says the buyer's own last
  checkout is still holding them. After a release the event is read again
  past the shared cache (`GET /events/{slug}?fresh=<uuid>`), so the tickets
  can be picked at once, before the page says they were released.
- **Refused for what's on sale.** After a `tickets_held` or `ticket_locked`
  409, the ticket selector and the seat page (its general admission tickets)
  read the event again the same way and keep the message on screen, so the
  page shows what can be booked now. A ticket type that isn't on sale any
  more leaves the order, which its row could no longer take out
  (`stillBookable`, `lib/ticket-limits.ts`).
- **What buyers see.** Public `remaining` subtracts live holds, but is an
  exact number only when the UNSOLD stock is at most the usual threshold
  (`REMAINING_SHOWN_AT_MOST`, 10; a group ticket's `MAX_PEOPLE_PER_TYPE`
  people), as before holds; above it, `remaining` is sent only as 0, when
  every unsold ticket (or all but less than one group) is held, and
  otherwise not at all, so the page doesn't show how large a stock is by
  what's free beside the holds. The `tickets_held` 409 says "Only N ... left
  right now" on the same rule, otherwise "There aren't that many ... left
  right now". These are what's shown, not a secret: whether an order of a
  given size goes through always says something about what's left. `soldOut`,
  `sold_out_at`, `ticketsSold` and the waitlist stay sold-based (a tier whose
  rest are all held isn't sold out: they may come back). The one thing holds
  do decide is whether the next tier opens ("Sequential ticket releases").
  The ticket selector says "The rest are in other
  people's baskets" for such a tier (`lib/ticket-limits.ts`). The payment
  page's `sold_out` counts other orders' holds, not the order's own. It says
  "Going back releases your tickets." (the countdown has the time) when
  `ticketsHeld` is true, and "These tickets aren't held for you: they go to
  whoever pays first" when it's false: an order with a general admission line
  and no live hold for it (made unheld, an admin's release, a lapsed hold, or
  made before holds). A seated one says so of its other tickets.
  Absent (seats only, or no holds on this database yet): nothing is said.
- **Limits.** What one client (its keyed IP hash) can hold at once and over
  time is limited, per ticket type and per event (`GA_HOLD_LIMITS.client`,
  passed to the database as `p_limits`; its lock is per (event, client)).
  Of a group ticket, one whole order (`MAX_PEOPLE_PER_TYPE` people) can always
  be held, so an order for several groups isn't left to race for the last
  places. The allowance over time shrinks with what's left, so the last tickets
  keep coming back on sale whatever one client does.
  Past a limit an order is made unheld, never refused, so a buyer on a
  shared connection can always buy what's unsold. What's been paid for stops
  counting. Without a client IP only the order itself is measured, as the
  other per-client limits fail open. Each unheld order logs one info line
  (the event id and a count).
- **When much of an event is held.** The pay deadline's sweeper
  (`GET /api/cron/checkout-expiry`) reads the holds on each run
  (`private.watch_ticket_holds`; `TICKET_HOLDS_WATCH` in
  `lib/server/handlers/checkout-expiry.ts`) and sends an ops notice
  ("Payment checks and alerts", `raiseOpsNotice`) with the event, the ticket
  type and counts, and a link to the event in Admin. It's sent when much of a
  ticket type is held for a while; if one connection holds it, or it's all of
  the last few, only for longer than one checkout can hold them. A busy
  on-sale looks the same for a while, so look before acting. In Admin,
  the published event's Details, "Ticket holds…"
  (`components/admin/ReleaseTicketHolds.tsx`) shows what's held
  (`GET /api/admin/events/{id}/release-holds`) and changes it (`POST`, body
  `{reason?, release, stopMinutes}`; admin only: 401, 403, 404; bad or
  missing fields 400, so an empty request changes nothing):
  - `release: true` releases every hold of the event, and `stopMinutes` stops
    new ones for that long (up to a day; the page offers an hour first);
  - `release: false` only stops new ones, sparing the buyers paying now;
  - `stopMinutes: 0` lets new checkouts hold again (with `release: false`,
    nothing else changes).

  It answers `{orders, people, stoppedUntil}`. Nothing is cancelled, failed
  or refunded: the orders stay pending, go to whoever pays first, and their
  payment page stops saying they're held. Logged in `event_moderation_log`
  as `holds_released` (the admin, the reason, the counts), kept out of the
  event's `moderationLog` (as `curated` is). Seats aren't affected. The
  server-only env var `TICKET_HOLDS_OFF=1` stops new holds on every event.
- **Per-buyer caps** (free tickets per order and per person) are unchanged
  and checked before the hold.
- **Deploying: either order.** On a database without the migration
  (`lib/server/ticket-holds.ts`) everything answers as it did before holds:
  orders are inserted by the app and hold nothing, whoever pays first gets
  the tickets, the public counts show what's unsold, and the page says
  nothing about holds. Each server remembers that the migration is missing
  for 30 seconds, so holds start within half a minute of its being applied.
  The other way round, the previous app inserts its orders itself and calls
  the 20-argument `hold_seats`, so nothing is held and nothing changes.
  While both versions run, a payment for an unheld order can't take tickets
  a new checkout holds: it's refunded if there's no room beside them. A
  guest's free booking confirmed by the previous app while its tickets are
  held shows "Something went wrong" with "Try again"; the booking isn't
  changed, and trying again works once they're free.

### Accepted risks (general admission holds)

- **Capacity lowered below what's held.** An admin edit that sets
  `quantity_available` below sold plus held is saved, and gives what's left
  to the held checkouts that pay first; the others are refunded at payment.
  The answer says so (`belowHeld`: the ticket types this edit cut, with sold
  and held) and the editor shows it. (An organiser's own release of tickets
  only ever adds.)
- **Shared addresses.** Buyers behind one NAT (a venue's or a campus's wifi),
  or customers of one ISP sharing an IPv6 /56, are one client: past its limits
  their orders are unheld. The limits are smallest when few tickets are left,
  so that's when it's likeliest: such a buyer can still check out, but if
  someone else gets the tickets while they pay, they're refunded in full. The
  payment page says beforehand that the tickets aren't held.
- **Unheld orders can be refunded.** One is fulfilled only if its tickets
  are still there when it pays; otherwise it's refunded in full, as before
  holds.
- **A hold released early.** An admin's release also ends the hold of an
  order whose payment is on its way: it's fulfilled if the tickets are still
  there, refunded otherwise.
- **Leaving without Back.** A buyer who closes the tab, or opens the event
  in another tab, leaves the hold until the pay deadline's sweep (at most
  about 17 minutes): the stored order is this tab's only.

