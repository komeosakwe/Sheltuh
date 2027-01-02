[Architecture index](README.md)

## First load (home, /events and event page)

Most visitors arrive on a phone from an Instagram link, so the first HTML of
`/`, `/events` and `/events/[slug]` carries the first screen, and little
competes with it.

- **Home.** In live mode `app/page.tsx` reads the feed and the trending list
  on the server (`lib/server/home-page.ts`: the same public handlers the API
  routes call, in process, so the same redaction and nothing private) and
  hands them to `HomeEventsProvider` as its first state. The page is static
  with `revalidate = 60`, and `revalidateEventPages()` refreshes it with the
  event pages. The browser still fetches once on mount (the visitor's follows,
  anything newer); a failed fetch keeps the server's copy. A failed server
  read renders the loading state and the browser's fetch, as before. Demo
  mode is unchanged (sample data, no read). The page hydrates against the
  server's clock (`renderedAt`) so "today" matches the HTML. Tests:
  `tests/server/home-page-render.test.ts`, `tests/HomeWeekendLive.test.tsx`.
- **`/events`.** In live mode `app/events/page.tsx` reads the feed's first
  page for the URL's starting filters on the server (`lib/server/events-page.ts`:
  the `GET /api/events` handler in process, with the query the browser's feed
  sends, built by the shared `lib/event-feed.ts`) and hands it to
  `LiveEventFeed`, which shows it with no loading state and makes no request
  of its own until a filter changes or "Load more" is pressed (it continues
  from the server's cursor). A copy older than 3 minutes (Back/Forward
  hands the page's server data back) is refreshed quietly: its cards stay
  until the new page arrives, and stay if that fails. The page is rendered per request (its filters
  are in the URL), so the read is cached per filter pair with
  `unstable_cache` for 60 seconds, as the CDN shares the feed; a copy older
  than the feed's whole CDN window (3 minutes) is never shown, and
  `revalidateEventPages()` drops the copies at once (tag `events-feed`; the
  key includes the deployment, so a new deploy never reads an old build's copy). The
  cards are drawn against the read's clock (`readAt`) so hydration matches.
  A failed read renders the loading state and the browser's fetch, as
  before. Demo mode passes the sample feed the same way. This took the
  list's push on "After dark" below it (CLS 0.28 on a phone, measured locally) to about 0. Tests:
  `tests/server/events-page-render.test.ts`, `tests/LiveEventFeed.test.tsx`,
  `tests/EventsPageParamsLive.test.tsx`.
- **Footer links** don't prefetch (`prefetch={false}`): the footer is on
  every page and its links are seldom followed.
- **Event page.** There is no `app/events/[slug]/loading.tsx`: with one,
  React sent the page's content out of line and the first paint was the
  loading screen. `EventPageLoading` is still what `LiveEventDetails` shows
  when it has no server copy. The photo's whole-or-cropped choice
  (`EventArt` `fit="auto"`) is made by a small inline script as the photo
  loads (`data-art-early`, `app/globals.css`), with the same rule the
  component applies after hydration, so the largest paint doesn't wait for
  the script bundle. The rows of other events under the details are in the
  first HTML as well, from cached server reads (see "Search engines",
  "Other events in the HTML"), so they no longer push in after the first
  paint, and the organiser's profile isn't read again in the browser when
  the server read it.
- **Photos.** A missing sized copy is made on its first request (see "Event
  photo sizes"). While one can't be served yet (the on-demand queue is full,
  or the copies couldn't be saved a moment ago: not made again for a minute)
  the photo stands in with `EVENT_IMAGE_STAND_IN_CACHE` (30 s at the CDN, none
  in the browser), so the full-size photo isn't what a sized URL answers with
  for an hour. `sizes` caps what a phone downloads (`phoneCap` in
  `lib/responsive-image.ts`): the 1280 copy for the home banner; the 640 copy
  for the event page's photo and for cards on screens up to 30rem wide, the
  1280 copy from there to the layout's next width.
- **Analytics and error tracking** start once the page has settled
  (`lib/page-settled.ts`: load plus an idle moment, the first press, key,
  touch or turn of the wheel, or 10 s; not a `scroll` event, which the home
  carousel causes by itself). Until then:
  - errors are kept (`lib/early-errors.ts`, the first 10, with which handler
    caught them and when) and reported when Sentry or PostHog starts, as
    unhandled and at their own time;
  - an error boundary's report (`lib/sentry/report.ts`) waits for Sentry's
    start (`lib/sentry/started.ts`);
  - the campaign (`utm_*`) the visit arrived with is read at boot and
    registered after PostHog starts if the address has moved on, and a
    `?ref=` is read when the page view is tracked, not when it's sent.
    PostHog's first-touch copies (`$initial_*`) are still its own reading of
    the address when it starts.
  A visitor who leaves before the page settles isn't counted by PostHog.

