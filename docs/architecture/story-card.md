[Architecture index](README.md)

## Story card

The "I’m going." card a ticket holder posts to an Instagram story or feed
(design: `docs/design/story-card.md`; renderer: `lib/story-card.ts`,
`lib/server/story-card-photo.ts`, `lib/server/story-card-render.tsx`). The
route that serves it is `GET /events/{slug}/story-card?format=story|square`
(`app/events/[slug]/story-card/route.ts` over
`lib/server/handlers/story-card.ts`): a JPEG, 1080 × 1920 (story) or
1080 × 1080 (square). A story also takes
`&template=photo|statement-photo|statement` (the Figma's three templates;
Photo when none is named; a 400 for any other value, a repeat, or a
template on the square). The share screens in `components/share/` use it
(the ticket page's "Share to your story" box, its dialog, and
`/events/{slug}/share`).

- **A page route, not `/api`, and no image extension.** The demo build may
  make no `/api/*` call (`e2e/demo.spec.ts`), and `/events/[slug]/…` follows
  the `.ics` file. The path doesn't end in `.jpg` because the service worker
  keeps same-origin images with an image extension for 7 days
  (`public/sw.js` `routeFor`), which would show a stale tag;
  `tests/service-worker.test.ts` checks the card is bypassed.
- **Public per event** (owner decision, 24 Nov 2026; owner question 46). The
  card shows only what the public event page shows: the title, date and
  time, venue and suburb, the tag ("In 3 days", "Tomorrow", "Tonight",
  "Today", "On now") and the cover photo. Never a price, ticket, QR, order,
  buyer, organiser contact or attendee. Gating it to ticket holders would
  need a credential in an image URL (history, logs, proxies) and lose the
  CDN, and would break the emailed link for guest buyers; anyone can
  screenshot the event page anyway. The handler never reads
  `Authorization` or cookies, so every caller gets the same bytes
  (`tests/server/story-card.test.ts` checks a signed-in caller gets the
  same response; `tests/server/private-gets.test.ts` lists it as public
  on purpose).
- **Visibility.** Live: `findStoryCardEvent` (`lib/server/story-card-data.ts`)
  reads the card's fields, the photo's version (`event_images.updated_at`,
  whole seconds, as its public `?v=`) and focus, under the event page's rule
  (`slug = $1 and status = 'published'`: the unique index on `events.slug`;
  a slug that isn't one is refused without a query). No bytes. An event
  that has ended (`ends_at`, or the start when there's none) has no card.
  Demo (no Supabase): the sample events (`getEventBySlug`) with their
  `public/events/` photos (`readDemoPhoto`), drawn at the demo clock
  (`demoCardNow`: 3 days before the start, since most samples are past).
- **Answers.**

  | Status | When | Cache-Control |
  | --- | --- | --- |
  | 200 `image/jpeg` | published, not ended | `public, max-age=0, s-maxage={N}` (below), `ETag` |
  | 304 | `If-None-Match` names the current version (a list, weak tags and `*` included) | the same headers as the 200 |
  | 400 `{error, fieldErrors.format}` | `format` missing, repeated or not `story`/`square`, or **any other query parameter**, as the handler sees the query: after Next's normalisation (below), so `?x=1` is refused but other spellings of the canonical URL get the card. Checked before any read | `private, no-store` |
  | 404 `{error: "Event not found."}` | malformed or unknown slug; draft, in review, rejected, unpublished; ended. One body for all | `private, no-store` |
  | 429 | more than 20 draws in 10 minutes from this client (`STORY_CARD_RATE_LIMIT`, bucket `story_cards`), `Retry-After: 600` | `private, no-store` |
  | 503 | this instance's render slots are full (2 drawing, 6 waiting: `STORY_CARD_RENDER_SLOTS`), `Retry-After: 30` | `private, no-store` |
  | 500 | the drawing failed (logged with the redacted message only) | `private, no-store` |

  A 200 also has `Content-Disposition: inline;
  filename="sheltuh-{slug}-{format}.jpg"`, `X-Content-Type-Options:
  nosniff` and `X-Robots-Tag: noindex` (a card is for sharing, not image
  search). The handler sets no `Vary`; Next adds `vary: rsc,
  next-router-state-tree, next-router-prefetch, next-router-segment-prefetch`
  (seen on `next start`; headers browsers don't send for an image), and
  what Vercel sends is checked on the first deploy (`docs/DEPLOYMENT.md`,
  "Story card"). Next answers `HEAD` with the `GET` handler, so a `HEAD` is a draw
  too (rate-limited the same).
- **The CDN window, N** (`storyCardFreshSeconds`, `lib/story-card.ts`): the
  smallest of an hour, the time to the next midnight in the **event's**
  zone (when "In 3 days" becomes "In 2 days"), to the start and to the end
  (when "Today" becomes "On now", and when the card is gone), less the time
  the drawing took, and at least 1 second. So a shared copy never shows a
  tag past its change, and a takedown or an admin's edit stops being served
  within an hour. `max-age=0`: a browser asks again each time (the CDN
  answers with a 304 while its copy is fresh). No `stale-while-revalidate`,
  which could serve yesterday's tag.
- **The version (the ETag)** is `storyCardVersion`: a hash of the renderer
  version (`STORY_CARD_RENDERER_VERSION`, bumped with any design change),
  the format, the title, the date line, the place, the tag, the photo's
  version and its focus. Not `events.updated_at`, which changes for things
  the card doesn't show. The 304 is decided after the visibility read and
  before anything else: no photo is read, no rate-limit hit is taken and
  nothing is drawn.
- **A draw** takes a render slot first (`inStoryCardSlot`; a 503 when they're
  full, before any database work beyond the visibility read), then, inside
  it: one hit on the client's limit (`takeClientLimit`: a keyed hash
  of the IP, `private.client_rate_limits`, no migration; it fails open
  without `STRIPE_WEBHOOK_SECRET` or a client IP, like the other per-client
  limits), the photo's bytes (`findPublicEventCover`, the same
  published rule; if the event was unpublished in between, a 404 rather than
  a card without its photo), and `drawStoryCard` (the
  photo work in sharp with the upload's 24-megapixel cap and encode timeout,
  Satori, then a JPEG). A photo that can't be decoded gives the no-photo
  card. The demo has no rate limit (no database); the slots still apply.
- **What the handler sees of the URL.** Next normalises the request URL
  before the route handler runs (`normalizeCdnUrl` in
  `next/dist/server/server-utils.js`): the query is parsed and re-formatted,
  so percent-escapes are decoded, an empty trailing `&` disappears and
  Next's own `nxtP…` keys are dropped; the slug parameter arrives decoded
  too. So `?format=story&`, `?f%6Frmat=st%6Fry`, `?format=story&nxtPa=1` and
  `/events/%6Eeon-static/story-card?format=story` all reach the handler as
  the canonical URL and get the card, while each is a separate CDN key. The
  strict query refuses genuinely different parameters (`?x=1`, a second
  `format`), not every spelling of the same ones. See the accepted risk
  below; there's no server-side cache of drawn cards.
- **No network at render time.** next/og fetches a fallback face from
  Google Fonts, or an emoji from a CDN, for any character its fonts lack.
  Every string is fitted to the card's fonts first (`fitToStoryCardFont`:
  emoji and other scripts dropped, accents the fonts lack taken off; an empty
  title becomes the venue's name, then "Event"), and
  `tests/server/story-card-render.test.ts` checks the coverage table against
  the font files.
- **Files on disk.** The renderer reads its four TTFs (`app/fonts/og/`), and
  the demo the sample photo the event names (a dynamic path, which the
  build's file tracing can't follow). `next.config.ts`
  `outputFileTracingIncludes` adds both to the route's function bundle on
  Vercel (`tests/next-config.test.ts` pins it); `npm run build` lists them in
  `.next/server/app/events/[slug]/story-card/route.js.nft.json`. The route
  runs on the Node runtime (the default; sharp and `fs` need it), never edge.

### The share prompt after buying

As soon as an order is confirmed, its page (`/checkout/success`) opens on
the share prompt (`components/share/BookedSharePrompt.tsx`), in two moments:

1. **"You’re in."**: the event, its date and "Ticket sent to {email}". It
   moves on by itself after about 1.8 seconds (`YOURE_IN_MS`), or at once with
   a tap, Enter or Escape. With reduced motion it doesn't animate. The rest of
   a double tap, or a finger held across the change, presses nothing on what
   follows (`SETTLE_MS`).
2. **"Share that you’re going."**: the event's story card inside a plain story
   screen (`StoryFrame`: progress bars, "Your story", a message box; no app's
   name or logo), Share to story, the email line again, and "View your
   ticket", which leaves the ticket focused (✕ and Escape too). The frame is
   drawn on our page only: the file shared is the card alone.

On a phone or tablet the card is downloaded from the first moment on, so the
tap opens the share sheet at once (iOS Safari refuses one asked for after a
slow download), with "Choose Instagram, then Story." under the button, since a
website can't open Instagram with a picture; where a file can't be shared, the
image is saved and the event link copied, without that line. With a mouse: Download image, Copy event link and the QR of
`/events/{slug}/share`.

- **Who sees it.** Only the tab that checked the order out, once per order.
  `lib/share-prompt.ts` notes the order (a short fingerprint in
  `sessionStorage`, never the id) when checkout starts (`TicketSelector`,
  `SeatPicker`), when Stripe's form opens (`CheckoutPayment`) and when a
  guest confirms free tickets (`FreeOrderConfirm`); `CheckoutConfirmation`
  takes the note once the order is `paid`. The ticket opened from its email
  or My tickets, maybe at the door, goes straight to the QR code. Without
  storage, a full page load loses the note: no prompt, and the ticket page's
  own box still offers the share.
- **When not.** An order that's pending, failed or refunded, an event no
  longer listed or already ended (`orderShareEvent`, the ticket page box's
  rule too), or a `?send=` link. The demo has no orders, so no prompt.
- **What's shared** is the public card and the event's public link, as
  everywhere else: no ticket code, order, name or email.
- **Sharing only.** Who's Going is on the ticket page the prompt leaves: see
  "Straight after buying" under "Who's Going".

Tests: `tests/share-prompt.test.ts`, `tests/BookedSharePrompt.test.tsx`,
`e2e/share-after-buying.spec.ts`.

### Accepted risks (story card)

- **Anyone with an event's link can make its card.** It holds only public
  fields; the owner chose this over a gated card (question 46). The share
  page that links it will be noindex and not linked from the event page.
- **Takedowns lag by up to an hour.** An unpublished event's or an edited
  event's card can still be served from the CDN until N runs out (an hour at
  most; "CDN windows"). A card someone already saved or posted can't be
  recalled. For one that can't wait, purge the CDN from Vercel's dashboard.
- **Render cost under abuse.** One draw is about a second of CPU. The
  per-client limit and the per-instance slots bound one client and one
  instance, but each CDN region misses separately and a distributed client
  beats a per-IP limit; new instances cost money rather than fail. The
  escalation is a Vercel firewall rule on the path (`docs/DEPLOYMENT.md`,
  "Story card", optional). The query is strict, but only as Next hands it
  over: other spellings of the canonical URL (an escaped letter, a trailing
  `&`, a `nxtP…` key, an escaped slug) are separate CDN keys that each draw
  once more. More keys means more draws, still capped by the per-client
  limit and the per-instance slots; a flood refused because the slots are
  full costs only the visibility read each.
- **A 304 stored by the CDN** (needs verification, as for images): the 304
  carries the 200's `public` header. If Vercel stored a 304 answered to a
  conditional request on a miss, everyone would get an empty card for up to
  N. Checked on the first deploy (`docs/DEPLOYMENT.md`, "Story card").
- **Fails open** without `STRIPE_WEBHOOK_SECRET` or a client IP header (as
  every per-client limit): the slots still bound each instance.
- **The photo can change between the two reads** (only an admin can replace
  a published event's photo): that card's bytes are newer than its ETag for
  one CDN window. Harmless: the next draw has the new version.
- **A glyph the coverage table wrongly claims** would make next/og fetch from
  Google Fonts at render time (with only the card's public text). The table
  is checked against the files in tests.
- **Demo deployments** have no rate limit (no database), only the slots.

