[Architecture index](README.md)

## External ticketing

Events whose tickets are sold on another site, which Sheltüh lists and links
to (`lib/ticketing.ts`, `lib/server/event-input.ts`,
`supabase/migrations/20261022000000_external_ticketing.sql`).

- **Modes.** `ticketing_mode` is `sheltuh` (tickets sold here; the default,
  and what a request without the field gets) or `external`. An external
  event has a ticket link (`external_ticket_url`), an optional "free entry"
  flag (`external_free`), and no ticket types, orders, booking fee, Who's
  Going or check-in. The database enforces it: check constraints tie the
  mode to the link and flag, and triggers refuse a ticket type or an order
  for an external event, and switching to external while ticket types
  exist. Checkout is a 409 before anything else (and an order racing an
  admin's switch is refused by the trigger, which share-locks the event row:
  also a 409). Who's Going reads as closed and `set_going` refuses it (a
  separate count-only signal exists: "Going on external events").
  Check-in, undo and the check-in summary are a 409 for the owner.
- **The link's rules** (`checkExternalTicketUrl`, and the
  `events_external_ticket_url_valid` trigger over the stored form, run when a
  link is inserted or changed): typed with
  `https://`; at most 2048 characters; no username or password; no IP
  address (any IPv4 form the parser accepts, or IPv6; the database also
  refuses any host whose last label is all digits or starts with `0x`, the
  forms a parser reads as IPv4, such as `0x7f.1`); no port, not even
  `:443`; a plain DNS host (letters, digits and hyphens, at least two
  labels, no trailing dot); not localhost or another non-public name
  (`.local`, `.internal`, `.localdomain`, `home.arpa`, `.lan`, `.test`,
  `.invalid`, `.example`, `.onion`); not a link shortener or link-in-bio
  redirector (`bit.ly`, `tinyurl.com`, `t.co`, `goo.gl`, `ow.ly`, `buff.ly`,
  `rebrand.ly`, `is.gd`, `cutt.ly`, `shorturl.at`, `lnkd.in`, `j.mp`,
  `linktr.ee`, `lnk.to`, `ffm.to`, `smarturl.it` and others, with their
  subdomains: `LINK_SHORTENER_HOSTS`); none of `URL_DISALLOWED` (whitespace, control and invisible
  characters, backslashes). It's stored as the URL parser writes it: host
  lower case, an international name in punycode (so a lookalike shows as
  `xn--…` to the reviewing admin), non-ASCII percent-encoded; the database
  accepts only printable ASCII. The server never fetches the link, so a
  host that resolves to a private address is no SSRF risk.
- **Tightening the rules later.** The database checks a link only when it's
  written (a trigger, not a check constraint, which Postgres re-evaluates on
  every update of the row), so an event holding a link that a later rule
  refuses can still be unpublished, taken down or edited otherwise. Such a
  migration should list those events (`20261023000100_review_hardening.sql`
  stops, naming them). Runbook: replace the link with
  `PATCH /admin/events/{id}/ticketing`, or unpublish the event
  (`docs/supabase-setup.md`, "A ticket link refused after a rule change").
- **Provider name.** `externalProvider` is a known ticketing site's name
  (`KNOWN_TICKETING_HOSTS`: Humanitix, Eventbrite, TryBooking, Moshtix,
  Oztix, Ticketek, Ticketmaster, DICE, Resident Advisor, Luma, Peatix; host
  or subdomain) or null, which the UI shows as "the organiser's site", never
  the bare host (owner decision). Punycode hosts are always null.
- **Pricing.** Sheltüh sets no price for an external event. The organiser (or
  an admin) may enter an optional **"price from"**, `external_price_from_cents`
  (`20261114000000_external_price.sql`; API `externalPriceFromCents`): whole
  AUD cents, 1 to 1,000,000 (A$0.01 to A$10,000), only on a paid external
  event (the check constraint `events_external_price_from`; "free" stays
  `external_free`, so there is no 0 price). `parseTicketing` rejects it with
  `fieldErrors.externalPriceFromCents` for a Sheltüh-ticketed or free event,
  or out of range; `create_event_draft`, `edit_event_draft` and
  `admin_edit_event` store it only for a paid external event, so switching to
  Sheltüh ticketing or marking the event free clears it. An edit that sends
  `ticketingMode` is the whole state (a missing or null price clears it); one
  that leaves it out keeps the stored price. The organiser can change it on a
  draft even after approval (only the mode and link freeze); an admin's change
  goes through `admin_set_event_ticketing` (new seven-argument form; the old
  one delegates to it) and is logged in `ticketing_changed`
  `details.externalPriceFromCents`. It is public (`toPublicEvent`) on external
  events only. The UI shows it as "From A$89" (`externalPriceFromLabel`,
  `lib/pricing.ts`): on the card (with "Tickets on {provider}"), in the event
  page's ticket panel with the line "Price set by the organiser." and in the
  phone buy bar. It is the organiser's number, so it never says "incl. booking
  fee" and nothing here reads it for money. For the feed's filters, `external_free` counts as free (`is_free` follows it) and
  an external event is never `paid` (a price from doesn't change that). The browser-side "under A$X" filters
  (`lib/scene-map-filters.ts`: Nearby's and the home's "Under A$25") see no ticket types,
  so no external event matches them, free ones included (price unknown;
  revisit in F1/F3 if free external events should count as "under").
- **Review, then frozen.** The admin review queue (`GET /admin/events`)
  shows the link, the provider name and `ticketingLocked`. An organiser's
  publish of an event whose link isn't on a known ticketing site
  (`ticketProviderName` null) always goes to that queue first; a link on a
  known site goes live with the event and is checked after the fact (see
  "Publishing events"). Once an event has
  been approved (an `approved` moderation log entry), the organiser can no
  longer change its mode or link, even after it's unpublished
  (`edit_event_draft` → `ticketing_frozen`, 409 with fieldErrors);
  everything else, `externalFree` included, stays editable on a draft and is
  reviewed again on resubmission. An edit that leaves `ticketingMode` out
  keeps the stored ticketing (mode, and link, free flag and price unless sent), so
  an older client never converts an external event or trips the freeze; it
  can't send ticket types for one (400). Switching mode is always explicit.
  Only an admin can change them:
  `PATCH /admin/events/{id}/ticketing`, any status, logged as
  `ticketing_changed` with the admin, the reason, and in `details` the old
  and new value of each changed field. The log keeps **full links**, not
  just hosts: they're public event data, not personal data, and an audit of
  a swapped link needs the exact address. The organiser sees their own
  event's log; the public never does.
- **Outbound clicks**: see "Organiser analytics".

### Going on external events

Owner decision (Nov 2026): Who's Going stays off for an external event
(Sheltüh can't verify tickets sold elsewhere), but it gets a count-only
signal. Not for Sheltüh-ticketed events, which keep the real Who's Going.

- **What it is.** A signed-in member with a verified email taps "I'm going"
  (and taps again to undo). The page shows "12 going" once at least
  `GOING_COUNT_THRESHOLD` (3) have, the same privacy rule as Who's Going;
  below it only the button shows. The tapper always sees their own state
  ("Going ✓" / "I'm going"). No names, faces, messages, profiles or ticket
  check, so nothing identifies who tapped.
- **When.** The event must be published, external and not ended. An ended
  event shows nothing (no read-only count). Undo always works.
- **Data.** `private.external_event_going` (see the tables above), changed
  only through `set_external_going` and `unset_external_going`; counts read
  through `external_going_state`.
- **API** (`lib/server/handlers/external-going.ts`; client in
  `lib/api/going.ts`): `GET /events/{id}/external-going` is public and
  cached like the event page (`PUBLIC_EVENT_CACHE_CONTROL`), `{count, closed,
  countHidden}` (`closed` for a Sheltüh-ticketed or ended event; 404 unless
  published). The feed (`GET /events`) carries the same count as an item's
  `goingCount`, from 3 and until the event ends. `GET`, `PUT` and `DELETE /events/{id}/external-going/me`
  return `{going, open}`, `private, no-store`. PUT needs a verified email
  (403), refuses a Sheltüh-ticketed or ended event (409) and an unpublished
  one (404). PUT and DELETE share a limit of 30 an hour per member (429,
  bucket `external_going`).
- **UI.** `components/ExternalGoing.tsx` sits where Who's Going sits on a
  Sheltüh event (tickets, About, "Who's going", Location, Refunds). Signed
  out, "I'm going" links to sign-in with `next` back to the event. The demo
  shows a sample count and a disabled button. The web's event cards have the
  same going row as every other event's (owner, 25 Dec 2026): the feed's
  `goingCount` from three, else "Who's going?" (`cardRowGoing`), never faces.
- **Privacy Policy wording needed before go-live** (owner/legal to add; the
  legal pages are not edited here): that tapping "I'm going" on an event
  whose tickets are sold elsewhere records the member's account against
  that event, shows other people only a total (from three), never who, and
  is deleted when the member undoes it, deletes their account, or 30 days
  after the event ends.

### Accepted risks (external ticketing)

- **The page behind an approved link can change.** The freeze stops the
  link being edited on Sheltüh, not what the other site serves, and an open
  redirect on an allowed domain could still forward buyers elsewhere.
  Shorteners are refused for that reason; other redirectors aren't
  detected. Admins should check the link at review (or, for a known
  ticketing site, after the organiser published it); a bad one is fixed with
  the admin PATCH, or the event unpublished.
- **The shortener list is only a speed bump.** Any domain an organiser
  controls (their own site, a page on a link-in-bio service not on the list)
  can be re-pointed after approval just as a shortener can, and new
  shorteners appear all the time. Admin review, and unpublishing when a link
  goes bad, are the real control.
- **Any public site is allowed.** Not just the known ticketing sites:
  organisers often sell on their own site. Phishing is mitigated by admin
  review (always before such an event goes live: see "Publishing events"),
  punycode display and the freeze, not prevented. The UI should open
  the link with `rel="noopener"` (and say where it goes: "Buy tickets (opens
  in a new tab)").
- **`externalFree` is the organiser's word.** It isn't verified, and it puts
  the event under `pricing=free`. Checked at review, or after the fact for
  an organiser's own publish; editable afterwards on a draft, which is
  reviewed again before it's republished (a republish after an admin's
  unpublish always goes to review).
- **Click counts are indicative**, like views: no uniques, inflatable below
  the 300-a-minute cap, and a flood above it loses that minute's real clicks
  (the day is flagged). Nothing is paid on them.
- **An admin switching an external event back to Sheltüh ticketing** leaves
  it published with no ticket types (listed, neither free nor paid, not on
  sale). The organiser can add ticket types only after an unpublish.
  Switching the other way is refused while the event has any order.
- **Switching back to Sheltüh ticketing hides the event's click history in
  its own report.** The per-event report's `outboundClicks` is null for a
  Sheltüh-ticketed event, so clicks counted while it was external aren't
  shown there any more (they're kept, and still count in the overview's
  organiser-wide totals until the 25-month purge).
- **Concurrency is enforced in the database** (row locks in
  `edit_event_draft` and `admin_set_event_ticketing`, the share lock in the
  orders trigger), but the tests exercise the race only sequentially (a
  stale read, then the switch, then the order); run the suite on a real
  Postgres before go-live.

