[Architecture index](README.md)

## Free tickets

Free tickets are rate-limited by account, by email address and platform-wide,
with a generous limit per visitor beside them, and without a CAPTCHA
(`lib/server/handlers/free-orders.ts`,
`supabase/migrations/20261014000100_free_order_protection.sql`,
`supabase/migrations/20261017000000_free_order_caps.sql`):

- **A signed-in member booking with their own verified email** (the request
  carries their token, and the buyer email matches the account's, ignoring
  case) gets the tickets straight away: `201 {url}` (`place_free_order`). At
  most 10 free orders per account per 24 hours (429). Refused or sold-out
  attempts don't use the allowance.
- **Anyone else** gets `202 {status: "confirmation_sent", expiresInHours: 24}`.
  The order is recorded as `pending` with only a SHA-256 hash of a 256-bit
  token, holding no inventory: requesting links takes nothing, and only a
  confirmed link issues tickets. That bounds, but doesn't prevent, a
  determined guest draining an event's free tickets with inboxes they
  control: see "Accepted risks (free tickets)".
  The token is emailed as `/checkout/confirm#token=…` (the fragment is never
  sent to a server). That page has a Confirm button that POSTs
  `/api/orders/confirm {token}`, so a mail scanner opening the link can't
  confirm it. Confirmation issues the tickets (`confirm_free_order`) and
  returns the success page's URL; confirming again within the 24 hours
  returns the same URL with `alreadyConfirmed: true` (the browser uses it so usage analytics counts a new order once). Expired after 24 hours (410), confirmed or not.
  Confirmation re-checks that every ticket type is still free (price 0) and
  still exists; if not, nothing is issued, the order is marked failed and
  the answer is 409. A link confirmed after the event ended issues nothing
  either (409 "This event has ended.", the order marked failed); one
  confirmed before the end still answers with the same URL afterwards.
- **Caps**: 4 free tickets per order (400, `fieldErrors.lineItems`), in any
  order: a paid order with free lines is held to it too. A paid order is
  identified by its Stripe payment, so it gets no emailed confirmation and
  its free tickets don't count towards (or against) the per-person
  allowance, which counts wholly free orders only. 4 per person per event
  across all their free orders (409), counted on a normalised address
  (`private.email_key`: lower case, no `+tag`, no dots for Gmail,
  googlemail.com folded into gmail.com; if that leaves nothing before the
  `@`, as for `+promo@…`, the whole local part is kept) under an advisory
  lock on (event, person); 3 unconfirmed links per address per hour; 60
  confirmation emails per hour and 400 per 24 hours platform-wide (503
  either way, suggesting signing in, and an ops notice at most once a window;
  `FREE_LIMITS` in `free-orders.ts`). The platform caps are
  checked (read-only) before anything about the address, so their 503 is
  the same whichever address asks, and they're only taken for a link that's
  about to be sent.
- **Per visitor**: a guest's bookings also count against their connection
  (its keyed IP address, `lib/server/client-limits.ts`): 300 a day
  (`FREE_LIMITS.perClient`) of the platform's 400, so one visitor can't use up
  the whole day. A queue at a door is one connection (the venue's Wi-Fi, or a
  phone network's shared address), so there's no hourly limit per visitor:
  the platform's own 60 an hour comes first, and 300 is five such hours in a
  row. Only bookings sent a link count, so mistakes, refusals and one address
  asked for repeatedly cost the people behind them nothing. They're counted
  after the response, so a count that fails (logged) never costs a guest
  their email, and bookings made at once can pass the 300 before they're
  counted: by at most what's left of the platform's hour. The platform's caps
  are the hard bound, taken atomically with each booking. Over it: 429 `client_rate_limited`, the same whatever the address, nothing
  recorded.
  A booking with an `Idempotency-Key` is recorded under it even when the
  address had used up its links ("Checkout idempotency", "Free orders"), and
  those take nothing from any cap, so one visitor also gets 10 keyed bookings
  an hour per email address (`FREE_LIMITS.perClientAddress`), links sent and
  used up counted alike and in the same transaction
  (`request_free_order_once`). Past that: 429 `client_rate_limited`, nothing
  written. It depends only on what that connection asked for, so it doesn't
  say whether the address had used up its links, and nobody else on the
  connection is held up.
  Members booking with their own email aren't counted. The daily limit fails open without
  a client IP or the secret, like the other per-client limits.
- **No enumeration, but for the same connection**: a guest isn't told
  whether an address has booked before or has used up its links. Over the
  hourly link limit, the response is the same 202 and no email is sent (the
  owner already has 3 links). The exception is the limit of 10 an hour per
  connection and address: someone on the same connection who already knows an
  address can, by booking with it until they're refused, count the bookings
  made with it from that connection in the last hour. Accepted: it takes
  sharing the connection, says nothing about which events, and the
  alternatives would hold up a venue's Wi-Fi or leave the records unbounded. The per-person cap is only
  reported at confirmation, to whoever holds the emailed link.
- The confirmation email is sent straight after the response (`Deps.defer`),
  so the 202 never waits on SMTP. If it can't be sent, the pending order is
  deleted (it holds nothing) and the failure is logged by short reference;
  the guest, already told to check their inbox, books again. The only 503s
  are the platform caps, which don't depend on the address.
- A ticket code that clashes with an existing one (40 random bits) is retried
  once with fresh codes, on every fulfilment path.
- **Refusal counts** (`private.free_order_refusals`): per Melbourne day and
  reason only (`order_too_large`, `member_daily_limit`, `person_event_limit`,
  `address_hourly_limit`, `platform_hourly_limit`, `platform_daily_limit`).
  No address, account, event or IP. Each count stops at 10,000 a day (read
  first, then no write), and the platform counters refuse with a read once
  over, so a flood isn't a write per request.
- **Addresses** (`lib/server/email-address.ts`, `isPlainEmailAddress`): buyer
  and organiser contact emails must be one plain address: an unquoted local
  part of `[A-Za-z0-9._%+-]` (at most 64), DNS-label domain, at most 254 in
  all. Display names, comments, quoted local parts, groups and lists
  (`, ; < > ( ) " : [ ] \` and spaces) are a 400. Mail is sent with the
  recipient as a nodemailer address object (`mailOptions` in
  `lib/server/email.ts`), so even a malformed stored value is one recipient,
  never a list.
- **Retention** (`purge_operational_data`, daily): unconfirmed or refused
  guest orders a week after their link expired; refusal counts after 13
  months.
- **The buyer's name.** A free booking carries the optional `buyerName` like
  any checkout (see "Payment flow", "Organiser orders"): a member's order
  stores it at once, a guest's on the pending order when the link is
  requested (so it is there once the link is confirmed; `confirm_free_order`
  is unchanged). The confirmation email doesn't repeat it, and an
  unconfirmed order is never listed to the organiser.
- Live mode without SMTP configured can't send a confirmation link: every
  guest free booking gets its 202, the send fails after the response
  (logged) and the order is dropped, so nothing can be confirmed (members
  booking with their own verified email are unaffected).

### Accepted risks (free tickets)

- **Guests share the mail quota with ticket emails.** Confirmation emails go
  out over the same Google Workspace SMTP account as ticket emails (about
  2,000 messages a day). Mitigated: at most 60 an hour and 400 per 24-hour
  window platform-wide (503 beyond that, nothing recorded). The windows are
  fixed, not rolling, so across a window boundary up to 800 can go out in
  24 hours, and each confirmed link adds one ticket email. Even then about
  400 a day are left for paid orders' ticket emails, and normally far more.
  Accepted: a flood can make guest free bookings unavailable (503) for the
  rest of the window, without an IP address or CAPTCHA to tell people
  apart. Members booking with their own verified email aren't affected.
  Supabase Auth's emails (sign-up confirmation, password reset) use the same
  mailbox if it's set as Supabase's custom SMTP, and aren't counted here.
  Move to a transactional email provider before volume approaches the quota.
- **Disposable or catch-all inboxes can still claim free tickets.** Someone
  who controls many addresses (a catch-all domain, a disposable-inbox
  service) can request and confirm links for each. Bounded: 4 tickets per
  address per event, 4 per link, and at most 60 links an hour and 400 per 24
  hours platform-wide, so at most 240 free tickets an hour and 1,600 a
  window across all events (twice that across a window boundary), and an
  event never loses more than its free stock. Not prevented: there's no bot
  check. **Recommended later step, not built and needing the owner's
  approval:** a bot check (e.g. Cloudflare Turnstile) on the guest free
  path only.
- **The admins are emailed when a platform cap is reached**, since guest
  free bookings are then refused for everyone: an ops notice, at most one per
  cap in its own window (`raiseCapReached` in `free-orders.ts`). The other
  refusals are only counted: `private.free_order_refusals`
  (`docs/supabase-setup.md`).
- **Timing.** The platform-cap 503 doesn't depend on the address, and the
  link is emailed after the response, so no outcome waits on SMTP. What's
  left is a few milliseconds of database work: an address-limited request
  skips the platform-cap write and the insert, so its 202 can come back
  slightly faster than a real one. Accepted: telling that an address has 3
  unconfirmed links in the last hour would need many repeated timing
  measurements and reveals little. The cost of sending after the response:
  a link that can't be sent is no longer a 503; the guest sees the usual
  202 and gets no email (the order is dropped and the failure logged).

