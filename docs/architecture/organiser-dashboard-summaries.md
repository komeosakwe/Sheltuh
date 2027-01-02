[Architecture index](README.md)

## Organiser dashboard summaries

The organiser dashboard's Overview and Events tab read two summaries of the
caller's own events (`lib/server/handlers/organiser-summary.ts`, routes
`app/api/organisers/me/overview/route.ts` and
`app/api/organisers/me/events/summary/route.ts`, client
`lib/api/organiser-summary.ts`, types `OrganiserOverview`,
`OrganiserEventSummaryPage` and friends in `lib/api/types.ts`). No migration:
they read existing tables through existing indexes.

The pages: the Overview is the dashboard's home, `/dashboard`
(`components/dashboard/overview/*`), and the events list is the Events tab,
`/dashboard/events`; the nav (`lib/organiser-nav.ts`) lists both. Both show
only what the summaries say: no stand-in numbers, and what they can't say
(Latte's unexplained "3", who follows) is left out. The Events tab's cards
keep what the old list said (Sheltüh's note, the next step, the paid-draft
payouts line); an event's other places (Orders, Analytics, Check-in) are on
its Manage page, which the card opens. `?filter=` in the address opens a
filter. Design: `docs/design/organiser-dashboard.md`.

- **Access.** `requireCaller`, then the caller's own approved organiser
  (`requireApprovedOrganiser`): signed out 401; a member, an applicant, a
  suspended organiser or an admin with no organiser of their own 403. The
  routes take no organiser or event id, so another organiser's events can't
  be named; the queries filter on the caller's `organiser_id` (and the gross
  query on both the event ids and the organiser). Every response, errors
  included, is `private, no-store`.
- **Rate limit.** The two reads share 60 a minute per account
  (`take_rate_limit` bucket `organiser_summary`, `ORGANISER_SUMMARY_LIMIT`),
  taken after the organiser check and before any summary query: room for a
  dashboard that refreshes and pages, while bounding how often one account
  makes the database walk all its events. Past it: 429 `code: "rate_limited"`
  with `Retry-After` 60.
- **No buyer data.** Counts and money only: no names, emails, order ids or
  references (tests check the JSON). Followers are a count of members who
  followed in the week and still follow, never who (as "Following
  organisers": organisers see counts only; showing who is owner question 34).
- **Stage** (`OrganiserEventStage`, derived in SQL, never stored): `live`
  (published, not ended; any external event), `sold_out` (published, not
  ended, Sheltüh-ticketed, every ticket type's `quantity_sold >=
  quantity_available`; a tier waiting for the one above isn't sold out, as
  the public `soldOut`), `ended` (published, `ends_at` passed), `in_review`
  (`pending_review`), `changes_needed` (`rejected`), `unpublished` (a draft
  with an `approved` log entry: live once, then taken down, as the
  dashboard's `ticketingLocked` reads it) and `draft`. Filters: `live` =
  live + sold out, `drafts` = draft + unpublished + in review + changes
  needed, `past` = ended; each event is in `all` and exactly one other.
  `rejectionReason` only on `changes_needed` and `unpublished`.
- **Numbers per event.** `ticketsSold` and `capacity` are the ticket types'
  own counters (`quantity_sold`, `quantity_available`, in people), the same
  numbers as `EventRecord.ticketsSold`; a full refund gives tickets back.
  `grossCents` is the analytics gross over the event's whole life: every
  `paid` order's `total_cents − support_cents` (refunded, refund-pending,
  pending and failed orders left out), and `netCents` that less the orders'
  `application_fee_cents` (the organiser's expected share before refunds and
  disputes, as analytics' net), in one
  grouped read for the page's events (`orders_event_paid_created_idx`). Which
  of the two the cards show is owner question 39 (built: gross, as drawn and
  as the analytics pages label it). Like analytics, neither subtracts a
  partial refund (`amount_refunded_cents` on a still-`paid` order) or flags a
  disputed payment: owner question 45. `free`: Sheltüh-ticketed with ticket
  types all priced 0, or external with `externalFree`. External events have
  no Sheltüh sales: 0 tickets, capacity and gross.
- **Attendance** (Events tab only, Sheltüh-ticketed events only:
  `attendance?: { tickets, checkedIn, transfers }`, `ATTENDANCE_SQL`, one
  read for the page's events alongside the gross one). `tickets`: ticket
  codes of `paid` orders (a group ticket is one code, unlike `ticketsSold`,
  which counts people); `checkedIn`: those with `checked_in_at` set (the
  check-in screen's own rule, `ticketTypeCounts`); `transfers`: accepted
  `private.ticket_transfers` on paid orders. Counts only. Absent on external
  events and on the Overview. Indexes: `tickets_event_type_idx`,
  `ticket_transfers_event_idx` (tests/server/organiser-summary.test.ts "query
  plans").
- **The Overview.** `thisWeek` is the last 7 Melbourne days (today
  included): `ticketsSold`, `views` and `viewsUnreliable` from the analytics
  overview's own period query (`organiserPeriod`, so they equal
  `GET …/analytics/overview?from=today−6&to=today`), `viewsComplete` (false
  while part of the week is before view counting began) and `newFollowers`
  (`organiser_follows.created_at` in those days, `organiser_follows_organiser_idx`).
  `highlight` (the banner): the soonest `live` Sheltüh-ticketed event that
  hasn't started, has tickets left and has sold at least one; null otherwise.
  `upcoming`: the first two live or sold-out events of any ticketing.
  `draftsCount`: the `drafts` filter's count. `performance`: up to 10 live or
  sold-out Sheltüh-ticketed events, soonest first, with lifetime gross and
  tickets sold this week against the 7 days before (`deltaPct` rounded; null
  when the week before sold nothing). The Overview page no longer shows
  `performance` (Latte's FINAL Overview, Figma 807:11407, has no Performance
  column); the API still returns it until the contract is trimmed. The Overview returns rows for at most
  the 100 soonest live events: that caps what is returned, not the work (the
  stage of every one of the organiser's events is still derived to sort and
  filter, and the counts read them all).
- **The Events tab.** Not-ended events soonest first, then ended ones most
  recent first (the analytics overview's order); `limit` 20 (at most 50) and
  a cursor like every list; `counts` (per filter and per stage) on every page.
- **Cost.** Overview: ten reads in parallel (the analytics period query's
  three for each week, the views start date, the follower count, the live
  events and the grouped counts), then one gross read; Events: a page read
  and a grouped count in parallel, then one gross read. No read per event,
  but the events read and the counts cover every one of the organiser's
  events, so the cost grows with how many events the organiser has (the rate
  limit bounds how often). The events read goes through
  `events_organiser_created_idx` with per-event lookups by primary key (ticket
  types, photo) and `event_moderation_log_event_idx`;
  `tests/server/organiser-summary.test.ts` checks the plans with sequential
  scans discouraged.

