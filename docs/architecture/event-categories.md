[Architecture index](README.md)

## Event categories

`public.event_category` has seven values; the app offers five, in this order
(`lib/types.ts` `EVENT_CATEGORIES`, owner's list, Dec 2026): Fashion
(`fashion`), Art (`art`), Music (`live-music`), Pop Ups (`pop-up`), Third
Spaces (`third-space`, `20261231000050_event_category_third_space.sql`).
Music and Pop Ups kept their old values, so stored events and
`/events?category=live-music` links still work.

- **Category pages** (the Australia pages): each home tab has its own page at
  the root, a static folder each (`app/{slug}/page.tsx`, about ten lines:
  `revalidate = 60` and its metadata, rendering
  `components/events/ListingPage.tsx`), all from `lib/listing-pages.ts`:
  `/fashion`, `/art`, `/live-music` (label Music), `/pop-ups`,
  `/third-spaces`, each mapped to its stored value, and `/free`, which is the
  `pricing=free` filter, not a category. Each has the SEO spec's title
  ("… | Sheltüh", on these pages only), description (no page promises
  booking: the spec's "book your tickets", "book your spot" and "save your
  spot", in a description or an intro, are "get tickets", since some events
  sell elsewhere), canonical, h1 (the
  brand display style) and intro, and the `/events` listing with its category
  or Free fixed (no Category or Price field; "Reset filters" keeps it) and
  **upcoming events only**: the first screen is the cached `/events` server
  read with `upcomingOnly` (part of the `unstable_cache` key), and the
  browser's feed ("Load more", a filter change) asks `upcoming=1` without
  `recent=1` too; demo mode lists the sample events that haven't ended.
  `/events` has the spec's words (`EVENTS_PAGE_COPY`) and keeps its filters
  and recently ended events. A row of links (`CategoryLinks`) joins the
  pages, the current one `aria-current`. The home's category chips are plain
  links to them ("All events" to `/events`; the owner, 31 Dec 2026): they no
  longer filter the home, whose own filters are All events' Price and Date.
  The search suggestions' categories open them too. **A page with no
  upcoming events** ("No events yet") is `noindex, follow` and left out of
  the sitemap; with one it's indexed and listed (see "Listing pages: the
  read and indexing" below). `/events` is always indexed. In the sitemap, in the
  Google tag's allowlist (exact paths only), and dropped from the cache with
  the event pages (`Deps.revalidateEventPages`, one `revalidatePath` per
  literal path). The old `/whats-on/{slug}` pages (PR 226) redirect for good
  (308, `next.config.ts`): `music` to `/live-music`, the others to the same
  slug, and `/whats-on` to `/events`; any other `/whats-on` address is a
  404. `/events?category=` still works.

- **City pages**: each Australia page again for each city with pages
  (`lib/cities.ts`), plus the city's every-event page: `/melbourne`,
  `/melbourne/art` … `/melbourne/free`, and the same for Sydney, Brisbane
  and Perth (`lib/city-pages.ts`; 28 pages; the addresses alone, from the
  slugs, are `lib/city-paths.ts`, which the header, the Google tag's
  allowlist and every API route's `Deps` use without loading the cities'
  centres or the pages' words). Static folders
  `app/{city}/page.tsx` and `app/{city}/[category]/page.tsx`
  (`dynamicParams = false`, `generateStaticParams` the Australia pages'
  slugs, so any other address under a city is a 404), `revalidate = 60`,
  rendering `ListingPage` with `city`. Their words are worked out from the
  Australia page's (or `/events`'): "Australia" swapped for the city in the
  title and h1, "across Australia" for "in Melbourne" in the description,
  and the intro after the city's line (`City.line`); a copy change there
  carries over. The words are worked out only when a page is
  (`cityPage`), never at import: copy without those words throws for that
  page, and `tests/CityPages.test.tsx` works out every page, so CI fails
  first. The listing is
  upcoming only and in the city (`events.city`, the API's `city` filter) on
  the first screen (the cached `/events` read, the city part of the
  `unstable_cache` key) and on "Load more"; demo mode works the city out from
  the sample events' pins (`cityAt`). Rows of links: the city's own category
  pages (`CategoryLinks` with `city`), and "By city" (`CityLinks`: the same
  page for Australia and each city, the current one `aria-current`), which
  `/events` and the Australia pages show too, so every city page is linked
  from a crawlable page. **Indexing**: a city page with fewer than 3 upcoming
  events is `noindex, follow` and left out of the sitemap (see "Listing
  pages: the read and indexing"). Before
  `20270105000000_event_listing_fields.sql` the city filter matches nothing,
  so every city page is noindex and unlisted. In the Google tag's allowlist
  (exact paths) and dropped from the cache with the event pages
  (`revalidatePath` on `/{city}` and `/{city}/[category]`).

- **Listing pages: the read and indexing.** The Australia pages
  (`lib/server/listing-pages.ts`) and the city pages
  (`lib/server/city-pages.ts`) work the same way, apart from their threshold
  and what a failed read does:

  | | Australia page (`/art`) | City page (`/melbourne/art`) |
  | --- | --- | --- |
  | Indexed when | at least 1 upcoming event | at least 3 upcoming events (cards: one event's dates count once) |
  | Further page | a live first screen with a `nextCursor` counts as having events | the same: counts as enough, whatever its cards (a page of one city's recurring dates can show fewer than 3 cards with more after; indexing a page of one event's many dates is the lesser mistake) |
  | Below it | `noindex, follow` (`NOINDEX_FOLLOW`), out of the sitemap | the same |
  | **Read fails** | indexed **and kept in the sitemap** | indexable but **left out of the sitemap** until a read says it has enough |

  The read is the page's own first screen: the cached `/events` first page
  for its filters, upcoming only, and its city for a city page
  (`readLiveEventsPage`, `unstable_cache` keyed by category, pricing,
  upcoming-only and the city, `""` for Australia's); demo: the sample events
  that haven't ended, narrowed to the page's (and the city's, from their
  pins). The page body (`components/events/ListingPage.tsx`) and its
  `generateMetadata` share one read per render through React `cache`, each
  module with its own (`readListingFirstScreenOnce` keyed by the listing's
  slug, `readCityFirstScreenOnce` by the city's and the listing's slugs);
  the sitemap (`indexableListingPaths`, `indexableCityPaths`, run alongside
  its database read) reads the same cached copies, so indexing costs no
  read of its own and always matches what's shown. Why the failure rules
  differ: an Australia page is almost never empty, so a passing error should
  never take it out of the index or the sitemap; a city page often is below
  its threshold, so it's listed only on a read that proves it, and leaving
  it out of the sitemap takes nothing out of the index.

- **Retired**: `workshop` and `theatre` (`RETIRED_EVENT_CATEGORIES`). Never
  dropped and no event rewritten. Not offered in any picker, filter, chip or
  search suggestion; an event that has one still shows its label
  ("Workshop", `eventCategoryLabel`) and tint, and its editor shows it as an
  extra chip, chosen, until the organiser picks another
  (`eventCategoryChoices`): once changed it can't be picked again. The API
  still accepts all seven (`lib/server/types.ts`), so saving such an event
  unchanged never fails. `/events?category=workshop` opens unfiltered (the
  page offers no such filter); `GET /api/events?category=workshop` still
  filters.
- **Before the migration runs**: the public filter compares `category::text`,
  so `third-space` finds nothing rather than failing the cast; a write of it
  is refused by the enum (22P02) and answered 400 "That category isn't
  available yet" (`lib/server/route.ts` `isUnknownEventCategory`, reported to
  error tracking).
- **Organiser profile chips** have no Third Spaces item (adding one means
  changing `organisers_profile_tags_check`): an organiser whose reviewed
  categories include it shows "Community" until they choose
  (`tagsForEventCategories`).

