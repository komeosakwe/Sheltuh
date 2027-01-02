[Architecture index](README.md)

## Search engines

What a crawler gets without running the page's JavaScript.

- **Event pages are server-rendered with the event.** In live mode
  `app/events/[slug]/page.tsx` reads the event with
  `readPublicEventBySlug` (`lib/server/handlers/public-events.ts`), the same
  function `GET /api/events/slug/{slug}` answers with, through
  `lib/server/event-page.ts`, and hands it to `LiveEventDetails` as its
  first state. So the HTML holds exactly what the public API sends for a
  published event and nothing else: no query of its own, no extra fields.
  The page stays ISR (`revalidate = 60`, plus `Deps.revalidateEventPages`;
  "CDN windows"). The browser then loads the event again as before, and
  that answer replaces the server's copy: availability is never older than
  the API's own window. A 404 from that load takes the event off the page
  (unpublished since the render); any other failure leaves the server's
  copy up.
- **Other events in the HTML.** The rows under the details ("More from
  {organiser}", an ended event's "Next from {organiser}" line, and
  "Similar nearby", or "More events" when nothing is near) are in the
  server's HTML too, so their links are crawlable
  (`readLiveEventRelated`, `lib/server/event-page.ts`; the shapes and rules
  in `lib/event-page-related.ts`). Two reads, side by side, both cached
  copies shared across pages:
  - the organiser's public profile (`readPublicOrganiserProfile`, as
    `GET /api/organisers/{id}/profile` answers), cached per organiser with
    `unstable_cache` (key `event-page-organiser` plus `FEED_CACHE_VERSION`,
    the deployment; tag `events-feed`; 60 seconds), and read afresh when
    the copy is older than the feed's whole CDN window (`FEED_MAX_AGE_MS`,
    3 minutes), as `readLiveEventsPage` does. The browser then doesn't read
    the profile again: `EventOrganiserProvider` takes the server's read as
    settled (`initial`). Without it (the read failed) it loads in the
    browser as before;
  - the category's first page as its Australia page reads it
    (`readLiveEventsPage(category, "all", true)`: the same cached copy),
    topped up from `/events`' first page when the category's own events
    don't fill "More events". A row is `complete` (the browser reads no
    further) only when nothing more could change it: "Similar nearby" when
    it's full or the category had no further page; "More events" when the
    category had no further page and the wider read, if needed, succeeded.
    Otherwise `SimilarNearby` keeps the server's cards up while it reads on
    through the category (up to 4 pages of 50), so a near event on a later
    page still turns the row into "Similar nearby" (PR 43: an event outside
    Melbourne, whose category's soonest events are all far away). With no
    card to show and more to read, the row is left to the browser, never
    an empty settled row.
  A read that fails leaves its row to the browser; anything unexpected
  leaves both (`{}`), never a 500. The cards are drawn against the
  render's clock while the browser takes over the HTML. Demo mode passes
  the sample rows the same way (`readDemoEventPage`,
  `lib/demo-event-related.ts`), with the render's clock kept while
  hydrating (`components/DemoEventDetails.tsx`). Tests:
  `tests/server/event-page-render.test.ts`, `tests/EventPageRows.test.tsx`.
- **Not published:** a real 404 (`notFound()`, before anything streams),
  with the site's "Lost?" page and noindex. Cached like any render, and
  marked stale by a publish (`Deps.revalidateEventPages`). The same for an
  organiser profile that isn't approved, with the segment's own "This
  organiser isn't available" (`app/organisers/[organiserId]/not-found.tsx`;
  demo: an id that isn't a sample organiser's).
- **The read failed:** the page renders the client-side shell alone, as it
  did before, and the browser's own load decides what shows. Nothing of a
  draft, pending, rejected or taken-down event is in the HTML
  (`tests/server/event-page-render.test.ts`).
- **Time-dependent parts and hydration.** The page is rendered once and
  served for a while, so "has it ended", the refund deadline and which date
  stands for a group are read against the server's clock (`renderedAt`)
  while the browser takes over the HTML, then against the real clock
  straight after. That keeps hydration from mismatching on a cached page
  (`tests/LiveEventDetails.test.tsx`). The demo's page does the same with
  its render's clock (`components/DemoEventDetails.tsx`), which its rows
  were read against too.
- **Who's Going is never in the HTML.** The public count and, for verified
  members, the names load in the browser from their own endpoints.
- **JSON-LD.** A schema.org `Event` (`lib/event-json-ld.ts`,
  `components/seo/JsonLd.tsx`), live mode only (the demo's events are
  fictional): name, description (plain text), start and end with the
  event's UTC offset, place and postal address, images, organiser, and one
  `Offer` per ticket type on sale. Prices are what the buyer pays
  (`getTicketBuyerTotalCents`, `lib/fees.ts`), as the page shows them; no
  offers once the event has ended. It is a native
  `<script type="application/ld+json">`: a data block, which the browser
  doesn't execute, so a script nonce doesn't apply to it. `<`, `>`, `&` and
  U+2028/2029 are written as `\uXXXX`, so no organiser text can close the
  element (`tests/event-json-ld.test.ts`).
- **Organiser pages** are server-rendered the same way from
  `readPublicOrganiserProfile` (approved organisers only), but per request,
  not cached: nothing marks an organiser page stale when an organiser is
  suspended, so a cached copy could outlive a takedown. They live at the
  organiser's address, `/organisers/{slug}`; their id's address is a
  permanent redirect to it, and anything else is a 404 (see "Organiser
  addresses"). A found organiser's page also carries their `Organization`
  JSON-LD (`lib/organiser-json-ld.ts`) from the same read: name, page (the
  slug's address), plain-text bio, logo and https profiles (`sameAs`).
- **`/sitemap.xml`** (`app/sitemap.ts`, `lib/sitemap.ts`,
  `lib/server/sitemap.ts`): the public static pages (not `/map`, whose
  HTML is only "Loading…" until its script runs; it stays indexable), the
  category pages with upcoming events, every published event that hasn't
  ended and every approved organiser
  with a published event (ended or not, at their address, the slug). The route's ceiling is 10
  minutes, but the category listings reuse the events feed's 60-second
  cached read, so in practice it is rebuilt at most once a minute and
  right after a publish. Empty without `NEXT_PUBLIC_SITE_URL`. If the database can't be
  read the previous copy keeps being served; only a build falls back to the
  static pages alone.
- **`/robots.txt`** (`app/robots.ts`, `lib/robots.ts`): signed-in areas,
  checkout, emailed-link pages, search results and `/api/` are disallowed.
  The public reads and images that public pages are built from are allowed
  back (`ROBOTS_ALLOW_API`), so a rendering crawler can load them. Pages
  that rely on `noindex` to stay out of results (`/members/*`, an event's
  share page) are left crawlable so the `noindex` is read
  (`tests/seo-routes.test.ts`). The sign-in and utility pages (`/login`,
  `/signup`, `/forgot-password`, `/verify`, `/organisers/submit`, `/swipe`)
  are `noindex, follow` (`NOINDEX_FOLLOW`, `lib/share-metadata.ts`), also
  crawlable, and not in the sitemap. Meta descriptions built from an
  event's or organiser's text are cut at a word to 155 characters
  (`SHARE_DESCRIPTION_MAX`), about what Google shows.

