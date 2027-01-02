[Architecture index](README.md)

## Event listing fields

`20270105000000_event_listing_fields.sql` adds what the search pages and the
event page need from each event. The API reads and writes them (below); the
editor and the pages that use them come in later changes. The app works
with or without the migration.

- **City** (`events.city`): a stored generated column over
  `private.event_city(venue_lat, venue_lng)`: the slug of the nearest of
  Melbourne, Sydney, Brisbane and Perth whose centre (its GPO) is within
  25 km of the organiser's venue pin (inclusive, great-circle distance), else
  null. An event without a pin is in no city (it still shows on the Australia
  pages). Postgres keeps it in step with the pin on every write; nothing sets
  it. `lib/cities.ts` holds the same centres, slugs, labels, states, the city
  pages' lines and `CITY_RADIUS_KM`; `cityAt(lat, lng)` is the same rule, and
  `tests/server/event-listing-fields.test.ts` checks the two agree. /community
  counts its scenes with the same radius and centres (`lib/community.ts`).
  **Changing the rule** (a centre, the radius, another city) needs a migration
  that drops and re-adds the column (redefining the function doesn't
  recompute stored rows), and the same change to `lib/cities.ts`. Index
  `events_city_starts_idx (city, starts_at, id) where status = 'published'`
  serves a city's published events in the feed's order.
- **Summary** (`summary`, at most 100 characters, one line), **access
  details** (`access_details`, at most 300 characters, short lines) and
  **postcode** (`postcode`, four digits): optional, null when empty. The
  database checks their shape only (the "Before you go" text rules: trimmed,
  no double spaces, no control, invisible or text-direction characters);
  refusing web and email addresses is the API's rule, as for the ticket note.
  `create_event_draft`, `edit_event_draft` and `admin_edit_event` read
  `summary`, `accessDetails` and `postcode` from `p_fields` (sent: as sent,
  null or `''` clears; not sent: kept); `admin_edit_event` logs them as
  `changes.summary`, `changes.accessDetails`, `changes.postcode`. A live edit
  (`organiser_edit_live_event`) may change `summary` and `accessDetails`,
  logged and limited like its other fields; the postcode is part of the
  address, which is never changed live.

**The API** (`lib/listing-fields.ts`, shared with the editor;
`lib/server/event-input.ts` `parseSummary`, `parseAccessDetails`,
`parsePostcode`): POST and PATCH `/events`, the admin's POST and PATCH
`/admin/events` and (summary and access details only) the live edit take
`summary`, `accessDetails` and `postcode`: absent kept, null or blank cleared.
The summary is cleaned like the line on the ticket (every whitespace run, line
breaks included, to one space: always one line), the access details like a
custom section's body (lines kept); both 400 with web or email addresses, past
100 / 300 characters, or with control or invisible characters (text-direction
controls are removed first). The postcode is four digits once trimmed; a
number is refused. Every event record and public event (`EventRecord`,
`AdminEventRecord`, `PublicEvent` on every list and the single event) carries
`city`, `summary`, `accessDetails` and `postcode`, each only when set.
`records.ts` reads them as one `listing` object from the row's JSON
(`LISTING_COLUMN`, `to_jsonb(e)`), so the same SQL runs before the migration
(the fields are then absent); once every database has it, that can be the
plain columns. The admin's log shows `changes.summary`, `changes.accessDetails`
and `changes.postcode`. The feed's `city` filter: see `GET /events`.

Before the migration (`lib/server/listing-fields.ts`, a catalogue check
remembered per database only once the columns are there): the fields are
absent everywhere, `city` matches nothing (an empty page), and a write that
sends a non-empty one is a 503 `code: "listing_fields_unavailable"` with
fieldErrors on each, nothing saved (the database's earlier functions would
drop the keys, and its live edit refuses them); one that only clears them
saves without them. `tests/server/event-listing-fields-before-migration.test.ts`.

### Listing requirements

What an organiser's event needs before it's published or sent for review
(SEO round 3, owner decision; `lib/listing-requirements.ts`, shared by the
API and the editor): a **summary**, **access details**, an **About** (the
description) of at least 50 words, and an **age limit** (any value,
All ages included).

- **The API** (`lib/server/listing-refusal.ts` `refuseIncompleteListing`,
  the source of truth): the organiser's `POST /events/{id}/publish` and
  `POST /events/{id}/submit` of a **draft or rejected** event, after who
  may and whose event and after the profile picture, before the database
  call: 400 `code: "listing_incomplete"`, "Add the missing details before
  you publish.", fieldErrors on each missing field ("Add a one-line
  summary.", "Add the access details.", "Write at least 50 words about the
  event (you have N).", "Choose an age limit."), nothing written. Like the
  profile picture, **no migration** and nothing already live is touched: a
  repeat publish of a live event is still the 200, live edits never need
  them, and saving a draft never does. **Admins are exempt**: admin
  authoring's create or edit with `publish`, and approving an event already
  waiting for review (sent before the rule).
- **Published before: exempt** (decision, 31 Dec 2026). An event with an
  `approved` entry in its moderation log (published by an admin's approval,
  the organiser's own publish or admin authoring; `EventRecord.ticketingLocked`,
  `lib/server/records.ts` `EVER_APPROVED_COLUMN`, which every organiser's
  and admin's read of the event has) goes back up without them, through
  publish or submit: after an admin's unpublish, or its organiser's takedown
  and reinstatement (there's no organiser unpublish). Nothing already live
  is touched, and a legacy event with orders and no age limit couldn't choose
  a stricter one (409 `age_restriction_tightened`), so it could only go back
  up by wrongly saying All ages. `publishedBefore` in
  `lib/listing-requirements.ts` is the one rule; `listingRequirementErrors`
  asks nothing then (`publishedBefore: true`), for the API and the editor
  alike. A rejected event that was never published still needs them. No
  migration: the log entry is the evidence.
- **Words** (`wordCount`): what `Intl.Segmenter` (word granularity, the
  default locale) calls word-like, counted on the plain text (bold, italic
  and underline markers removed), so Japanese, Chinese and Thai, written
  without spaces, are counted by their words. Words joined by a hyphen alone
  ("all-ages") count once; an apostrophe never splits one. Punctuation and
  emoji alone aren't words. Without `Intl.Segmenter`: runs of letters or
  digits, apostrophes and hyphens inside them included. The browser's and
  Node's word breakers can differ on a rare word; the API's count decides.
- **Blank** is as the API stores the summary and access details
  (`isBlankShortText`, `lib/before-you-go.ts`): only spaces or invisible
  characters (a zero-width space, say) is missing, in the editor too.
- **Before the listing fields' migration** the summary and access details
  can't be stored, so they aren't asked for (the API reads
  `listingFieldsReady`; the editor after a 503
  `listing_fields_unavailable`): About and the age limit still are.
- **The editor** (`components/dashboard/EventEditor.tsx`,
  `components/dashboard/editor/ListingFields.tsx`): Summary (one line, a
  counter to 100 characters) under the title, the description (labelled
  "Description", with a word count shown "14/50 words" and read "14 of 50
  words" with the field) after it, and a "Good to know" card (Access
  details with a counter to 300, then Age limit) before the venue; the
  Manage page has the same fields in its Event page, the age limit in its
  own place. **One order everywhere**: Summary, Description, Access
  details, Age limit (the fields, the error summary, which is focused
  first, Check it and the Manage Publish panel). Admins, a live
  event's edits, and an event published before, see the fields without
  "Needed to publish." (nor About's "/50" count) and are never stopped. Publish now and Submit for review check the same rule first:
  each missing field says so, in the error summary too, the first is
  focused, nothing is sent, and the line by the buttons says "Not
  published yet. Fix the N things below." ("Not sent yet. …" when it was
  going to review); the steps' Check it has a Good to know row, and the
  Manage Publish panel lists each one with the way to it. The API's 400 is
  shown the same way, by the fields it names.
- **A 503 `listing_fields_unavailable`** (the database is older than the
  code): "Nothing was saved: the summary and access details can't be saved
  yet. What you typed is still here. Save again to save everything else."
  Both fields keep what was typed and drop "Needed to publish.", each says
  "We can't save this yet, and you can publish without it. Copy it
  somewhere if you want to keep it. It's lost when you leave this page.",
  and every save after it (the page stays open) leaves them out.
- **Event photo at least 720 px wide**, organisers in the web editor only
  (`MIN_POSTER_WIDTH`, `lib/image.ts` `prepareEventImage`'s `minWidth`):
  "This photo is too small. Choose one at least 720 pixels wide.", said at
  once (an alert), checked before upload; a wider one
  is never shrunk below 720 px. The API doesn't refuse narrower photos
  (admins, the app, and the upload tests' small fixtures), and photos
  already saved are untouched. A server check in
  `lib/server/event-image.ts` is a possible follow-up.
- **Duplicate** copies the summary, access details and age limit with the
  rest of the event page.
- **Postcode** isn't asked for in the editor yet (owner, SEO round 3: "no
  postcode yet"); the API takes it as before.

