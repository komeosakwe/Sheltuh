[Architecture index](README.md)

## Event photo sizes

Cards, the feed, the event page and the app used to download every
organiser photo as stored (up to 2 MB; typically a 1600 px JPEG of
200 to 550 KB from the browser's downsizer, `lib/image.ts`). Each photo now
also has WebP copies at fixed widths, made on the server when it's
uploaded, and every surface asks for the copy its box needs
(`lib/event-photo-sizes.ts`, `lib/server/event-image.ts`,
`lib/server/event-image-sizes.ts`,
`supabase/migrations/20261221000300_event_image_sizes.sql`; tests
`tests/server/event-image-sizes.test.ts`,
`tests/server/event-image-sizes-backfill.test.ts`,
`tests/event-photo-sizes.test.ts`, `e2e/event-photo-sizes.spec.ts`).

- **The copies.** 320, 640, 1280 and 1920 px wide (`EVENT_PHOTO_WIDTHS`),
  WebP at quality 80, scaled down to fit inside the width by twice the
  width (`EVENT_IMAGE_SIZE_MAX_ASPECT`, so a very tall image can't make a
  copy of many megapixels), keeping the photo's shape (never enlarged: a
  photo smaller than the box is that copy at its own size), sRGB,
  transparency kept, first frame only, no metadata (sharp writes none).
  Made from the stored photo (`encodeEventImageUpload`: the upload's
  re-encode, then its copies, in the same decode slot; the stored photo is
  decoded once, into the widest copy's box, and each copy is scaled from
  that, one after another). The stored photo itself is unchanged (its own format, size and
  `?v=`), and so is the EXIF strip: copies are made from the stripped
  photo, with the EXIF orientation applied again for rows stored before
  re-encoding.
- **Storage.** `private.event_image_sizes`, one row per photo and width,
  recording the photo version it was made from (`source_updated_at`).
  Both photo writers (`PUT /events/{id}/image`, `PUT /admin/events/{id}/image`)
  write the photo as before, then its copies in a statement of their own
  (`storeEventImageSizes`): only while the stored bytes are still the ones
  the copies were made from (SHA-256 of `event_images.data`), with the image
  row held `for share`. That conflicts with a replacement's
  `for no key update` and a deletion's `for update` (key share, the foreign
  key's own lock, wouldn't conflict with a replacement): a replacement or
  removal under way makes the copy writer wait, re-check the row at its
  newest version and write nothing (the hash no longer matches), and one
  arriving while copies are being written waits for them, so old copies
  never land after the new photo's. No deadlock: photo writers take the
  event row, then the image row, then (a deletion's cascade) the copies;
  the copy writer takes no event row, and the image row before any copy,
  upserting copies smallest width first. **Best effort**: if the copies can't be made or
  saved, the upload still succeeds (a warning is logged with no ids or
  image data) and the photo is served at every size until the backfill
  makes them. A separate table rather than columns, so writing copies fires
  no `event_images_touch_event` (no new event version, no stale admin
  editor) and no existing writer or function changed.
- **Serving.** `GET /api/events/{id}/image?v={version}&w={width}`: the same
  handler, query and access rule as the photo (public once published;
  before that the owner or an admin with a token, `private, no-store`, 404
  to anyone else, a matching ETag included). A copy is served only when its
  `source_updated_at` equals the photo's `updated_at`. **Made on demand**:
  a photo with no current copy at the width asked for (one stored before
  copies were made, or replaced by something that makes none: the previous
  app, `scripts/backfill-event-image-metadata.ts`) has all four made on
  that first request, from the stored bytes the read already holds, with
  the upload's own encoder (`encodeSizes`: the same loader check, pixel
  limit, timeout and output), after the access check, and stored with
  `storeEventImageSizes` (`makeEventImageSizeOnDemand`,
  `lib/server/event-image-sizes.ts`); the answer is the copy. So no page
  depends on the backfill, and a phone never downloads the full-size photo.
  The cost is one decode and four small encodes of CPU on the first request
  for a photo, never again. Bounded: only the four fixed widths; slots of
  their own (`EVENT_IMAGE_ON_DEMAND_CONCURRENCY`, apart from the uploads');
  requests for the same photo share one encode; a photo that can't have
  copies (animated, or it doesn't decode) is remembered for an hour per
  instance. Where no copy can be made (those photos, or the on-demand queue
  full right now) the photo as stored stands in, with its own type, ETag
  and hour (`EVENT_IMAGE_CACHE`), so a sized URL always works. A copy at the current `v`:
  `public, max-age=86400, s-maxage=3600` (`EVENT_IMAGE_SIZED_CACHE`), ETag
  `"<version>-w<width>"`, 304 on a match (an owner's or admin's 304 on an
  unpublished event's copy stays `private, no-store`). Any other `v` is a 307
  to the current one, `w` kept, as for the photo. The URL without `w` is
  unchanged. Extra event photos have no copies: they're served as stored.
- **Why a day in the browser and an hour at the CDN (owner's manager
  decision, not a year or `immutable`).** A copy at a URL never changes (a
  new photo is a new `v`), so a day spares repeat views the download, and
  after it a browser revalidates for a 304 without the bytes. The CDN keeps
  it an hour, as the photo itself, so an unpublish or takedown stops it
  being served to new visitors within about an hour without a purge, and a
  browser that already has it stops showing it within a day: the takedown
  ends everywhere within a day ("CDN windows").
- **Versions are whole seconds.** An admin's replacement (the only way a
  published photo changes) moves `updated_at` on by at least a second
  (`20261221000400_admin_event_image_version.sql`), as the metadata
  backfill does, so two replacements never share a `v` and a browser can't
  keep a copy of the first under the second's URL.
- **The web.** `responsivePhoto` (`lib/responsive-image.ts`) turns an
  organiser photo's `imageUrl` into `src` (the 1280 copy) plus a `srcset`
  of the four copies, with the box's `sizes`, wherever `EventArt` or the
  dashboard card is given `sizes` (cards, the feed, the home banner, the
  event page, tickets, map pins and rows, swipe screens). Without `sizes`
  (the editor's preview, the focus control) the photo is used as stored. A
  clip's poster uses the 1280 copy. Stock photos keep going through Next's
  optimizer; organiser photos never do (next.config.ts). The link-preview
  card and wallet passes still read the stored photo from the database
  (they render their own images server-side).
- **Measured** (local, `e2e/event-photo-sizes.spec.ts`, a 1600 × 1068
  upload with a phone's grain, 377 KB as stored; the copies 12, 37, 142
  and 242 KB): the home at 1280 × 800, 1x: 13 photos, 4,906 KB as stored,
  490 KB as copies; at 390 × 844, 3x: 7 photos, 2,642 KB, 1,291 KB (the
  banner takes the 1920 copy); the event page, either: 377 KB, 142 KB.
- **The cost.** About as much again as the photo in database storage
  (roughly 300 to 450 KB of copies for a typical upload), and about half a
  second more CPU per upload. No new service, secret or vendor.
- **Vercel Image Optimization instead** (not used): Next's optimizer on
  `/api/events/{id}/image` would resize per request and cache per width
  without the copies' storage, but it's billed per transformation and per
  cache read and write on top of bandwidth (check Vercel's current pricing),
  it would need the API route opened to the optimizer (query strings
  included), and above all its cached copy can't be taken down: a failed
  revalidation keeps serving the previous entry, so an unpublished event's
  photo would outlive its hour with no end (next.config.ts). Copies made at
  upload cost a little storage, have no per-request charge, and keep the
  photo's own access rule and CDN hour. Revisit (with Supabase Storage and
  its image transformations, or a CDN) if storage grows past the plan.
- **Backfill.** Optional since copies are made on demand: it only saves each
  old photo's first visitor the wait. Photos stored before this have no
  copies until one is asked for, or the owner runs
  `scripts/backfill-event-image-sizes.ts` (runbook: `docs/supabase-setup.md`,
  "Event photo sizes"). Dry run by default; `--apply` writes each photo's
  copies with `storeEventImageSizes`, one statement per photo, skipping a
  photo replaced meanwhile; never touches the photo, its version or the
  event's. Idempotent: a photo whose four copies are current isn't read
  again. Animated photos (only rows stored before re-encoding) are left
  without copies.

### The app's contract (sized event photos)

For the native app (`mobile/`), which today loads `imageUrl` as it is:

- **URL.** Every event shape's `imageUrl` stays
  `/api/events/{eventId}/image?v={version}` (absent: no photo). Append
  `&w={width}`, with `width` one of `320`, `640`, `1280`, `1920`, to get
  that copy. Any other `w` (another number, `0640`, `640px`) is a 400; don't
  build one. `lib/event-photo-sizes.ts` (import-free, browser- and
  React-Native-safe) has `EVENT_PHOTO_WIDTHS`, `eventPhotoUrl(imageUrl,
  width)` and `isEventPhotoUrl`; to share it, add it to
  `mobile/shared-modules.json` and `mobile/src/shared/index.ts`. Only
  append to an `imageUrl` that `isEventPhotoUrl` accepts; pass any other
  URL through unchanged.
- **Which width.** The smallest copy at least as wide as the box in pixels
  (points times the screen scale): rows and thumbnails (up to about 100
  points) 320; a phone's card or the feed's 2:1 image 1280 at 3x, 640 at
  1x to 2x on narrow boxes; the event page's photo 1280 (a tablet's full
  width 1920). expo-image can choose for you: give `source` an array of
  the four, `[{ uri, width: 320 }, { uri, width: 640 }, …]`, and it loads
  the best fit for the view's size. A copy is never wider than the photo,
  so the width you asked for is a maximum, not a promise: read the loaded
  image's own size (`onLoad`'s `source.width` / `height`, as `EventImage`
  does for its portrait check) rather than assuming it.
- **What comes back.** `image/webp` (supported by expo-image on iOS and
  Android), or, for a photo whose copies don't exist yet, the photo as
  stored (`image/jpeg`, `image/png` or `image/webp`), so always decode by
  the content, not the URL. Same access rule as the photo: a published
  event's is public; a draft's needs the owner's or an admin's bearer token
  and is never cached.
- **Caching.** A sized URL at the current `v` is cacheable for a day
  (`public, max-age=86400`, ETag for a 304 after that) and its bytes never
  change; a new photo arrives as a new `imageUrl` (a new `v`). The day is
  the takedown bound: an unpublished or taken-down event's photo must stop
  showing within a day. expo-image's `cachePolicy="disk"` keeps a file by
  URL whatever the HTTP headers say, which is fine only because the app
  shows a photo just for an `imageUrl` the API has given it in a current
  response (a taken-down event isn't in any): don't keep event lists or
  their `imageUrl`s offline, or prefetch photos, for longer than a day, and
  if they ever are, drop those files from the disk cache
  (`Image.clearDiskCache()` or per key) when the event is no longer
  returned. The URL without `w` (what older app versions use) is
  unchanged: the photo as stored, cached an hour.

