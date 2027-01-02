[Architecture index](README.md)

## Age restriction and sections

Two optional event fields for the event page (owner request, Dec 2026;
migration `20261219000100_event_age_sections.sql`).

- **Age restriction** (`ageRestriction`; `lib/age-restriction.ts`,
  client-safe and shared with the app): `all_ages`, `15_plus`, `16_plus` or
  `18_plus`, or none (absent; null clears it on an edit, absent keeps it).
  Anything else is 400 `fieldErrors.ageRestriction`
  (`parseAgeRestriction`). Stored as `events.age_restriction`
  (`events_age_restriction_check`). The page shows its label ("All ages",
  "15+", "16+", "18+": `lib/live/adapt.ts` puts it in
  `SheltuhEvent.ageRestriction`, which `ageTagLabel` reads). **Loosen
  only**: once the event has orders that are paid or can still be paid
  (`private.event_has_payable_orders`, the refund policy's rule), an edit
  may only relax it (`private.age_restriction_rank`: none and all ages 0,
  then the minimum age; `ageRestrictionTightens` is the same rule):
  `edit_event_draft` and `admin_edit_event` return
  `age_restriction_tightened` before writing anything, the API's 409 `code:
  "age_restriction_tightened"` with `fieldErrors.ageRestriction`.
- **Sections** (`sections`; `lib/event-sections.ts`, client-safe and shared
  with the app; `parseEventSections`): an ordered list of at most six, at
  most one `links` (1 to 5 `{label (1-40), url}`), one `lineup` (1 to 30
  `{name (1-60), detail? (1-60)}`), one `playlist` (`{url}` on Spotify,
  Apple Music, SoundCloud or YouTube, linked out to, never embedded) and
  three `custom` (`{title (1-40), body (1-2000)}`). Short texts follow
  `checkShortText` (one line, no control, invisible or text-direction
  characters, no web or email addresses); a body follows `checkLongText`
  (the same per line, paragraphs kept: at most one empty line in a row; web
  addresses allowed, like the description; no email addresses). Every URL
  passes `checkExternalTicketUrl` (https, public DNS host, no credentials,
  port or shortener) and is stored in the parser's form; on a
  Sheltüh-ticketed event a link to a ticketing site
  (`ticketProviderName`) is refused, so buyers aren't sent elsewhere to buy.
  Blank rows are dropped, a row half filled is refused, and a section left
  empty is removed. Field errors are under `sections` (the list) or the
  part's path (`sections[0].items[1].url`). `events_sections_check`
  (`private.event_sections_ok`, with `event_section_ok`,
  `event_section_body_ok` and `event_playlist_url_ok`) holds the shape,
  counts, lengths and URL rules whatever is written; the ticketing-site,
  email and web-address rules are the API's. Known limit: sections saved on
  an external event keep their ticketing-site links if an admin later
  switches it to Sheltüh ticketing without resending them.
- **Read.** `ageRestriction` on `EventRecord` and `PublicEvent` (feed
  included). `sections` only on single-event reads (`EVENT_ONE_SELECT`:
  the organiser's and admins' reads by id and the create and edit
  responses; `ADMIN_EVENT_SELECT`; `EVENT_DETAIL_SELECT`, the public event
  page), never in the feed or the organiser's list (up to about 10 KB an
  event). Public like the description.
- **Review.** As every other field: an organiser edits only a draft or a
  rejected event (live edits: see "Live edits"); an admin's edit logs
  `changes.ageRestriction` and `changes.sections` (old and new).

