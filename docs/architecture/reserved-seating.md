[Architecture index](README.md)

## Reserved seating

Optional seat maps for concert-style events (owner request, 21 Oct 2026;
the owner's planning notes, private; design `docs/design/seating.md`;
`supabase/migrations/20261101000000_reserved_seating.sql` and
`20261101000100_seat_holds.sql`; `lib/server/handlers/seating.ts`, the seated
branch of `lib/server/handlers/orders.ts`, `lib/seating/*`, `lib/api/seating.ts`).
General admission stays the default: its payloads and code paths are
unchanged.

- **The map.** Sections → rows → seats (`lib/seating/template.ts`, the one
  validator, run by the editor and the API): SVG user units (a seat is 24u),
  stage, focus point ("best seats" face it; never shown to buyers), section
  label anchors and row ends (filled in when left out), seat id (client-chosen,
  `[A-Za-z0-9_-]{1,40}`, unique), labels (section 1–40 characters, row 0–10,
  seat 1–10: letters, digits, spaces and `- ' ’ . & / ( ) # +`, NFC, no
  control or invisible characters), rotation, tier (one of the event's ticket
  types), kind (standard, wheelchair, companion), blocked. At most 10,000
  seats and 5 tiers (the database checks both). Bodies up to 1 MB.
- **Tiers.** Seats point at the event's ticket types, so fees, all-inclusive
  prices, orders, analytics, refunds and the waitlist keep working on ticket
  types. A tier with seats is `seated`: its capacity is its unblocked seats
  (a trigger, whatever is written; edits' quantities for it are replaced by
  the stored one), it carries `seated: true` in payloads, and it's sold only
  with seats (`fulfil_order` refuses an order whose seated lines don't match
  its seats). A mixed event's other tiers are general admission, bought as
  quantities beside the seats; they don't count towards the 10 seats.
- **Ready-made layouts.** The editor's "Start from a layout" builds a whole
  map in the browser (`lib/seating/layouts.ts`, pure): rows facing a stage,
  a centre aisle, stalls with angled side sections, curved rows, or a small
  room, scaled to about the number of seats asked for (each within its own
  range and the generator's 50 rows of 80), every seat on one chosen tier,
  with two wheelchair spaces and their companion seats in the front row.
  It's an ordinary template: saved through the same `PUT …/seat-map` and
  validator, so it adds no contract. No tables (the model has no table
  shape). Shown only while the organiser can change the map.
- **Who changes it.** The organiser, while the event is a draft (or
  rejected) that has never been approved: the map freezes at first approval,
  like the ticketing (and never once it has orders: the database functions
  refuse, whoever calls them). After that, admins only, any status, only while the
  event has no orders of any status (a pending order may hold seats), with a
  reason, logged `edited` with `changes.seatMap` (the organiser sees "Sheltüh
  team"). A map change bumps the event's `updatedAt`. Switching to external
  ticketing removes the map; a tier with seats can't be removed (409).
- **Public reads.** `GET …/seat-map?v={version}` is cached for a year at the
  current version (a new map is a new version: versions come from a sequence
  and are never reused); any other `v`, or none, is a `307` to
  `?v={current}` with `Cache-Control: no-store`, answered without reading
  the layout, so the full body is only ever served (and read) at the
  cacheable URL, and a guessed future version can't be cached with today's
  map. Before publishing, the owner and admins get the map at any `v`,
  never cached. `GET …/seat-availability`
  is a bitmap by seat position (`lib/seating/availability.ts`): sold, held and
  blocked are one state (decision 3), cached 5 seconds at the CDN; the seat
  page polls it every 10 seconds while visible. Before publishing, both are
  the owner's and admins' only (404 otherwise). `PublicEvent.seating` is
  `{version}` for a seated event and absent otherwise.
- **Holds.** Made when the buyer presses Checkout, in the same transaction as
  the pending order (`hold_seats`), all or nothing, for 20 minutes
  (`SEAT_HOLD.holdMinutes`): the checkout's 15-minute pay deadline, which is
  what buyers are told (`SEAT_HOLD.stripeMinutes`), plus 5 minutes for a
  payment made at the last moment to be confirmed. Stripe's page expires
  after 31 (its minimum is 30), an outer bound only. They are released at
  the pay deadline (the payment page's read after it, or the sweeper within
  2 minutes: "Checkout pay deadline"), otherwise expire lazily (an expired
  hold is simply free), and are released at
  once on a Stripe error at checkout (or no client secret from Stripe), the
  buyer going Back from the payment page (see "Back from the payment page"
  below; `POST /orders/by-session/{id}/cancel` expires the session first, so
  it can't be paid afterwards), `checkout.session.expired` and
  `async_payment_failed`. Hosted sessions created before embedded checkout
  have a `cancel_url` of `/checkout/cancelled?order={orderId}`, whose page
  calls the same route. Anti-hoarding (decision 5), per event: 120 holds
  per 10 minutes (`take_event_rate_limit`, bucket `seat_holds`), and at most
  the larger of 20 seats or 30% of the unblocked seats held at once; either
  is a 429 with the seats asked for. Every refusal (the cap, taken seats, a
  changed map) is decided before the counter and writes nothing, so only
  real holds count: refused attempts can't use up the allowance and lock
  buyers out.
  An event that has ended takes no hold (409 "This event has ended.", before
  the client's allowance is touched; `orders_not_ended` refuses the order in
  `hold_seats` too), but seats held before the end and paid for after it
  are still sold (see "Payment flow").
- **Per-client hold limit** (a manager decision;
  `20261103000000_seat_hold_client_limits.sql`, `lib/server/client-key.ts`,
  `SEAT_HOLD_LIMITS.perClient`). Before `hold_seats`, every paid seated
  checkout that makes a new order takes one attempt from its client's
  allowance (`take_seat_hold_attempt`, inside `begin_checkout_attempt`: a
  replay or a reused order takes none; see "Checkout idempotency"): 20 per
  event and 60 across all events per 10 minutes (fixed windows). Over either is a 429 `client_rate_limited` with
  the seats asked for ("You've started a lot of checkouts…"), and nothing
  else is written. Unlike the event's counter, every attempt that reaches
  `hold_seats` counts, refused or not: this is the bound on refused attempts
  per client. Attempts turned away before it (a seat visibly taken, a
  changed map, bad input), general admission and free seats don't count.
  Why these numbers: a buyer whose seats keep going retries a handful of
  times, so 20 leaves room for them and for a few buyers sharing one
  address (venue wifi, a phone network's shared address), while one client
  now needs at least six addresses to use up an event's 120; 60 bounds a
  client working through many events. The client is its IP address as
  Vercel reports it: the first hop of `x-forwarded-for` (Vercel overwrites
  that header, so it can't be spoofed there), else `x-real-ip`; an IPv6
  address counts by its /56 (many ISPs delegate a /56 to one customer, so
  anything narrower would let one client rotate through 256 keys), an
  IPv4-mapped one as IPv4. Only a keyed
  SHA-256 is stored (`client_rate_limits`), never the address; the salt is
  derived (HMAC, labelled `sheltuh/client-key/v1`) from
  `STRIPE_WEBHOOK_SECRET`, which paid checkout needs anyway, so there's no
  new environment variable, and rotating that secret only restarts the
  counters. It fails open, with a log line that carries no request detail,
  when there's no usable IP header (never on Vercel) or the secret isn't set.
- **Back from the payment page.** A paid checkout's 201 (seated `{url,
  holdExpiresAt, orderId}`, general admission `{url, orderId}`, both
  `private, no-store`; `url` is `/checkout/pay?order={orderId}`) carries the
  pending order's id. The seat page keeps it for the tab
  (`lib/seating/pending-checkout.ts`, sessionStorage) and calls
  `POST /orders/by-session/{orderId}/cancel` when the buyer comes back
  without paying, by the payment page's Back link or the browser's Back
  button (on mount and on `pageshow`). A buyer who closes the tab instead
  is covered by the pay deadline (the sweeper releases the seats within 2
  minutes of the 15), Stripe's `expires_at` (31 minutes:
  `checkout.session.expired` releases them), and the hold lapsing at 20
  minutes anyway. That adds
  no exposure: the id goes only to the client that made the order, which
  already has it in the payment page's URL and Stripe's `return_url`, and
  the cancel route's model is unchanged: the id (`ord_` + 32 hex, a UUIDv4: 122 random bits) is the credential
  (anything else shaped differently is a 404 without a query), a paid order
  is never changed (`paid`), Stripe already holding the payment is
  `processing`, a guest's free booking is a 404, and the Stripe session is
  expired before anything is released, so nothing can be paid for seats
  that are no longer held. A general admission order cancelled this way is
  simply `failed` (it held nothing).
- **Payment.** `fulfil_order` sells the seats (free, held by the order, or an
  expired hold nobody took) with the inventory and gives each ticket a seat of
  its tier. A seat that went elsewhere (a late async payment after its hold
  lapsed) is the oversold path: refunded, as for a sell-out.
- **Refunds.** A full refund (`charge.refunded`) frees the order's seats: its
  tickets' seat is cleared (the order's `seat_ids` keeps the history), the
  tiers' `quantity_sold` goes down, so the waitlist is told as for any freed
  tickets. A partial refund frees nothing.
- **Free seats.** A member booking with their own verified email gets the
  seats at once (`place_free_seated_order`, through `fulfil_order`). A guest's
  booking holds nothing until the emailed link is confirmed (decision 7); if
  a seat went meanwhile, confirmation is a 409 `seats_taken` naming the seats
  (with the event's slug), and nothing is issued. The usual free-ticket caps
  apply (4 per order).
- **Seats downstream.** `CustomerOrder.tickets[].seat`, the ticket email
  ("Stalls · Row F · Seat 12", plain text "Seat: Stalls, Row F, Seat 12";
  `lib/seating/format.ts`), the free confirmation email (the chosen seats, and
  that they're held only once confirmed) and check-in (`ticket.seat`) carry
  `{section, row, seat, kind}`, and so do the door's Recent scans
  (`CheckInLogEntry.seat`, for this event's seated tickets only).
- **Lock order**, everywhere: the event's seat advisory lock
  (`lock_event_seats`), the order, the event, ticket types in id order, seats
  in id order. Seated paths read the order's event (immutable) without a lock
  to take the advisory lock before the order row. `edit_event_draft` and
  `admin_set_event_ticketing` lock the event row and never take the advisory
  lock (holds share-lock the event row before any seat, so that excludes
  them). General admission orders never take it.
- **Tests**: `tests/seating/*` (template, bitmap, wording),
  `tests/server/seat-maps.test.ts`, `tests/server/seated-checkout.test.ts`,
  and `tests/server/seating-races.test.ts` (overlapping holds, opposite
  orders, a lapsed hold's payment against a new hold, refund against hold,
  free member against paid hold, the cap, a flood of cap refusals using no
  allowance, duplicate webhooks), which runs only
  on a real Postgres (`TEST_DATABASE_URL`).
  `tests/server/seat-hold-client-limits.test.ts` covers the per-client limit
  (client IP parsing, the keyed hash, both buckets, windows, fail-open; its
  concurrency cases need `TEST_DATABASE_URL`), and
  `tests/server/email-subjects.test.ts` every email's subject cleaning.

### Accepted risks (reserved seating)

- **A busy on-sale hits the hold limits.** 120 holds per 10 minutes is per
  event and shared by every buyer: a popular on-sale gets 429s ("a lot of
  people are checking out") until the window passes. That's the anti-hoarding
  decision; raise `SEAT_HOLD_LIMITS` if it bites. Refused attempts no longer
  count, so the window is only used up by real holds (each one also bounded
  by the held-seat cap); a hoarder holding up to the cap can still keep
  others to the seats left, for 15 minutes at a time (each checkout is
  closed at its pay deadline).
- **Refused hold attempts aren't rate-limited per event.** A flood of
  attempts that will be refused (at the cap, or for taken seats) writes
  nothing to the event, but each briefly takes the event's seat lock (the
  API's early checks turn most taken-seat attempts away before it). Each
  client gets 20 such attempts per event per 10 minutes; a client with many
  addresses (a botnet, or IPv6 addresses across many /56s) isn't bounded beyond that. A
  bot check on holds (Turnstile, "Not built yet") is the next step if it's
  abused.
- **Shared addresses share the per-client limit.** People behind one
  address (venue or campus wifi, a phone network's shared IPv4 address) get
  20 hold attempts per event between them per 10 minutes. Small Melbourne
  on-sales shouldn't come near it; raise `SEAT_HOLD_LIMITS.perClient` if
  one does. It fails open without an IP header (logged), which only happens
  off Vercel; if the app is ever hosted behind a proxy that appends to
  `x-forwarded-for`, `clientIp` must change, since the first hop would then
  be the client's to choose.
- **Free seated bookings are capped at 4 seats** by the per-order free-ticket
  cap, though paid orders can take 10.
- **A cached map outlives an unpublish.** The public map URL is cached for a
  year; it's only a layout (no sales, no personal data).
- **Availability can be 5 seconds old**, plus the 10-second poll: a seat can
  look free and be refused at Checkout (409, the page removes it).
- **Late async payments.** A delayed payment method completing after its
  20-minute hold has lapsed gets its seats only if nobody took them;
  otherwise it's refunded automatically. (A session Stripe reports
  complete is never closed by the pay deadline: Stripe already has that
  payment.)

