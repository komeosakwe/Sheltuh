[Architecture index](README.md)

## Events: state and time zone

Events can be anywhere in Australia (owner plan, steps S3 and S4;
`supabase/migrations/20261110000000_event_place_time_zone.sql`,
`lib/server/event-input.ts` `parsePlace`, `lib/time-zones.ts`).

- **Stored**: `events.state` (one of `STATE_CODES`: NSW, VIC, QLD, SA, WA,
  TAS, NT, ACT, and OT for the other territories) and `events.time_zone`,
  defaults VIC and Australia/Melbourne (what every earlier event meant).
  `events_place_check` mirrors `ZONES_BY_STATE` exactly (a state's zones,
  e.g. NSW: Sydney, Broken Hill, Lord Howe; WA: Perth, Eucla);
  `tests/server/event-place.test.ts` compares the two. Change both together.
- **Written** (`POST`/`PATCH /events`, `POST`/`PATCH /admin/events`):
  optional `state` and `timeZone`, both or neither (one alone is a 400 on the
  missing one). Neither: `start`/`end` are Melbourne wall-clock on create
  (stored VIC/Melbourne), and on edit the stored place is kept and the times
  read in the stored zone, so an older client re-saving a Perth event
  changes nothing. Both: `state` must be a code (400 `fieldErrors.state`),
  `timeZone` one of `ZONES_BY_STATE[state]` (400 `fieldErrors.timeZone`), and
  `suburb` a locality in that state (`findLocality("{suburb} {state}")`, or
  the suburb alone when it already names the state: "Richmond NSW"), stored
  as the locality's display name (`Locality.name`: "Fitzroy", "Richmond
  NSW", "Brisbane City"); otherwise 400 `fieldErrors.suburb`, with "Did you
  mean …?" for a near spelling in the state. Times are converted in the
  zone: a time the clocks skip is 400 `fieldErrors.start`/`end`
  (`DST_GAP_MESSAGE`); a time they repeat is the earlier instant. The
  database functions keep the stored value of either field when it's
  absent; `admin_edit_event` logs a change of either (`changes.state`,
  `changes.timeZone`). The suburb table (`lib/location.ts`, about 290 kB)
  is imported statically on the server only by `lib/server/event-input.ts`,
  so it loads with the two handler modules that parse event bodies
  (`handlers/events.ts`, `handlers/admin-authoring.ts`) and with exactly
  the API routes whose route file imports either: `/api/events` (GET, POST),
  `/api/events/[eventId]` (PATCH), `/api/events/[eventId]/submit`,
  `/api/organisers/me/events` and `/api/organisers/me/events/[eventId]`,
  `/api/admin/events` (GET, POST), `/api/admin/events/[eventId]` (GET,
  PATCH), `/api/admin/events/[eventId]/image`,
  `/api/admin/events/[eventId]/photos` and `…/photos/[photoId]`, and
  `/api/admin/organisers` (GET, POST). Of the pages, only `/search` loads it in its server render;
  client components load it on demand (`lib/location-loader.ts`).
  Accepted. Submit, the organiser's two event reads, the admin's event
  image and extra photos and the organisers list only load it because their route file
  shares a handler module with a write; moving them out means splitting
  those modules and their route imports. Ticketing input
  (`lib/server/ticketing-input.ts`) and the payouts errors
  (`lib/server/payouts-refusal.ts`) are kept apart from `event-input.ts`
  and `handlers/events.ts` so that `handlers/admin.ts`, and through it
  seating, clips and trending, don't load it.
- **Read**: `EventRecord` and `PublicEvent` carry `state` and `timeZone`
  (every route that returns an event); `CustomerOrder` and
  `OrderPaymentSummary` carry `eventTimeZone` and `eventState` whenever they
  carry the event's times; `CheckInSummary.event`, `AnalyticsEventSummary`
  and `AnalyticsOverviewEvent` carry `timeZone` and `state`. The ticket,
  free-confirmation, waitlist, follower and admin review emails, the wallet
  passes and the link preview show event times in the event's zone. The
  emails name a zone other than Melbourne in full ("8:00 pm – 11:30 pm
  Perth time (AWST)", "Canberra time (AEDT)": `zoneLabel`); Melbourne's
  stays "AEDT"/"AEST", byte for byte as before. Whether an event crosses
  midnight is judged in its zone.
- **Shown** (S5): `SheltuhEvent` carries `state` and `timeZone` (mapped in
  `lib/live/adapt.ts`; absent is VIC / Melbourne, every demo sample). Every
  screen formats an event's own times in its zone (`lib/format.ts`
  `eventZone`). The event page names the zone under the time
  (`formatTimeZoneLabel`: "Perth time (AWST)", "Melbourne time (AEDT)").
  Compact lines (cards, map, list rows, orders and tickets, the checkout
  summary, the admin queue, the organiser's dashboard, link previews) add
  the zone's city after the time only outside Melbourne's zone
  (`zoneSuffix`, `formatEventWhen`, `lib/event-card.ts` `startLabel`: "Sat
  21 Nov, 8:00 pm Perth time"; the ACT's "Canberra time"), so a Melbourne
  event's line is unchanged. The seat hold's end reads "8:31 pm Perth
  time"; the refund deadline and the door's check-in times are in the
  event's zone. The editors fill the date and time inputs in the event's
  zone (legend "Starts (Perth time)").
- **Entered** (S8, `components/dashboard/VenueSuburbField.tsx`): the
  organiser's and admin's editor has one "Suburb or town" field, suggested
  and resolved with the suburb table (`lib/location.ts`, loaded on demand):
  suggestions read "Richmond, VIC" / "Richmond, NSW", a bare shared name is
  the Victorian one (owner decision D7), and a polite line under the field
  names the place and zone ("Richmond, Victoria · Melbourne time (AEDT)")
  and where else a bare name is ("Also in NSW, QLD, SA, TAS. Add the
  state…", `sameNameElsewhere`). A capital's "CBD" or "City" is that
  capital ("Sydney CBD", "CBD, NSW"); "CBD" or "City" alone asks which city
  (`isBareCityCentre`) rather than becoming Melbourne's. A saved event's
  suburb, unchanged, is looked up with its saved state (`placeQuery`) and
  saves without the table. The state's default zone
  (`defaultTimeZone(state, suburb)`) is used, with a "Time zone" choice
  ("Sydney time", "Broken Hill time"; a row of its own, with why) only
  where a state has more than one (NSW, WA, OT). The date legends name the
  zone's city, or "local time" until the suburb is known; changing the
  suburb or zone keeps the typed wall-clock times, and a polite line says
  so ("Times are now Melbourne time (were Perth time)."). Every save sends
  `suburb` (the locality's `name`), `state` and `timeZone` together. A
  suburb the table doesn't know is an error by the field ("Did you mean
  Fremantle, WA?", with a "Use Fremantle, WA" button that fills it in) and
  nothing is sent; if the table can't load, the field says so as it's used
  (with Try again), and saving a new suburb says so and sends nothing. The
  suburb's, state's and zone's errors go when the suburb (or zone) is
  changed. The API's `fieldErrors.suburb` / `.state` show by the field,
  `.timeZone` by the zone choice (else the field), `.start` / `.end` (the
  daylight-saving gap) by the times, and focus goes to the first of them.
- **Place display** (owner decision D4): a suburb is shown as "Suburb,
  STATE" (`lib/place.ts` `placeName`: "Fitzroy, VIC", "Richmond, NSW",
  never "Richmond NSW, NSW"): cards, map rows and spots, the dashboard row,
  the admin queue, the organiser profile, the checkout summary and
  confirmation, link previews, the waitlist and follower emails' place
  line and the ticket email's address when there's no street address. Wallet passes and
  the other emails still show the suburb as stored.
- **Grouped** (S6): Tonight, This weekend and a date on /map, and the demo
  feed's date, use each event's own calendar (`lib/scene-map-filters.ts`).
  The home's This weekend is the platform's weekend (its heading and
  whether it's on), but each event is matched against Friday 17:00 to
  Sunday 23:59:59.999 on its own zone's clock (`weekendWindow(now, zone)`,
  one per zone), so a Perth gig at 11 pm on Sunday counts; the live home
  loads pages until the latest zone's weekend has ended
  (`latestWeekendEnd`: the Cocos Islands').
- **Home order** (S10, owner decision D5): Australia-wide, soonest first.
  With a saved "near" suburb (browser-only), `HomeEventsProvider` reads its
  state from storage (`readStoredNearState`: the state saved with the
  suburb, or for an entry saved before that, the state code its name ends
  with, "Richmond NSW") and passes it as `preferredState`, which it also
  exposes in its ready state. `selectHomeSections(…, preferredState)` then:
  - **This weekend** *filters* by it (Round 2): only that state's weekend
    events, then one per artist (`onePerArtist`: `artistKey` = the
    organiser's id, or name when it has none, plus the normalised title; no
    artist field exists), then its six, so de-duplicating first fills the row
    with distinct events. Nothing left in the state: the section hides.
    Without a saved state it's Australia-wide, still one per artist.
  - every other section lists that state's events first (a stable reorder,
    before each takes its six).
  - All events shows its first page (8, 4 on phones) with a bottom "See all
    events →" instead of Show more, and drops "· Across Australia" from its
    note when a state is saved.

  The home never loads the suburb table, so nothing waits on it; a bare name
  saved without a state leaves everything Australia-wide. The state never
  reaches the API. "Selected location" in the Round 2 handoff is this state,
  not a radius (a radius would load the suburb table, about 155 kB gzipped).
- **Zone on compact lines** (Round 2, owner decision R0): cards, Nearby
  rows, the map's card and the seat page name the event's zone (" Perth
  time") only when its clock differs from Melbourne's at the event's start
  (`zoneSuffix(timeZone, state, startsAt)`, `lib/event-card.ts`
  `startLabel` / `cardDateLabel`). The rule reads only the event, so server
  and browser render the same (no change after hydration). Without the
  instant (emails, wallet passes, link previews, orders, admin) any zone but
  Melbourne's is named, as before.
- **Platform zone** (owner decision D1): analytics day buckets, trending,
  rate-limit days, retention, and admin and message times stay in
  Australia/Melbourne.

