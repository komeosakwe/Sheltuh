[Architecture index](README.md)

## Organiser orders

The organiser sees the name and email of the people who bought tickets to
their event, for 12 months after it ends. Owner decision, 5 Nov 2026 ("names
and emails"; before it, organisers saw aggregates only). The buyer is told at
checkout and the privacy policy says so (`app/privacy`, to be approved by the
owner). `supabase/migrations/20261122000000_order_buyer_details.sql`,
`lib/server/handlers/event-orders.ts`, `lib/server/orders-report.ts`,
`lib/server/order-input.ts` (`parseBuyerName`), `lib/api/types.ts`
(`EventOrders`, `EventOrderRow`, `EventOrderHolder`, `CheckoutBuyerDetails`).
The same goes for the people tickets were sent to ("Tickets sent on", below;
the owner's decision for ticket transfers: the organiser sees the new holder's
name and email under the buyers' rules).

- **What is collected.** The checkout asks for "Your name" (`buyerName`, every
  checkout, paid or free, general admission or seated) and shows the notice
  "Your name and email are shared with the organiser of this event."
  beside it. The API takes the name as optional for one release (older clients
  omit it: those orders are listed with no details); the UI requires it. The
  email is the one the buyer typed (free orders, and an optional prefill for
  paid ones) or, for a guest's paid order, the one Stripe's form collected,
  with a second notice above that form (`/checkout/pay`). A name is stored with
  `details_notice_at`, which the database sets: proof the notice was shown.
  Orders made before this release have neither, and are never shared (no
  backfill).
- **Who sees it.** `GET /organisers/me/events/{eventId}/orders`,
  `POST …/orders/search` and `…/orders.csv`, through `requireEventOperator` (`handlers/organiser-guard.ts`,
  shared with check-in): the event's approved owner organiser, or an admin
  for a platform-managed organiser's event (the admin screen is
  `/admin/events/{eventId}/orders`, the organiser's view with `scope="admin"`,
  linked from the admin edit page for a published, Sheltüh-ticketed,
  platform-managed event; for any other event it says only the organiser can
  see the buyers); anyone
  else's event, a missing one or a malformed id is 404, a user with no
  approved organiser (a suspended one included) 403, signed out 401. Every
  response is `private, no-store`. Nothing about a buyer is logged.
- **The buyer themselves.** Their own ticket page (`GET
  /orders/by-session/{id}` and every answer that's its order:
  `ticketPageOrder`) carries `buyerName`, for the holder line on their
  tickets, only for a paid order and a request that controls it
  (`orderControl`: the paying browser's `x-order-access` token unless support
  has changed the order's email, or a signed-in account whose verified email
  is the order's), with two exceptions. Once support has changed the order's
  email (any `changed_by = 'admin'` entry in `private.order_email_changes`)
  no one gets it, the new address's account included: the order may now be
  someone else's, who mustn't see the original buyer's name (a buyer's own
  change keeps it). And the paying browser loses it once the event has ended
  (the same test as `withOrderEmail`: the token outlives the event on a
  device that may not stay the buyer's); the buyer's account keeps it, signed
  in on that browser too (`accountControl`).
  Read with the order's other facts in one primary-key query (`withBuyerName`
  through `orderFacts`, handed to `orderControl`, so control is only worked
  out for an order that may show a name, and the row is read once), never
  through `CUSTOMER_ORDER_SELECT`, so the order's link alone, the wallet
  passes (`lookupCustomerOrder`) and a recipient's views (`TicketOffer`,
  `ReceivedTicket`) never have it. Once the withdrawal runbook clears the
  name, no one sees it.
- **Which orders.** Paid ones (a free order is a paid A$0 order), and refunded
  ones that had tickets issued. Pending, failed and oversold orders, orders
  refunded before any ticket was issued, and a guest's unconfirmed bookings are
  not listed. Newest first (`created_at`, `id`), `limit` 20 (at most 50) and a
  cursor like every list; `total` counts the orders matching `q`.
- **Which details.** An order's name and email are returned only if it has
  `details_notice_at` **and** `now() < events.ends_at + 12 months`
  (`detailsVisibleUntil`, computed in UTC by the database); otherwise both are
  null, and the row stays (reference, time, tickets, amounts, status). The
  search can't find what is hidden: a hidden name or email never matches `q`.
  The short reference (`#A1B2C3D4`, `orderReference`) is the only order id: the
  `ord_…` id is the buyer's credential (it opens their tickets), so it is
  never selected into the response, the CSV or a log, and tests check that
  neither contains it.
- **Row.** `reference`, `placedAt`, `status` (`paid` or `refunded`; a part
  refund stays `paid` with `refundedCents` above 0), `buyerName`,
  `buyerEmail`, `tickets` (`{ticketTypeName, quantity}` from the order's priced
  snapshot), `paidCents` (what the buyer paid less Support Sheltüh, which is
  the platform's; 0 for a free order), `refundedCents` and `holders` (below).
- **Tickets sent on** (`holders`, `EventOrderHolder`; "Ticket transfers"):
  one entry per ticket of the order that someone accepted, for its *current*
  holding (`status = 'accepted'` and not `superseded_at`), in ticket number
  order: `ticketNumber` (the ticket's place in its order by type then code,
  the number on the buyer's ticket page and email), `ticketTypeName`,
  `holderName` (the name they confirmed), `holderEmail` (the verified email of
  the account that accepted: `accepted_email`, never the address the sender
  typed) and `transferredAt`. Name and email are shown only when the holder
  was shown the organiser notice at accept (`holder_notice_at`, which the
  database stamps), support hasn't withdrawn them (`holder_details_withdrawn_at`,
  `docs/supabase-setup.md`), and within the same 12 months as the buyer's;
  otherwise both are null and the entry stays (so the order still says a
  ticket was sent). The holder's own notice is what counts: on an order made
  before buyer names the buyer stays hidden and the holder is shown. Pending,
  declined, cancelled and expired offers are never shown, nor anything the
  sender typed, nor a ticket code (the original or the holder's). Refunded
  orders keep their holders (a refund voids them: the organiser and support
  see who had them). Read per listed order through `ticket_transfers_order_idx`
  (the ticket's number by `tickets_order_idx`); no new index. The page shows
  them under the order's tickets as plain lines ("1 ticket sent to Sam Lee ·
  sam@… · Sent Thu 5 Nov"; hidden ones "1 ticket sent to someone else
  (details not shared) · Sent Thu 5 Nov"; the dots are hidden from screen
  readers, which hear commas), an interim line until the dashboard redesign draws its own
  "Transferred" pattern; `holders` is the shape it builds on. Check-in stays
  name-free.
- **Search.** `POST …/orders/search` with the JSON body `{q, cursor, limit}`
  (at most 2 KB): the text searched for is a buyer's name or email, so it is
  never in a URL (request logs, browser history); `GET …/orders?q=` is a 400.
  `q` (control characters removed, trimmed, at most 100
  characters) matches the shown name or email, case- and accent-insensitively
  (the same fold as the admin searches: NFKD, combining marks removed, lower
  case), a shown holder's name or email (the same fold; a hidden holder is
  never found by what is hidden), or the short reference (with or without `#`). `%`, `_` and `\` match
  literally. It scans one event's orders through `orders_event_idx` (no index
  can serve a substring of a folded expression); an event's orders are bounded
  by its sales.
- **Limits and audit.** Reads (list, search, and the start of an export): 240
  per 10 minutes per account (`take_rate_limit` bucket `event_orders`), then
  429 `code: "rate_limited"`. Exports: 10 an hour per account
  (`order_exports`, inside `record_order_export`). A **daily budget of 25,000
  rows of buyer details per account per event per UTC day**, shared by the
  list, the search and the export (`EVENT_ORDERS_LIMITS.dailyRows`; sized so
  one full 20,000-row export fits with 5,000 rows of paging to spare): each
  page adds the rows it returns plus the holders it shows (hidden ones don't
  count; a search at least 1, even with an empty page, since its `total`
  says how many orders match), each export its orders plus their shown
  holders, to
  `private.order_detail_views` in one atomic upsert
  (`take_order_detail_budget`) before anything is returned. Past it: 429
  `code: "daily_limit"` and nothing served. If the count can't be recorded the
  request is a 500 and serves nothing (fail closed, as for the export log). So
  reading names page by page leaves the same kind of record as exporting them
  (who, which event, which day, how many rows; no buyer data), and can't get
  round the export's limits.
- **The CSV** (`orders.csv`): every listed order (no search), newest
  first: Reference, Placed (in the event's zone), Name, Email, Tickets, Paid
  (A$), Refunded (A$), Status, Transferred to (the order's holders in one
  cell, "Sam Lee <sam@…> · GA; (hidden) <hidden> · VIP"; still one line per
  order; the page's note beside "Export CSV" says "Includes people tickets
  were sent to." once sending is on), Promo code (the one the order used). Built with `toCsv` (every cell quoted; text
  starting with `= + - @`, a tab or a carriage return gets a leading `'`, so a
  buyer's "=HYPERLINK(…)" or an email starting with `+` is plain text; a BOM for
  Excel). The order of work: a cheap `count(*)` of the listed orders and of
  their shown holders (no details read); more than 20,000 orders is a 409
  before anything else (nothing logged or counted); then `record_order_export`
  takes the rate limit and the daily budget and writes the audit row
  (`private.order_detail_exports`: who, which event, how many rows of
  details, orders and shown holders together, when; no buyer data); only then
  are the rows read (at most as many orders, and shown holders, as were
  logged: a holder accepted between the count and the read is in the file
  without a name or email) and the file returned: an export that can't be logged is a
  500, not a file, and a refused one a 429 (`rate_limited` or `daily_limit`). The analytics CSVs stay aggregate-only, and
  check-in stays name-free.
- **After the organiser has them.** The notice tells buyers organisers may use
  their details only for the event (the page says so beside "Export CSV");
  what an organiser does with a file is theirs to answer for (the organiser
  agreement, still to be drafted, and the Spam Act: no marketing email
  without consent). Sheltüh cannot recall an exported file.
- **Withdrawing someone.** Self-serve withdrawal is not built: the person
  asks support, and an admin runs the one procedure for their address in
  `docs/supabase-setup.md` ("Withdrawing someone's details"), whose two
  statements clear the name on every order bought with it (the order then
  reads like a pre-release one) and stamp every ticket accepted with it
  (`holder_details_withdrawn_at`, once; the entry stays without details), so a
  buyer who is also a holder elsewhere is hidden everywhere.
  `tests/server/event-orders.test.ts` runs the runbook's statements and checks
  the list, the search and the CSV. This doesn't recall files already
  exported.
- **Accepted limits.** The name stays in `orders` after the 12 months (only
  hidden from the API; there is no purge yet, so the privacy policy's
  retention wording should match). An organiser's account that is compromised
  exposes its events' buyers (and holders): exports are rate-limited and
  logged, not prevented. An export with more than 5,000 shown holders on top
  of 20,000 orders passes the day's 25,000 rows and is refused (429
  `daily_limit`): far beyond any event's size today. A buyer's name is checked for links, "@" and invisible
  characters but not for rude words.

