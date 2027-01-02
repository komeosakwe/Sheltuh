[Architecture index](README.md)

## Venue location

An event's venue has a confirmed location: a Google place the organiser
picked plus their own pin, or their pin alone (owner decisions A-D1 to A-D6,
27 Oct 2026; `supabase/migrations/20261111000100_event_venue_location.sql`,
`lib/server/places.ts`, `lib/server/handlers/places.ts`, `lib/maps.ts`).

- **Google's terms shape all of it.** Google Maps Platform's terms forbid
  showing Places content on a non-Google map and caching Places
  coordinates for more than 30 days, and they let a place id be stored
  indefinitely. Our maps are Leaflet with Esri tiles. So:
  - **Google's coordinates are never requested, stored or used.** The field
    masks (`PLACES_FIELD_MASKS`) ask for no `location`, `viewport` or other
    position, and the parsers copy only the named address fields
    (`tests/server/places.test.ts` checks).
  - **The only Google Places data stored is the place id**
    (`events.venue_place_id`).
  - **The coordinates we store and show are the organiser's own pin**
    (`events.venue_lat` / `venue_lng`), confirmed on our own map.
  - The venue's name, address and suburb are what the organiser confirmed:
    prefilled from Google, editable, saved as their own text (A-D2,
    accepted by the owner: Places has no explicit carve-out for this).
- **Finding the venue** (the server-side Places proxy; see "Design
  principles"). Both routes are POST (what's typed stays out of URLs and
  access logs), `private, no-store`, approved organisers and admins only
  (401, 403), rate-limited per account and capped platform-wide (below),
  with a 5-second timeout:
  - `POST /api/places/autocomplete {input, sessionToken}`: at most 5
    suggestions `{placeId, primaryText, secondaryText}` in Australia,
    Christmas Island, the Cocos (Keeling) Islands and Norfolk Island
    (`includedRegionCodes`), in `en-AU`.
  - `POST /api/places/details {placeId, sessionToken}`: the picked place's
    address parts to prefill (`formattedAddress`, `streetAddress`,
    `locality`, `state`, `postcode`, and `googleMapsUrl`, a Google Maps
    search link to the place to check it), never a position. Ends the search's billing session (one
    `sessionToken` per search, made by the browser). 400 when the place
    isn't in Australia or its external territories (Christmas Island, the
    Cocos (Keeling) Islands, Norfolk Island and Jervis Bay are state `OT`).
    Unknown place: only Google's `NOT_FOUND` (404), or a 400
    `INVALID_ARGUMENT` about the place id itself; any other 400 or 403 (a bad
    key, the API not enabled, billing) is "unavailable" below, so a
    misconfigured key never reads as "we couldn't find that place".
  - **Allowances and caps** (`PLACES_RATE_LIMITS`,
    `PLACES_PLATFORM_DAILY_CAPS` in `lib/server/handlers/places.ts`), taken
    in one statement before every Google request, in this order, stopping
    at the first refusal:
    - per account, `private.take_rate_limit`: autocomplete 100 an hour and
      400 a day (`places_autocomplete`, `places_autocomplete_daily`); Place
      Details and an event save's check (`verifyVenuePlace`, the same Google
      request) share 30 an hour and 120 a day (`places_details`,
      `places_details_daily`). Past either: 429 (with
      `fieldErrors.location` on an event save), `Retry-After` 3600 past the
      hourly one and 86400 past the daily one.
    - platform-wide, `private.take_platform_rate_limit`, per Google day
      (Google's quotas reset at midnight Pacific Time, so the bucket is
      `places_autocomplete_day:<date>` / `places_details_day:<date>`, that
      day's date in `America/Los_Angeles`): autocomplete 1,800, details plus
      checks 450, below the Google Cloud quotas `docs/DEPLOYMENT.md` asks
      for (2,000 and 500). Past either: 503 `places_unavailable` (logged
      `daily_cap`), so organisers drop a pin before Google itself refuses.
    - An account's day is at most a third of the platform's, so one
      account (or a stolen session) can't use up everyone's day; it takes
      four. A refused account takes no platform slot; a request refused by
      the platform's cap has already used one of the account's.
  - Google unreachable, slow, over quota, misconfigured, not configured
    (`GOOGLE_MAPS_API_KEY` unset) or the platform's cap used: 503 `code:
    "places_unavailable"`, and the organiser drops a pin instead. Google
    Cloud's own daily quotas stay the backstop. Never logged: what was
    typed, the place id, the key, Google's answers; a failure logs a fixed
    reason only.
  - The editor must show Google Maps attribution beside the suggestions
    (`lib/api/places.ts`).
  - `GOOGLE_MAPS_API_KEY`: server-only, Production only (`.env.example`).
- **Checking the pin.** `components/dashboard/VenuePinMap.tsx` ("Check the
  pin"): a fixed pin over our pannable Leaflet/Esri map, seeded at the
  suburb's ABS centre (never at Google's position), arrow keys to pan and
  +/- to zoom, a live line naming the nearest suburb, kept inside
  `AUSTRALIA_BOUNDS`; inline from the `sm` breakpoint, a full-screen dialog
  on phones. Confirming it is required: after picking a Google place, and
  for "Can't find it on Google Maps?" (a manual pin). The editor's venue
  section (A-F2, `components/dashboard/VenueLocationField.tsx`) uses it.
  **The pin is public** (the event page, `/map`, the Apple Maps link, to 6
  decimal places): organisers are told the pin is public on the pin step.
- **Saving** (`POST` / `PATCH /events`, `POST` / `PATCH /admin/events`), an
  optional `location` (`VenueLocationInput`, `parseLocation` in
  `lib/server/event-input.ts`):
  - `{source: "places", placeId, pin?}`, `{source: "manual_pin", pin: {lat,
    lng}}`, or `null` (clear it: `legacy`). Absent: create saves none
    (`legacy`); an edit keeps the stored one, so an older client changes
    nothing.
  - The pin must be inside `AUSTRALIA_BOUNDS` and within the named suburb's
    reach plus 10 km (`isPinNearLocality`, `PIN_REACH_MARGIN_KM`); it's
    rounded to 6 decimal places (about 10 cm). 400 `fieldErrors.location`.
  - A **new or changed** place id is checked with Google before saving
    (`verifyVenuePlace`: one Place Details call for `id,addressComponents`,
    no session): unknown, or not in Australia, is 400
    `fieldErrors.location`; in another state than the event's is 400
    `fieldErrors.suburb`; Google unavailable is 503 `fieldErrors.location`.
    A **kept** place id is checked again when the edit changes the suburb
    or state (compared as `refuseStaleVenueLocation` does): otherwise an
    organiser could confirm a new pin elsewhere while the old place id
    stayed, and Google directions (`destination_place_id`) would lead to the
    old place. In another state than the event's new one it's 400
    `fieldErrors.location` ("The Google Maps place is in a different state;
    find the venue again or drop a pin", `PLACE_IN_OTHER_STATE`), nothing
    saved. Sending `{source: "manual_pin", pin}` drops the place id
    instead (no Google call). The re-check takes the same allowances as any
    check.
    "Verify, don't store": nothing Google says is written; the suburb,
    state and time zone stay the organiser's, checked against the suburb
    table as before. The organiser's edit checks only while the event is a
    draft or rejected. Each check takes the caller's details allowance and
    the platform's cap first (above): 429 / 503 `fieldErrors.location`.
  - **A new suburb or state needs the pin checked again.** An edit that
    changes the suburb or state without sending `location`, while a pin or
    a Google place is stored, is 400 `fieldErrors.location` ("Check the pin
    again for the new suburb", `refuseStaleVenueLocation`), nothing saved:
    the stored pin and place were checked against the old suburb and state.
    The editor always resends the location when the suburb changes (the pin
    belongs to the suburb it was confirmed for), so only a hand-made request
    sees this. Legacy events (no pin, no place) move freely.
  - Stored as `location_source` (`legacy`, `places`, `manual_pin`),
    `venue_place_id` and `venue_lat` / `venue_lng`, with checks (see
    "Tables"); `admin_edit_event` logs a change as `changes.location` (old
    and new `{source, placeId, pin}`).
  - Read back as `location?: {source, placeId?, pin?}` on `EventRecord`,
    `AdminEventRecord` and `PublicEvent`, absent for `legacy`, so those
    payloads are unchanged.
- **Required to publish or submit.** Publishing and submitting refuse an
  event without the organiser's pin (409 `code: "location_required"`,
  `fieldErrors.location`; checked after the payouts rule): a Google place
  with its pin, or a manual pin. `publish_event` checks it in the database.
  For submit the handler checks it (`refuseSubmitWithoutPin` in
  `lib/server/handlers/events.ts`, one primary-key read, in the function's
  own order: not draft or rejected, then payouts, then the pin) before it
  calls `submit_event`, which doesn't check it any more
  (`20261111000400_submit_event_location_in_app.sql`), so the previous app
  version's submit, which doesn't know `location_required`, keeps working
  while migrations are applied ahead of a deploy. The check and the submit
  aren't one transaction: an organiser clearing the pin from another tab in
  between still submits, and an admin reviews it. A Google place alone
  (a draft not yet pinned) isn't enough. An admin's approval, create or
  publish doesn't require it: admins can list an event with its address
  alone.
- **Links** (`lib/maps.ts`; the event page shows both, always, with no
  user-agent sniffing, `components/events/EventLocation.tsx`):
  - Google Maps (`directionsHref`, also the ticket email's "Get
    directions"): with a place id,
    `https://www.google.com/maps/dir/?api=1&destination=<name, address>&destination_place_id=<id>`
    (the text alongside, so it still finds the address if the id goes
    stale); else with the pin, `destination=<lat>,<lng>`; else the name and
    address, as before.
  - Apple Maps (`appleMapsHref`): with the pin,
    `https://maps.apple.com/?ll=<lat>,<lng>&q=<name>`; otherwise
    `?daddr=<address as written>`. It never uses the Google place id.
  - `googlePlaceHref`: the place itself (`search/?api=1&query=…&query_place_id=…`),
    for the editor's "Check on Google Maps".
- **Our maps.** The live adapter (`lib/live/adapt.ts`) maps `location` to
  `venuePlaceId`, `venuePinned` and `coordinates` (the pin), so a pinned
  event is exact on its event page's map and on `/map`; one without a pin
  stays at its suburb's centre, labelled approximate, as before.
- **Legacy events** (everything saved before the migration, or by a client
  that sends no location) stay `legacy`: published ones stay published,
  link by their text and sit at their suburb's centre. A legacy draft needs
  a location before it can be published or submitted. No backfill.

### Accepted risks (venue location)

- **Place ids can go stale.** Google can retire one; every link carries the
  venue's text too, so it still opens at the address. Nothing refreshes
  stored ids.
- **The organiser's text came from Google.** Prefilling the address and
  storing what the organiser confirms is standard address-form practice;
  Places has no explicit carve-out for it (owner accepted, A-D2).
- **Unverified until checked on devices and in Google's docs** (the docs
  weren't reachable when this was built): the SKU tiers and prices (the
  expected cost is about A$0: Autocomplete free within a session that ends
  in Details, about 10,000 Details Essentials free a month), the
  attribution format Google requires beside the suggestions, and how the
  Google (`destination_place_id`, `query_place_id`) and Apple (`ll`, `q`,
  `daddr`) link parameters behave in each app.
- **The key has no application restriction** (server-side, and Vercel has
  no fixed egress IPs by default); it's restricted to Places API (New),
  with daily quotas and a budget alert, server-only and never in a URL.
  Our own caps (above) sit below those quotas; four accounts at their daily
  allowance could still use up the platform's day, after which everyone
  drops a pin until Google's day ends (nothing is refused or lost).
- **The pin is public.** Organisers are told so on the pin step; a house
  show's or "secret location" event's organiser can confirm the pin at the
  suburb's centre (it starts there). Rounding the public pin for events
  whose address goes only to ticket holders isn't built.
- **Esri tiles are used without a key**, as on `/map`; their terms haven't
  been checked for this use.
- **Run the location tests on a real Postgres** too (the checks and
  `admin_edit_event`'s log are database-side).

