[Architecture index](README.md)

## Organiser profiles

"Who posted this event" (`lib/server/handlers/public-organisers.ts`,
`lib/server/organiser-input.ts`).

- **Social links are handles, never URLs.** Instagram and TikTok
  `[A-Za-z0-9._]{1,30}`, Facebook page `[A-Za-z0-9.]{5,50}`, X
  `[A-Za-z0-9_]{1,15}`, each with at least one letter or digit. The API trims
  them and strips one leading `@` (anything else invalid is a 400); the same
  patterns are check constraints. The public profile builds the `https://`
  URLs itself, so a link can only point at the network it names. The website
  is the one free URL, stored as typed. A new value must start with
  `https://` and can't carry a username or password (`https://bank.example@evil.example`),
  whitespace, control or invisible characters (NUL included) or backslashes
  (400). An `http://` address stored before this rule is kept when it's sent
  back unchanged, so a client sending the whole record doesn't fail; changing
  it needs `https://`. The database still allows http(s) (check constraint).
- **Spotify, SoundCloud, YouTube and LinkedIn**
  (`20261121000000_organiser_more_socials.sql`, `lib/api/social-profiles.ts`):
  the same rule, but what's stored is a small validated value, because a
  username alone doesn't say which page it is. Each column is a check
  constraint (the API reads the same patterns); the server builds the URL.

  | Field (column) | Stored | Link |
  | --- | --- | --- |
  | `spotifyPath` (`spotify_path`) | `artist/<22 letters/digits>`, `show/<22 letters/digits>` (a podcast) or `user/<1-64 of letters, digits . _ ->`, the first a letter or digit | `https://open.spotify.com/<value>` |
  | `soundcloudHandle` (`soundcloud_handle`) | the name, 1-40 of letters, digits, `_`, `-`, at least one letter or digit, and not one of SoundCloud's own pages (`discover`, `stream`, ...) | `https://soundcloud.com/<value>` |
  | `youtubeChannel` (`youtube_channel`) | `@<3-30 of letters, digits . _ ->` (the first a letter or digit), or `channel/UC<22 of letters, digits, _ ->` | `https://www.youtube.com/<value>` |
  | `linkedinPath` (`linkedin_path`) | `in/<slug>` or `company/<slug>`, the slug 3-100 of letters, digits and `-`, the first a letter or digit | `https://www.linkedin.com/<value>` |

  **Accepted input** (anything else is a 400 on that field, nothing saved):
  the stored form itself; a pasted `http(s)` link on that network's own
  site (`open.spotify.com` with an optional `intl-xx/` first, `soundcloud.com`,
  `youtube.com`, `<cc>.linkedin.com`; `www.`/`m.` accepted; query string,
  fragment, trailing slash and anything after the profile part such as
  `/videos` or `/about` are dropped; never a username, password or port, a
  look-alike host, a short-link host or a page that isn't a profile); a
  `spotify:artist:<id>` URI; for SoundCloud and YouTube a bare name, with or
  without `@` (YouTube stores `@name`). A Spotify or LinkedIn kind is
  lower-cased; a bare Spotify id is refused (it could be an artist or a show),
  as are YouTube `/c/` and `/user/` and `youtu.be` links. Instagram, TikTok,
  Facebook and X are unchanged: handle only, pasted URLs a 400 server-side
  (the profile forms cut a pasted link down first). Absent keeps the stored
  value, null or blank clears it, as for the other handles; applications,
  admin-created organisers and organiser invites take them too, and an
  approved organiser's edits are logged with old and new values like the
  others. The Host card on an event page links the same URLs.
- **Bio** (`description`, at most 2000 characters, counted like the
  database): cleaned like a message (`parseMessageText`): control, invisible
  and text-direction characters are a 400 (never a database error), line
  endings, trailing spaces and runs of blank lines are normalised, and stacked
  combining marks are refused. Links are allowed.
- **Editing**: `PATCH /organisers/me` by an approved organiser changes only
  the fields sent (`description`, `websiteUrl`, the handles; null or blank
  clears one) with no new review and no status change. `displayName`,
  `contactEmail` and `categories` were reviewed, so they may be sent back
  unchanged but not changed (400). A rejected applicant's PATCH is still the
  full resubmission; handles it doesn't send are kept.
- **Compensating controls for unreviewed edits.** Every edit that changes
  something is appended, with old and new values, to
  `private.organiser_profile_edits` in the same transaction
  (`edit_organiser_profile`), and the admin organiser queue shows each
  organiser's newest 20 entries with their social handles. An admin who finds
  something wrong takes the organiser down:
  `POST /admin/organisers/{id}/suspend {reason}` (`suspend_organiser`).
- **Takedown.** The organiser becomes `rejected` with the reason, which they
  see as a reviewer note, like a rejection. Their public profile is a 404, and
  they lose every organiser route (events, payouts, analytics). Their
  **published events are unpublished** (back to draft), so they leave the
  feed, their pages and Who's Going are 404, and checkout refuses them. Events
  **waiting for review are rejected** with the reason, and approving an event
  now also requires its organiser to be approved (409 otherwise). The
  organiser row is share-locked before the event, so an approval racing a
  takedown can't publish an event for a suspended organiser. Drafts, earlier
  rejected events, orders and tickets are untouched: **nothing is deleted**,
  and paid tickets stay valid. Refunding them is a separate, manual decision
  in Stripe. A payment already under way for an unpublished event is refused
  and refunded by `fulfil_order`, as for any unpublished event, and a pending
  free-ticket link fails at confirmation. Events stay where they are when the
  organiser is reinstated (they reapply, and an admin approves them). Each
  event goes through review again. The takedown stays on the organiser's log,
  so the admin reviewing that reapplication sees it.
- **Privacy.** Once approved, the bio, website and social handles are public
  (the profile page and the event pages that link to it), and the edit log
  keeps earlier versions for admins. The Privacy Policy and Organiser
  Agreement must say so before launch.
- **Recommended future work, not built:** email the organiser when their
  profile changes (so a hijacked account's edits are noticed), and an alert
  to admins on edits to recently approved organisers.
- **Featured video.** One YouTube or Vimeo video, given as a pasted link
  (`featuredVideoUrl`) on the application (reviewed with it) or an approved
  organiser's profile edit (no review, logged with old and new value, like
  the bio). Only exactly `youtube.com/watch?v={id}` (also `www.`, `m.`),
  `youtu.be/{id}`, `youtube.com/shorts/{id}` (11 characters of
  `[A-Za-z0-9_-]`) and `vimeo.com/{digits}` (1–12) are accepted, with http(s)
  or no scheme, no credentials or port (`lib/api/featured-video.ts`; anything
  else is a 400 on `featuredVideoUrl`). Only the provider and id are stored
  (a check constraint repeats the rules); the page builds the
  privacy-enhanced player (`youtube-nocookie.com`, Vimeo `dnt=1`) and loads it
  only when the visitor presses play. Admins remove it with a reason
  (`POST /admin/organisers/{id}/remove-video`), logged as a `profile_edit` by
  the Sheltüh team (`byStaff`).
- **Logo** (`lib/server/handlers/organiser-logos.ts`, `lib/server/organiser-logo.ts`,
  `supabase/migrations/20261105000000_organiser_logos.sql`). An approved
  organiser uploads one (`PUT /organisers/me/logo`, the raw bytes; 403 for
  anyone else, before the body is read), with no review, like the bio: the
  change is logged with old and new version (never the image) and shows on
  the admin queue. The rules are the member photo's (see "Member profiles"):
  JPEG, PNG or WebP sniffed from the bytes (400 on `logo` otherwise,
  polyglots included), at most 2 MB (the event photo's limit, which the
  browser's downsizer aims under; 413), 24 megapixels, first frame, decoded
  once in the same per-instance slots (503 when full), 20 uploads a day per
  account (429, bucket `organiser_logo_uploads`). A logo isn't cropped: the
  whole image is fitted into a 512 px square on white, transparency
  flattened onto white, plus a 96 px thumbnail, with no metadata. The
  organiser row is locked and re-checked in the write, so a takedown during
  the upload is a 409 and nothing is written.
  **Serving**: `GET /organisers/{id}/logo[?size=thumb]` is public while the
  organiser is approved. URLs carry `?v={version}`: at the current version
  the logo is shared at the CDN, `public, max-age=3600, s-maxage=3600` (not
  `immutable`, so a takedown stops being served within about an hour); any
  other `v`, or none, still gets the current logo but `private,
  max-age=3600`, never shared. ETag `"<version>-<f|t>"` and 304, with the
  same cache header as the 200 (If-None-Match as the event image's: a list,
  weak tags and `*`, via `lib/server/if-none-match.ts`, only after the access
  check). Otherwise only an
  admin or the owner with a bearer token, `private, no-store`; anyone else
  (no token included) gets the same 404 as an unknown organiser, and a
  non-uuid id is a 404 without a query. The image is only read from the
  database when the client doesn't already have that version.
  **In payloads**: `logoUrl` on the organiser's own record (and the admin
  queue) and the public profile; `organiserLogoThumbUrl` on every event
  (public shapes included) while the organiser is approved. Absent with no
  logo.
  **Moderation**: admins add one for an approved organiser that has none
  (`POST /admin/organisers/{id}/logo`), and remove it with a reason
  (`POST /admin/organisers/{id}/remove-logo`), logged as the Sheltüh team's
  edit; a takedown hides it (the route needs approved). The organiser can
  delete it at any time, also when suspended (`DELETE /organisers/me/logo`,
  idempotent). **Privacy**: a logo is business content, public once
  approved; the Organiser Agreement should say uploads are public and kept
  until removed (deleted with the organiser).
  **Required to publish** since 21 Dec 2026 (see "Publishing events", "A
  profile picture first"); the field says "Profile picture or logo
  (required)".
  **UI**: the organiser picks it on Dashboard → Public profile
  (`components/dashboard/OrganiserLogoField.tsx`, approved only; shrunk in
  the browser by `lib/image.ts` first, saved at once); the event page shows
  the thumbnail in the organiser's avatar square and the profile shows the
  logo beside the name (`components/organisers/OrganiserLogo.tsx`: initials,
  or nothing on the profile, when there's none or it fails to load); the
  admin queue shows it with "Remove logo…". The demo has no logos.
- **Cover** (`lib/server/handlers/organiser-covers.ts`, `lib/server/organiser-cover.ts`,
  `supabase/migrations/20261128000000_organiser_covers.sql`): the wide banner
  at the top of the public profile, built exactly like the logo (upload,
  log, serving, moderation, privacy) with these differences. At most 4 MB
  (413; under Vercel's ~4.5 MB request body limit; `proxy.ts` doesn't match
  these routes), 20 uploads a day (bucket `organiser_cover_uploads`, separate
  from the logo's), errors on `cover`. The upload is decoded once (the shared
  `decoder` and decode slots in `lib/server/avatar.ts`), centre-cropped to
  fill 7:2 at 2240 × 640 (a smaller upload is enlarged; the dashboard warns
  when it's narrow), transparency flattened onto white, converted to sRGB
  raw pixels, then encoded twice: 2240 × 640 (≤ 1 MB) and 1120 × 320
  (`small`, ≤ 256 KB), each stepping WebP quality 82 → 70 → 55 → 40 until it
  fits (a 400 on `cover` if even 40 doesn't; even pure noise, the worst
  case, fits by 70: measured with sharp 0.35, it already fits at 82, at
  about 97% of the 1 MB bound; `tests/server/organiser-covers.test.ts`
  checks both the steps and the claim).
  **Serving**: `GET /organisers/{id}/cover[?size=small]`, the logo's cache
  rules and windows (ETag `"<version>-<l|s>"`). **In payloads**: `coverUrl`
  and `coverSmallUrl` on the organiser's own record, the admin queue and the
  public profile, absent with no cover (not on events). **Moderation**:
  `POST /admin/organisers/{id}/remove-cover` with a reason; `DELETE
  /organisers/me/cover` at any status. Only the organiser's own account
  uploads one, or an admin (below).
- **Banner library** (`lib/server/handlers/cover-library.ts`,
  `supabase/migrations/20270103000000_cover_library.sql`, `/admin/banners`):
  default banners (covers) admins upload for hosts to pick from (owner,
  30 Dec 2026). Each is re-encoded exactly as a host's cover, and needs a
  name (1-60, shown to hosts under it) and alt text (1-200). Admins add (at
  most 24; uploads share the `admin_cover_uploads` bucket, 200 a day), rename,
  reorder, hide and delete them. **Copy-on-pick**: picking one copies its
  bytes into the host's `organiser_covers` row and records
  `library_cover_id`, so serving, caching, moderation and the public profile
  don't change, and hiding or deleting a banner never changes a host's page
  (they keep it until they choose another; the admin list says how many use
  each). Chosen over a reference to the library because a delete must never
  break a live page, and over blocking deletes because an admin should
  always be able to stop offering one; the cost is up to 1.25 MB per host
  using one. A host's own upload clears `library_cover_id`. **Hosts**: the
  cover field in the profile editor lists the visible banners under the
  upload (`GET /organisers/me/cover-choices`) and says which is theirs; it
  isn't shown when there are none. A pick is `PUT
  /organisers/me/cover/library` (approved only, 30 a day, bucket
  `organiser_cover_picks`; a hidden or deleted banner is a 404). **Admins
  change any approved host's banner** from the organiser queue ("Add banner…"
  / "Change banner…"): a library banner (hidden ones too) or an upload,
  replacing theirs, logged as the Sheltüh team's edit; removal stays
  "Remove cover…" with a reason. **Images**: `GET
  /cover-library/{id}/image[?size=small]`, public while visible with a
  cover's cache rules, admin-only (bearer token, `no-store`) while hidden, 404
  otherwise. **Before the migration** the library reads empty (`setUp:
  false`: `/admin/banners` says it isn't set up, hosts see no picker) and every
  write is a 503 `code: "cover_library_unavailable"`. The demo has no library.
  No artwork ships with the code: admins upload the supplied artwork.
- **Categories** (profile chips; `lib/api/organiser-tags.ts`,
  `lib/server/handlers/organiser-tags.ts`,
  `supabase/migrations/20261128000100_organiser_tags.sql`). Not the reviewed
  `categories` (event categories, offered as in "Event categories" below, chosen in the application and fixed at
  approval): an approved organiser chooses up to 5 chips from a list of 18
  (`ORGANISER_TAGS`: live music, DJ & club nights, festivals, art,
  exhibitions, theatre, comedy, dance, film, fashion, photography, design,
  poetry & spoken word, workshops, pop-ups & markets, food & drink, wellness,
  community), up to 2 of them in their own words, with no review.
  `PUT /organisers/me/tags {profileTags, customTags}` sends the whole set
  (both required, `[]` for none): list items are deduplicated and sorted
  into list order; own words are cleaned (NFC, any run of spaces one space,
  trimmed) and checked by `parseCustomTag`, which the dashboard runs too:
  letters of any script, digits (`\p{Nd}`, at most 4, so no phone
  numbers), single spaces and `& ' ’ -`, combining marks only on a letter
  and at most 2 in a row, 2–24 characters with at least one letter; no
  control, invisible or other default-ignorable characters (as display
  names: `\p{Default_Ignorable_Code_Point}`, the Hangul fillers included),
  emoji, variation selectors, enclosing marks or combining marks for symbols
  (U+20D0–20FF: the keycap and VS16 tricks), nothing a link or handle needs
  (`. : / \ @ #` in any width), no word mixing Latin, Cyrillic and Greek
  letters, no repeat of another own word or a list label (compared folded:
  case, accents, compatibility forms, punctuation), and no claim word
  (`CLAIM_WORDS`: official, verified, certified, accredited, endorsed,
  approved, authorised, sponsored, promoted, featured, partner, Sheltüh,
  admin, moderator, trending, sold out, staff pick, editor's pick/choice, top
  rated), compared on the display names' lookalike skeleton
  (`lib/lookalikes.ts`: case, accents, compatibility forms, Cyrillic/Greek
  lookalikes, i/l/1 → l, 0 → o, rn → m: "OfficiaI", "Appr0ved"), as whole
  words, squashed across spaces or punctuation ("soldout", "o f f i c i a
  l") and split at a change of case ("OfficialVenue"); "sheltuh" is refused
  anywhere ("TeamSheltuh"). 400 with `fieldErrors` on `profileTags`,
  `customTags` or `customTags.<i>` (and on `profileTags` or `customTags` if
  the database's checks ever refuse what the API let through, rather than a
  500); 403 not approved (before the body is read); 409 if the status
  changed before the write. Every change is logged with old and new
  values (`profileTags`, `customTags`); an admin clears the own words with a
  reason (`POST /admin/organisers/{id}/remove-tags`, `byStaff`). The
  database re-checks the slugs, counts and a structural deny-list (see
  "Tables"). Until the organiser chooses (`profileTags` null on their
  record), the public profile shows their reviewed event categories mapped
  to the list (`tagsForEventCategories`: workshop → workshops, pop-up →
  pop-ups & markets, the rest by name); an empty choice shows none. Own
  words are only ever rendered as text, never in a link. **Accepted risk**:
  the lookalike skeleton is a hand-picked subset of Unicode's confusables,
  and a claim made in other words or another language gets past the list;
  the log, admin removal and takedown are the controls. A claim word run
  together with a change of case is refused even where it reads as one word
  ("UnOfficial"). No rate limit on saves (each is
  one logged row; the admin queue shows the newest 20 entries).
- **Host card on the event page** (`GET /events/slug/{slug}` only): the
  public event carries `organiserWebsiteUrl`, `organiserSocialLinks` (the
  same server-built URLs as the profile's `socialLinks`, only when at least
  one is set) and `organiserBio` (an excerpt: the bio's formatting markers
  removed (`plainText`, see "Formatted text"), then whitespace collapsed to
  single spaces, at most 280 characters, cut at a word with a trailing "…"), each
  only when the organiser is approved and has set it (the rule of
  `findPublicOrganiserRow`; for any other status they're absent, as is
  `organiserLogoThumbUrl`). They come from the join the event read already
  does (`EVENT_DETAIL_SELECT`, one query), and not from the feed, the
  organiser profile's lists, favourites, trending or follows, which use
  `toPublicEventFromRow` without them.
- **Public profile** (`GET /organisers/{id}/profile`, the segment the id or
  the organiser's address, see "Organiser addresses"): only approved
  organisers. Only `organiserId`, `slug` (their address; absent before its
  migration), `displayName`, `description`,
  `categories`, `profileTags` and `customTags` (see "Categories"),
  `websiteUrl`, `socialLinks`, `memberSince` (Melbourne
  `YYYY-MM` of the application), `featuredVideo` (`{provider, id}` or null),
  `logoUrl` (only with a logo), `coverUrl` and `coverSmallUrl` (only with a
  cover), `followerCount` (only from 10 followers, else null: see "Following
  organisers"), `eventCount` (every published event, upcoming and past),
  `eventsHosted` (published events that have ended; deprecated, still sent
  until the profile page reads `eventCount`) and their
  published events in the feed's public shape: `upcomingEvents` (not yet
  ended, soonest first, at most 24) and, separately, `recentEvents` (ended,
  most recent first, at most 12 however many are upcoming). The organiser query
  reads no private column (contact email, owner, Stripe, payouts, review). Not
  personalised, so it's sent without `private, no-store`, like the event feed.
  Like the other public reads, it isn't rate-limited (no IPs or cookies):
  each request is three indexed queries and a bounded response.

