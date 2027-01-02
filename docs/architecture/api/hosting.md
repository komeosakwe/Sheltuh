[Architecture index](../README.md) · API, part 2 of 2 · part 1: [API](README.md)

### Hosting: region, database connection, CDN

- **Region.** `vercel.json` pins functions to Sydney (`"regions":
  ["syd1"]`), next to the Supabase database (ap-southeast-2): a database
  round trip is then a few milliseconds, where a US region would add a
  trans-Pacific one to each of checkout's sequential queries and to every
  Supabase Auth check. Stripe's API is in the US either way.
- **Database connection.** `DATABASE_URL` is Supabase's transaction pooler
  (port 6543): `prepare: false`, 5 connections per instance (one pool per
  process, shared by every route and page), fail-fast connect
  (`lib/server/db.ts`). A query still running after 20 seconds, or whose
  caller gives up, is cancelled and its connection retired: a cancel request
  can arrive after its query has finished, and would otherwise cancel the
  next request's (`tests/server/db-cancel-race.test.ts`). It is closed as
  soon as its query settles, 5 seconds after the cancel at the latest, and a
  new one takes its place. That covers a request that gives up while its
  connection is still opening, which used to strand the connection: its slot
  in the pool was not given back. **TLS:** for any host that isn't this machine, TLS
  is always required. postgres.js connects in plain text unless told
  otherwise, so `connectPostgres` (used by the app and by
  `scripts/seed-dev-data.ts`) reads how postgres.js itself resolved the
  connection (`postgres(url).options`: its host list, unix socket path and
  TLS setting, with the `PGHOST` and `PGSSL` fallbacks; creating a client
  doesn't connect) and decides with `forcedDatabaseTls`, unit-tested in
  `tests/server/db-tls.test.ts`:
  - every host local (`localhost`, `127.0.0.1`, `::1`) or a unix socket:
    left alone (local test clusters, `TEST_DATABASE_URL` on 127.0.0.1);
  - otherwise a setting that allows plain text (none, `disable`, `false`,
    an empty value, `allow`, `prefer`) is overridden to `require`, whatever
    the URL says: there is no plain-text escape hatch for a remote host. A
    stronger setting already in force (`require`, `verify-full`, from the
    URL or `PGSSL`) is kept;
  - with `DATABASE_CA_CERT` set (optional, PEM), any remote host gets full
    verification instead: `ssl: { ca, rejectUnauthorized: true }`, so the
    certificate must chain to that CA and name the host. A value that isn't
    a PEM certificate stops the app with an error naming the variable
    (never its value).
  `require` encrypts without checking the certificate (as libpq's
  `sslmode=require`): it stops eavesdropping, not an active attacker in the
  middle; `DATABASE_CA_CERT` closes that (`docs/DEPLOYMENT.md`). The owner
  also turns on Supabase's "Enforce SSL" (`docs/DEPLOYMENT.md`). The
  owner-run photo backfill (`scripts/backfill-event-image-metadata.ts`) is
  stricter than the app: off this machine it requires `DATABASE_CA_CERT` and
  connects only with that full verification (exit 2 without it, or when it
  doesn't parse as X.509), and its `DATABASE_URL` must name exactly one
  host and a database, with no query parameters but `sslmode` and
  `application_name` (postgres.js sends any other one as a startup
  parameter, over the URL's user and database).
- **CDN.** A function's response is shared at Vercel's CDN through
  `s-maxage` (`max-age` is for the browser); that Vercel keeps them, and
  never anything `private`, is checked on the first deploy
  (`docs/DEPLOYMENT.md`, "CDN headers": `x-vercel-cache`). What is
  shared, and for how long, is the "CDN windows" table below. Errors are
  never shared, so there's no negative caching: a newly approved event
  shows as soon as the window of the page it appears on allows (its own
  page at once). Nothing purges the CDN on demand; changes show when a
  window runs out.

#### CDN windows (accepted risks)

Shared responses are the same for every caller: no shared response depends
on a token. The feed, event and profile handlers never read one; the image,
logo, seat map and availability handlers read one only for an unpublished
(or unapproved) resource, and that answer is always `private, no-store`
(`tests/server/public-events.test.ts` checks a signed-in caller gets the
same body and header). A feed search (`GET /events?q=…`) is never shared
(`private, no-store`): a CDN hit under `?q=` would tell anyone asking for
the same URL that someone ran that search moments ago.

| Response | Header | Stale for at most |
|---|---|---|
| Feed `GET /events` (home, /events, map; not a search with `q`, which is `private, no-store`) | `public, max-age=0, s-maxage=60, stale-while-revalidate=120` | about 3 minutes (its items' `goingCount` too). The `/events` page's own HTML holds its first page from a server-side copy kept as long (see "First load") |
| Organiser profile `GET /organisers/{id}/profile` | the same | about 3 minutes |
| Event `GET /events/slug/{slug}` (event and seat pages) | `public, max-age=0, s-maxage=15, stale-while-revalidate=45` | about 1 minute (the seat page's reload after a map change adds `?seatMapVersion={v}`, a new cache key, so it never gets a copy from before the change) |
| Event page HTML `/events/{slug}` (a page, not the API: its link-preview metadata, the published event as `GET /events/slug/{slug}` sends it, and its JSON-LD; see "Search engines") | Next's ISR, `revalidate = 60` (`app/events/[slug]/page.tsx`): served from Vercel's cache, rendered again in the background once 60 seconds old; every event page is marked stale at once (`Deps.revalidateEventPages`, `revalidatePath("/events/[slug]", "page")`) by a publish, an admin's approval, edit, photo change or unpublish, a live edit that changed something and an organiser's suspension that took events down (`tests/server/event-page-cache.test.ts`) | about 1 minute when nothing marked it stale; the next visit after a change otherwise. Nothing about the visitor is in it: the HTML holds the public event only, the browser loads the event again for current availability, and Who's Going, "I'm going" and saved state all load in the browser (`components/LiveEventDetails.tsx`; `tests/EventPageCache.test.tsx`, `tests/server/event-page-render.test.ts`). A path that can't be an event's slug (`events_slug_check`, at most 200 characters; `isEventSlug`, `lib/server/share-metadata.ts`) is a 404 straight away, never the shell. Its rows of other events ("More from {organiser}", "Similar nearby" or "More events") come from cached server reads up to 3 minutes old when rendered, marked stale by the same changes (see "Search engines", "Other events in the HTML") |
| Trending | `public, max-age=0, s-maxage=300, stale-while-revalidate=600` | 15 minutes (plus the snapshot's own age; see "Trending") |
| Seat availability | `public, max-age=0, s-maxage=5` | 5 seconds |
| Event image, organiser logo and cover (current `v` only) | `public, max-age=3600, s-maxage=3600`, ETag (304) | about an hour (two at most, if the CDN dropped `Age`) |
| Event photo's sized copy (`&w=`, current `v` only, once the copy exists) | `public, max-age=86400, s-maxage=3600`, ETag (304) | about an hour at the CDN; a day in a browser that already has it |
| Seat map (current `v` only) | `public, max-age=31536000, s-maxage=3600, immutable` | about an hour at the CDN; a year in a browser that already has it (a new map is a new URL) |
| Calendar `.ics` | `public, max-age=300, s-maxage=300` | 5 minutes (plus a browser's 5) |
| Story card `GET /events/{slug}/story-card` | `public, max-age=0, s-maxage={N}`, ETag (304); N is at most 3600 and ends at the next tag change (midnight in the event's zone, the start, the end) | about an hour at most (never past a tag change); a browser revalidates every time |

What that means:

- **Availability.** A card's "Sold out", an event page's "Only N left" and
  its quantity cap can lag sales by the windows above. Checkout and
  fulfilment always read the database: a buyer who picks more than is left
  gets a 409 naming what's left (10 or fewer), and overselling is
  impossible (the `ticket_types` check). An event that looks sold out after
  a refund may send someone to the waitlist, which answers 409 "not sold
  out". Seated selection uses the 5-second availability bitmap.
- **Takedowns.** An unpublished event, a suspended organiser's events and
  profile, or an admin's edit can still be served from the CDN for up to
  about 3 minutes in the feed and on a profile, about 1 minute on the event
  page (checkout refuses at once), and about an hour for an image, a logo,
  a cover or a seat map at the CDN (an admin's cover removal included), and up to an hour for a story card (less when its tag changes sooner). `max-age` equals `s-maxage` for images and
  logos on purpose: a browser counts the CDN copy's `Age` against `max-age`
  (RFC 9111), so a copy is never stale on arrival and the whole chain still
  ends an hour after the function answered. A browser that already loaded
  a seat map keeps it for a year (it was public, and the URL never
  changes); one that loaded an event photo's sized copy keeps it for a day
  at most, so a photo's takedown ends everywhere within a day.
  For a takedown that can't wait, purge the CDN cache from Vercel's
  dashboard (not wired into the app).
- **Organisers' own edits** show on their public profile and event pages
  within the same windows (their dashboard reads `private` routes, so it's
  current).
- **Offset cursors and snapshots.** Pages of the feed cached at different
  times can skip or repeat an event that moved between pages; repeats are
  de-duplicated by id in the browser (as before caching, when events ending
  between page loads shifted rows the same way).

