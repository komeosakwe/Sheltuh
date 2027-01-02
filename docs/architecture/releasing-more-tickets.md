[Architecture index](README.md)

## Releasing more tickets

A published event can't be edited by its organiser (only an admin's
`admin_edit_event` changes it), but a sell-out is the moment an organiser most
wants to add capacity, so they have one narrow edit: raise the total of a
general admission ticket type
(`lib/server/handlers/ticket-release.ts`, `private.release_tickets`,
`supabase/migrations/20261113000000_release_tickets.sql`,
`components/dashboard/ReleaseTicketsPanel.tsx`, shown in the locked view of a
published event at `/dashboard/{eventId}`).

- **Rules** (the function rechecks all of them under locks; the handler only
  authenticates, checks the organiser is approved and validates the number):
  the caller's own event (another organiser's, an unknown event or ticket type:
  404); the organiser approved (a taken-down organiser: 403, and its events
  are unpublished anyway); the event `published`, not ended, ticketed on
  Sheltüh (409 otherwise); the ticket type not seated (409: a seated tier's
  capacity is its seats, set by the seat map); the new total strictly above the
  current one (never lower, never equal: 400 `fieldErrors.quantityAvailable`)
  and at most `MAX_TICKETS_PER_TYPE` (100,000). Creating a ticket type has no
  upper bound beyond a whole number of 1 or more, so this cap is new, for
  releases only. Nothing else changes: not the price, fee policy, name,
  description or `quantity_sold`.
- **Concurrency.** Locks in a fixed order: organiser (share), event (no key
  update), ticket type (update). `fulfil_order` and seat holds share-lock the
  event and then lock ticket types, so a purchase and a release serialise
  either way and `quantity_sold <= quantity_available` still holds
  (`ticket_types_not_oversold`). Two releases of the same number at once: one
  lands, the other is `not_increase`. An unpublish in flight wins
  (`not_published`). Tests on real Postgres cover each.
- **Waitlist.** Nothing new: raising `quantity_available` leaves more tickets
  left than before, which fires `ticket_types_waitlist_release_update`
  (deferred to commit), and `private.notify_waitlist` queues the "Tickets are
  available again" emails (see "Waitlist": up to 3 people per ticket left,
  each person at most once per 12 hours, so a second release inside the window
  tells nobody twice). The handler calls `sendWaitlistEmailsSoon` after a
  successful release, as an admin's capacity edit does.
- **Audit.** An `edited` entry in `event_moderation_log` (the action an
  admin's edit uses; no new enum value, no new table) by the organiser's own
  account, with `changes.ticketTypes {old, new}`: only the changed tier
  (`[{id, name, quantityAvailable}]`), because every event read aggregates the
  event's whole log, so an entry must stay small (an admin's edit logs the
  whole list; ticket types are capped at 20 per event and descriptions at 300
  characters, `requireTicketTypes`, so even that is bounded). It appears in the organiser's and admins' `moderationLog`; the
  organiser's own entries show their account id, not "Sheltüh team".
  The event's `updated_at` moves, so an admin's edit made from an earlier
  version is stale (409) and can't silently lower the number again.
- **Rate limit.** 30 releases an hour per organiser account
  (`take_rate_limit`, bucket `ticket_releases`) and 10 per 24 hours per event
  (`take_event_rate_limit`, same bucket name), so one event's log can't be
  grown without bound; 429 with `Retry-After` 86400 (one answer for both
  limits, so the longer window; see "API").
- **Record.** `EventRecord.ticketsSold` (ticket type id → sold, the
  organiser's and admins' shapes only; `toPublicEvent` doesn't carry it) feeds
  the "sold / total" in the UI.
- **Not built.** No notification to admins (the log entry is visible in the
  admin event view). No decrease, no seated tiers (change the seat map), no
  new ticket types, no price changes on a published event.

