# Sheltüh architecture

One Next.js app (hosted on Vercel), backed by Supabase (Postgres plus Auth),
with Stripe Connect for payments. There's no separate backend service:
the API is this app's own route handlers under `app/api/`.

```
Browser ── Supabase Auth (sign-up, sign-in, sessions)
   │            └──▶ Google / Apple (full-page redirects only, PKCE)
   │
   │  fetch /api/*  + Authorization: Bearer <Supabase access token>
   ▼
Next.js route handlers (app/api/** → lib/server/handlers/*)
   │  verify token with Supabase Auth · authorise · validate
   ├──▶ Postgres (Supabase), via DATABASE_URL
   ├──▶ Google Places API (New) (the organiser's venue search; key in a header)
   └──▶ Stripe (Connect accounts, embedded Checkout Sessions)
                      │
Stripe ──webhook──▶ /api/stripe/webhook
```

The one place the browser talks to Stripe directly is the payment page,
`/checkout/pay`: Stripe.js mounts Stripe's embedded Checkout form there (an
iframe served by Stripe), with the publishable key
`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (see "Payment flow").

## Design principles

- **The browser never talks to the database.** Supabase's Data API is shut
  out: RLS is on for every table, with no policies, and the anon and
  authenticated roles have no grants. All access goes through
  `lib/server/`, which enforces authorisation in one place and is covered
  by tests. If a future feature needs direct client access (e.g. realtime
  "Who's Going"), add narrow RLS policies for just that. New functions in
  `private` also revoke `execute` explicitly (Postgres grants it to PUBLIC
  by default); `tests/server/schema-grants.test.ts` checks all of this.
  The browser does reach Supabase directly in two places, neither of them
  the database: Supabase Auth (sign-up, sign-in, sessions; the diagram
  above), including signing in with Google or Apple, where the browser is
  only ever *redirected* (Supabase Auth → Google or Apple → Supabase Auth →
  our `/auth/callback`): no Google or Apple script runs on our pages and the
  browser never calls their sign-in APIs (the native app does, through
  their SDKs, then hands Supabase Auth the ID token: "In the app (native
  ID tokens)" under "Sign in with Google and Apple"; the one server-side
  call to Apple's, when an account is deleted, is in the next point);
  and, for event clips, a PUT of the file straight
  to Supabase Storage through a signed upload URL (one new object, no
  overwrite, 2 hours) the API issues for one path it chose (`uploads/{event}/{account}/{upload}.mp4`
  in the private `event-clips` bucket, which has no `storage.objects`
  policies). The API then checks the object and writes the copy that's
  served itself (see "Event clips").
- **Third-party APIs that need a secret key are called from the server.**
  The browser calls our own route and the server calls the provider with a
  server-only key: Stripe, and Google Places API (New) for the organiser's
  venue search, through `POST /api/places/autocomplete` and
  `/api/places/details` (a server-side proxy: `lib/server/places.ts`,
  `GOOGLE_MAPS_API_KEY` sent in a header, never in a URL; approved
  organisers and admins only, rate-limited; see "Venue location"). And
  Sign in with Apple's REST API (`appleid.apple.com/auth/token` and
  `/auth/revoke`), only to revoke the app's Apple authorisation after an
  account deletion, with a client-secret JWT in
  `APPLE_SIGN_IN_APP_CLIENT_SECRET` (`lib/server/apple-sign-in.ts`; see
  "Account deletion"). The browser itself loads only keyless or public-key resources: Stripe.js on
  the payment page (above), map tiles (Mapbox Streets with a public token,
  else Esri: `docs/maps.md`), a featured video's player
  once it's clicked, and, when `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set,
  Cloudflare Turnstile's script and frame on the email sign-in, sign-up,
  password reset and "Resend code" forms (public site key; the secret is
  only in Supabase; see "Human check"). No Google Maps script loads on our pages, and no
  Google Places content is shown on our maps, which stay Leaflet.
- **The database enforces the rules that matter most.** Whatever the
  application code does:
  - Overselling is impossible: a `quantity_sold <= quantity_available` check
    on `ticket_types` (and `quantity_sold >= 0`).
  - Slugs are unique.
  - There's one organiser application per account.
  - A ticket type that has sold tickets can't be deleted.
- **Multi-step changes are single database functions**, each atomic. They
  live in the `private` schema (see "Database functions" below).
- **Ownership comes from the verified token, never the request.** An
  organiser's id is looked up from the caller's user id. Someone else's
  event is a 404, not a 403, so its existence isn't leaked.
- **Admin is `app_metadata.role = "admin"` on the Supabase user.** Only a
  secret key can set it (`scripts/promote-admin.ts`). The API re-reads it
  from Supabase Auth on every request.
- **Two-step sign-in for admins (optional, `ADMIN_REQUIRE_MFA=1`).** With
  the switch on, an account with the admin role is treated as an admin only
  on a session that has also entered a code from its authenticator app
  (Supabase Auth MFA, TOTP; the session's access token then says
  `aal: "aal2"`). The level is read from the token's payload only after
  Supabase Auth has accepted that same token (`getUser`, which checks its
  signature, expiry and session), in `tokenChecks` (`lib/server/auth.ts`).
  On any other session the caller is an ordinary member (`isAdmin` false,
  everywhere it's read), and `requireAdmin` answers 403 with
  `code: "mfa_required"`. The admin pages then ask for the code, or walk an
  admin with no app through setting one up (`components/admin/TwoStepGate.tsx`),
  and carry on; `/admin/two-step` turns it on and off for the signed-in
  admin. All MFA calls go from the browser to Supabase Auth
  (`lib/auth/two-step.ts`); the API stores nothing. Off by default, so
  admins can set up before it's required. Owner steps:
  `docs/supabase-setup.md`, "Two-step sign-in for admins".

## Tables (`supabase/migrations/`)

| Table | Key | Notes |
|---|---|---|
| `organisers` | `id` | `owner_user_id` is unique, one application per account. It's null for platform-managed organisers (events Sheltüh lists on someone's behalf, and seed data), which admins create (`POST /admin/organisers`), which sell no paid Sheltüh tickets, and whose events only admins check in (see "Admin authoring" and "Check-in"); their `contact_email` should be a Sheltüh alias, never a person's own address (`docs/supabase-setup.md`); check constraint `organisers_platform_no_payouts`: such an organiser has no Stripe account and no payouts. `status`: pending → approved / rejected. Also holds the Stripe Connect account id and `payouts_enabled`. Optional social handles (`instagram_handle`, `tiktok_handle`, `facebook_page`, `x_handle`), stored without `@` and pattern-checked by the database, and four path-style links (`spotify_path`, `soundcloud_handle`, `youtube_channel`, `linkedin_path`; `20261121000000_organiser_more_socials.sql`, see "Organiser profiles"); `website_url` must be http(s), at most 2048 characters (check constraint; the API only takes new `https://` addresses, see "Organiser profiles"). An admin takedown sets `rejected` (see "Organiser profiles"). `featured_video_provider` (`youtube` or `vimeo`) and `featured_video_id`: the featured video, provider and id only, never a URL (check constraint `organisers_featured_video_check`: both or neither, id pattern per provider). `event_review_required` (default false; `20261111000000_event_publish_now.sql`): an admin's switch that sends every publish of this organiser's events to the review queue (see "Publishing events"), changed only through `private.set_event_review_required` and logged in `organiser_profile_edits`. `profile_tags` (nullable) and `custom_tags` (default `{}`; `20261128000100_organiser_tags.sql`): the chips on the public profile, separate from the reviewed `categories` (see "Organiser profiles", "Categories"); check constraints `organisers_profile_tags_check` (at most 5, from the 18 slugs) and `organisers_custom_tags_check` (at most 2, at most 5 in all, none while `profile_tags` is null), and trigger `organisers_custom_tags_valid` (each newly added own word passes `private.organiser_custom_tag_ok`; no repeats). |
| `private.organiser_profile_edits` | `id` (identity) | Append-only log per organiser: each profile edit made without review (`profile_edit`: old and new value of each changed field, by the owner, or by an admin with a reason: removing the featured video, logged as `featured_video` `"provider:id"`, or the logo, logged as `logo` with its version), each admin takedown (`suspended`, with the admin and reason; a takedown must have a reason), the organiser's creation by an accepted admin invite or an organiser link, or a link's approval of their pending application (`invite_accepted`, by the new owner: `status` null or pending → approved; see "Account invites" and "Organiser links"), and an admin's review switch (a `profile_edit` by the admin with a reason, `event_review_required` `"on"` / `"off"`; see "Publishing events"). A trigger refuses updates (except the `actor_id` foreign key's own set-null when that account is deleted). Admins see the newest 20 per organiser. Kept while the organiser exists; deleted with it. |
| `private.organiser_logos` | `organiser_id` | An organiser's logo as the server re-encoded it: `image` (512 × 512 WebP, ≤ 512 KB) and `thumb` (96 × 96 WebP, ≤ 64 KB), the whole logo fitted on white, no transparency, no metadata. `updated_at` is its version (milliseconds since the epoch, in its URL and the log); every write moves it on by at least a millisecond. Deleted with the organiser (see "Organiser profiles"). |
| `private.organiser_covers` | `organiser_id` | An organiser's cover image as the server re-encoded it (`20261128000000_organiser_covers.sql`): `image` (2240 × 640 WebP, ≤ 1 MB) and `small` (1120 × 320 WebP, ≤ 256 KB), centre-cropped to 7:2, transparency flattened onto white, no metadata. `updated_at` is its version, as the logo's. Deleted with the organiser (see "Organiser profiles", "Cover"). |
| `private.event_image_sizes` | `event_id`, `width` | An event photo's WebP copies (`20261221000300_event_image_sizes.sql`; see "Event photo sizes"): one row per photo and `width` (check: 320, 640, 1280 or 1920; `lib/event-photo-sizes.ts` `EVENT_PHOTO_WIDTHS`), `data` (WebP, 1 byte to 2 MB, check), scaled down keeping the photo's shape and never enlarged, no metadata, and `source_updated_at`, the `event_images.updated_at` it was made from: a copy is served only while that equals the photo's own, so one made for a replaced photo is never shown. References `event_images (event_id)` on delete cascade (deleted with the photo, and the event). No index beyond the primary key, which serves the one read (by event and width) and the cascade. Written only by `storeEventImageSizes` (`lib/server/event-image-sizes.ts`); no trigger, so writing copies doesn't bump the event's `updated_at`. |
| `events` | `id` | Belongs to an organiser. Globally unique `slug`. `status`: draft → pending_review → published / rejected, or, for an approved organiser's own publish, draft / rejected → published directly (see "Publishing events"); unpublish returns it to draft. `rejection_reason`: the admin's reason on a rejection, an unpublish (optional) or a takedown, shown to the organiser; any later status change through `transition_event` replaces it (a publish or submit clears it). `is_free` (true only when the event has ticket types and all are free; for an external event, `external_free`) is kept up to date by `replace_ticket_types` for the feed's free filter. `whos_going_enabled` (default true) switches that event's Who's Going on or off: the organiser's own setting, and an admin's kill switch set in SQL together with `whos_going_locked` (default false; check `events_whos_going_locked_off`: never locked and on), which stops the organiser turning it back on (`docs/supabase-setup.md`; see "Who's Going", "The organiser's setting"). `ticketing_mode` (`sheltuh`, the default, or `external`), `external_ticket_url`, `external_free` and `external_price_from_cents`: see "External ticketing". Check constraints: an external event has a link, a Sheltüh-ticketed one has no link and isn't `external_free`, and an external event's `is_free` equals `external_free`. The trigger `events_external_ticket_url_valid` checks a link against `private.external_ticket_url_ok` when it's inserted or changed (only then, so tightening the rules never blocks a later status change; see "External ticketing"). `updated_at` changes on every update of the row, a photo change included (trigger `event_images_touch_event`). Triggers refuse ticket types and orders for an external event, and switching an event with ticket types to external. `state` (default `VIC`) and `time_zone` (default `Australia/Melbourne`): the event's state or territory and the IANA zone its times are in; check constraint `events_place_check` allows only the zones `ZONES_BY_STATE` lists for the state (see "Events: state and time zone"). The venue's location (`20261111000100_event_venue_location.sql`; see "Venue location"): `location_source` (`legacy`, the default and every earlier event; `places`; `manual_pin`), `venue_place_id` (a Google place id, the only Google Places data stored) and `venue_lat` / `venue_lng` (the organiser's own pin, never Google's coordinates); checks `events_venue_pin_pair`, `events_venue_pin_bounds` (`AUSTRALIA_BOUNDS`), `events_venue_place_id_shape` and `events_location_source_check` (`legacy`: neither; `places`: a place id, pin optional; `manual_pin`: a pin and no place id). No index: nothing filters or sorts on them. `before_you_go` (jsonb, nullable; `20261204000000_event_before_you_go.sql`): the organiser's "Before you go" rows, an array of 1 to 5 `{label, value}`; check `events_before_you_go_check` (`private.before_you_go_ok`: exactly those two string keys, label 1 to 20 and value 1 to 80 characters, trimmed, no double spaces, no C0/C1 control characters, line or paragraph separators, or the invisible, bidi and other default-ignorable characters the API refuses); see "Before you go". No index. `ticket_note` (text, nullable) and `last_entry_at` (timestamptz, nullable; `20261208000000_ticket_note_last_entry.sql`): the line on every ticket (check `events_ticket_note_check`: `private.before_you_go_text_ok` with 60, so 1 to 60 characters with the "Before you go" text rules) and the latest time people can arrive (check `events_last_entry_check`: `starts_at <= last_entry_at < ends_at`); see "Ticket note and last entry". No index. `age_restriction` (text, nullable; check `events_age_restriction_check`: `all_ages`, `15_plus`, `16_plus`, `18_plus`) and `sections` (jsonb, nullable; check `events_sections_check`, `private.event_sections_ok`; `20261219000100_event_age_sections.sql`): see "Age restriction and sections". No index. |
| `ticket_types` | `(event_id, id)` | `id` is stable across draft edits. A trigger refuses a price above 0 for a platform-managed organiser's event (`ticket_types_platform_free_only`). `quantity_sold` only ever goes up in `fulfil_order`, and down only in `record_payment_refund` (a paid order refunded in full). `seated`: the tier has seats on the event's seat map; its `quantity_available` is then always its unblocked seats (trigger `ticket_types_seated_capacity`, whatever is written; see "Reserved seating"). `opens_after_previous`: the tier waits for the one above it (by `position`) to sell out; `sold_out_at`: when `quantity_sold` first reached `quantity_available`, set by trigger `ticket_types_sold_out_at` and never cleared (see "Sequential ticket releases"). |
| `event_seat_maps` | `event_id` | An event's optional seat map (see "Reserved seating"): `layout` (the validated template, `lib/seating/template.ts`), `seat_count` (1–10,000) and `version` (from the sequence `private.seat_map_versions`: never reused, not even after a delete). Every write bumps the event's `updated_at` (`event_seat_maps_touch_event`). Refused for an external event (`event_seat_maps_sheltuh_only`). Deleted with the event. |
| `event_seats` | `(event_id, id)` | The map's seats, derived from the layout in the same step (`write_seat_map`): `position` (map order: the availability bit), section, row (may be empty) and seat labels, `ticket_type_id` (no-action foreign key `event_seats_ticket_type_fkey`: a tier with seats can't be removed), `kind` (standard, wheelchair, companion), `blocked`; `hold_order_id` / `hold_expires_at` (a pending order's hold) and `sold_order_id`. Checks: never held and sold at once (`event_seats_one_owner`), never held or sold while blocked (`event_seats_blocked_unsold`). Deleted with the map. |
| `event_images` | `event_id` | Optional organiser photo (≤2 MB, JPEG/PNG/WebP) stored as `bytea` — no Storage bucket or extra secret. Never stored as uploaded: both writers (`PUT /events/{id}/image` and the admin's) go through `readEventImage`, which re-encodes it server-side with sharp (`lib/server/event-image.ts`): the EXIF orientation applied to the pixels, then written with **no metadata** (no EXIF, GPS, camera or serial number, ICC, XMP, IPTC or PNG text), at its own size and in its own format (as WebP if that would be over 2 MB; 413 if that is too). The same loader check against polyglots, 24-megapixel limit (first frame only; 400) and decode slots (`AVATAR_ENCODE_CONCURRENCY`, 503) as member photos; each encode is stopped after 10 seconds (`EVENT_IMAGE_ENCODE_TIMEOUT_SECONDS`; 400). The organiser's uploads are limited to 50 a day per account (429 with `Retry-After`, bucket `event_image_uploads`, before the body is read); an admin's aren't. Rows written before this re-encoding was added (November 2026) may still hold the upload's metadata until the photo is replaced or backfilled: the organiser can replace it only while the event is a draft or rejected, so on a published event only an admin can (`PUT /admin/events/{id}/image`); the owner's one-off `scripts/backfill-event-image-metadata.ts` (runbook in `docs/supabase-setup.md`, "Event photos stored before re-encoding") re-encodes those rows with `encodeEventImage`, one statement per row (event row locked first, written only if the bytes are still the ones read, focus and fit untouched, `updated_at` moved on by at least a second so the `?v=` version changes; not logged in `event_moderation_log`, which records people's edits). Public via `GET /api/events/[id]/image` once published (versioned URL, shared at the CDN for an hour at the current version, ETag and 304; see "CDN windows"); before that only the owner/admins with a token. Also read server-side, by event id and never over HTTP, for the link-preview cards and the wallet passes' image band (see "Wallet passes"). Every upload is also stored as WebP copies at fixed widths in `private.event_image_sizes`, served at `?v=…&w=` (see "Event photo sizes"). Every write (insert, update, delete) bumps the event's `updated_at` in the same transaction (`event_images_touch_event`), so a photo change is a new version of the event (see "Admin authoring"); writers lock the event row (for no key update) before the image row. Move to Storage/CDN if volume grows. `focus_x` / `focus_y` (`20261115000000_event_image_focus.sql`; smallint 0..100, both null or both set, check constraint `event_images_focus_check`): where the photo's subject is, so cropped renderings centre on it (see "Photo focus"). `banner_fit` (`20261129000000_event_banner_fit.sql`; text, not null, default `crop`, check constraint `event_images_banner_fit_check`: `crop` or `whole`): how the home page's featured banner shows the photo (see "Photo focus"); kept when the photo is replaced, dropped with it. No index: nothing filters on them. |
| `event_moderation_log` | `id` | Append-only: submitted / approved / rejected / unpublished / ticketing_changed / created / edited / curated, by whom, and why. `approved` means "went live": an admin's approval or publish, or an approved organiser's own publish (`private.publish_event`, logged by the organiser's own account), so every reader of "approved before" treats the two alike (see "Publishing events"). Partial index `event_moderation_log_approved_idx (created_at, event_id) where action = 'approved'` serves the admins' "recently published" list and the admin home's count. `details` (jsonb object, null for the other actions): for `ticketing_changed`, the old and new value of each ticketing field the admin changed (full ticket links: see "External ticketing"); for `edited`, the old and new value of each other field an admin changed (see "Admin authoring"); for `curated`, the old and new `boost` and `excluded` (see "Trending"). Shown to the event's organiser and to admins (`moderationLog[].changes`), never publicly, except `curated` entries, which only admins see (`GET /admin/events/{id}/curation`). `by` is the actor's account id for admins; the organiser's view shows `"Sheltüh team"` (`SHELTUH_TEAM_ACTOR`) for anyone but the organiser's own account. Read only where it's shown, never whole (`lib/server/records.ts`): one event's read by its organiser or an admin (`EVENT_ONE_SELECT`, `ADMIN_EVENT_ONE_SELECT`, and what their writes return) has the newest 50 entries (`EVENT_LOG_LIMIT`; older ones stay in the table); the admin's lists only the `submitted` entries, without reason or details; the organiser's list, the public reads (feed, search, event page, favourites, follows, organiser pages), checkout and emails none (`moderationLog: []`). "Ever approved" (`ticketingLocked`, analytics' `everPublished`) is its own `exists` (`EVER_APPROVED_COLUMN`) and trending's "just announced" its own first-approval lookup, so neither depends on how much of the log a read has. A live edit logs a long value as its size and hash (see "Live edits"). No update trigger: personal information in `details` or `reason` is redacted in place (`docs/supabase-setup.md`, APP 11/13). |
| `orders` | `id` (`ord_…`) | Priced snapshot of the line items and totals. `status`: pending → paid / failed / oversold_refund_required; oversold_refund_required → refunded (our automatic refund); paid → refunded (refunded in full in Stripe: Stripe's `refunded`, or at least `total_cents` refunded; see "Refunds made in Stripe"); pending → failed also when a paid session's amount or currency wasn't the order's (`private.fail_mismatched_order`, which also records the payment intent; the payment is then refunded). `amount_refunded_cents` (≥ 0, default 0) is Stripe's cumulative refunded amount, recorded only for paid orders (a partial refund leaves the order paid, whatever its amount; a refunded order with `amount_refunded_cents` below `total_cents` was voided by the tickets-only rule of `20261110000200_support_ticket_refund.sql`, before `20261111000300_refund_no_inference.sql` removed it). Indexed on `stripe_payment_intent_id` (partial, not null) for the refund webhook, and on `(event_id, created_at)` (partial, `paid`) for the trending refresh's 14-day read. `tickets_emailed_at` records the ticket email (cleared when the order's email is changed, until the email to the new address is sent). `buyer_email` changes after payment only through `change_order_email` (see "Buyer email checks"). `tracking_code` is the event tracking link the checkout came through (checked against the event's links when the order is created; null otherwise). `promo_code_id`: the promo code the order used, set only by the `orders_promo_code` trigger from the order's lines (null otherwise; partial index `orders_promo_code_idx` on `(promo_code_id, status)`; see "Promo codes"). `seat_ids` (1–10): a seated order's seats, set when it's made and never changed (what fulfilment and refunds act on). `support_cents` (0 to 50000, default 0; `20261110000100_order_support.sql`): Support Sheltüh, what the buyer added for the platform (see "Support Sheltüh"); only on an order with a paid ticket (`orders_support_paid_only`), and in `total_cents` (`orders_support_in_total`: total = subtotal + buyer fee + support when there is some), never in `subtotal_cents`, `buyer_fee_cents` or `application_fee_cents` (the booking fee). `payout_method` (`destination` default, or `transfer`; `orders_payout_method_check`; `20261119000000_delayed_payouts.sql`): how the organiser's share is paid. `destination`: a destination charge, paid out with the payment (every order made before delayed payouts, and while `DELAYED_PAYOUTS` is off). `transfer`: charged on the platform and transferred after the event (see "Delayed payouts"). Chosen once, while the order is `pending` (`orders_payout_method_frozen` refuses any later change), and every Stripe call about the order follows it. Partial index `orders_transfer_paid_idx` on `(event_id)` for paid `transfer` orders. `buyer_name` (1–80 characters, trimmed, no control, invisible or line-separator characters, written as escapes only so pasting the migration can't lose them; the zero-width joiners U+200C/U+200D are allowed there and by the API only between letters: `orders_buyer_name_check`) and `details_notice_at` are set together or not at all (`orders_details_notice_pair`): the name the buyer typed at checkout, and when it was made, which the database stamps itself (the `orders_details_notice` trigger: `now()` on insert when there is a name; a client can't set it), proof the checkout's notice "Your name and email are shared with the organiser of this event." had been shown (`20261122000000_order_buyer_details.sql`; see "Organiser orders"). Once set they can only be cleared, both together (the `orders_details_immutable` trigger: the withdrawal runbook). Null for every order made before it and for any made without a name. Never in `ORDER_SELECT` or `CUSTOMER_ORDER_SELECT` (so never in a wallet pass): the Orders view reads them, the ticket email's job reads the name, and the buyer's own ticket page gets it as `CustomerOrder.buyerName` only with control of the paid order, never once support has changed its email, and not for the paying browser after the event ends (`ticketPageOrder`; see "Organiser orders"). |
| `private.order_detail_exports` | `id` (identity) | The audit log of the Orders view's CSV exports (see "Organiser orders"): event, organiser, the exporting account (`actor_id`, set null if the account goes) and row count, with the time. No buyer data. Written by `record_order_export`. RLS on, no grants. Kept (it is the record of who took the data). |
| `private.order_detail_views` | `(actor_id, event_id, day)` | The audit of the Orders view's page reads, as an aggregate: per account, event and UTC day, `rows_served` (rows of buyer details returned by the list, search and export together) and `requests`, with the organiser. It is also the daily budget's counter (see "Organiser orders"). No buyer data; `actor_id` is a plain uuid (part of the key). Written by `take_order_detail_budget`. RLS on, no grants. Kept. |
| `private.order_email_changes` | `id` (identity) | Append-only log of every change of a paid order's email (`20261130000000_order_email_changes.sql`; see "Buyer email checks"): the order, `changed_by` (`buyer`: the paying browser's own change; `admin`: support's, with `admin_id`, set null if that account goes, and a 3–500 character `reason`; checks `order_email_changes_reason` and `order_email_changes_buyer_no_admin`), both addresses masked by `private.mask_email` (`old_email_masked`, null if there was none, and `new_email_masked`: never an address in full), and `created_at` (`clock_timestamp()`: when the row was written, under the order's lock, so one order's changes sort in the order they were made). The partial unique index `order_email_changes_one_buyer_change` (`order_id` where `changed_by = 'buyer'`) is the one-change-per-order rule. A trigger refuses updates (except the `admin_id` foreign key's own set-null). `order_email_changes_order_idx` (order, newest first) serves the admin list's newest 5 per order and the confirmation page's "changed at all" and "changed by support" checks. Deleted with the order. RLS on, no grants. |
| `tickets` | `code` | One row per admitted person. Rows are kept when their order is refunded, but only a `paid` order's tickets are valid: check-in checks the order's status. `checked_in_at`: when the ticket was admitted at the door (null until then, and again after an undo; cleared 25 months after the event ends). Indexed on `(event_id, ticket_type_id)` for the check-in counts. `seat_id`: its seat (reserved seating); the foreign key `ticket_seats_sold_fkey` (event, seat, order, ticket type) → `event_seats (event_id, id, sold_order_id, ticket_type_id)` means a ticket can only name a seat sold to its own order in its own tier, and `tickets_seat_key` one ticket per seat. A full refund clears it (the order's `seat_ids` keeps the history). `wallet_serial` (uuid, random, unique `tickets_wallet_serial_key`; `20261109000500_ticket_wallet_serial.sql`): the id of the ticket's wallet pass, read only by the wallet routes (see "Wallet passes"). |
| `ticket_check_ins` | `id` (identity) | The check-in log (see "Check-in"): one row per scan or undo, with a random `public_id` (uuid, unique: the only id the API shows, as `checkInId`; the sequential `id` stays internal, so ids don't reveal platform-wide scan volume), the event scanned for, the ticket `code` (null for an `invalid` scan: what was scanned is never stored), the acting account (the organiser's, or the admin's for a platform-managed organiser's event), the client's `request_id` (unique per event: the idempotency key), the `result` and, for an undo only, its `reason` (3–200 characters). Check constraints tie `invalid` to a null code and `undone` to a reason. Deleted with the event or the ticket, and by `purge_analytics` 25 months after the event ends. No buyer data. |
| `private.platform_rate_limits` | `bucket` | Platform-wide fixed-window counters (`take_platform_rate_limit`): the hourly and 24-hour confirmation-email caps, the self-publish cap, and the Google Places caps per Google day (`places_*_day:<date>`, see "Venue location"). Idle rows purged daily. |
| `private.free_order_refusals` | `(day, reason)` | Counts of refused free bookings per Melbourne day and reason. No personal data. Deleted after 13 months. |
| `private.ticket_holds` | `(order_id, ticket_type_id)` | A pending paid order's general admission tickets, held (see "General admission holds"; `20261230000000_ga_ticket_holds.sql`): the event, the ticket type, `people` (quantity x admits, as stock is counted), `expires_at`, `extends_to` (what it becomes once the order can be paid; null when it already has its full length) and the requester's keyed IP hash (`client_key`, null without one or once the order is known to be paid). Live while `expires_at > now()`; deleted when the order leaves `pending` (trigger `orders_release_ticket_holds`), lapsed ones by the next hold on the tier, and any lapsed more than a day by `purge_operational_data`. An order over its client's limits has no row. Cascades with its order and ticket type. No buyer data. RLS on, no policies, no grants. |
| `private.ticket_hold_log` | `(order_id, ticket_type_id)` | What each client key held recently, for the holds' limits ("General admission holds", "Limits"; same migration): event, `client_key`, `people`, `held_at`. An order's rows go when it's paid or was never payable, the rest after a day (`purge_operational_data`). No buyer data. RLS on, no policies, no grants. |
| `private.ticket_hold_stops` | `event_id` | Until when an event's new checkouts hold nothing (`stopped_until`), set by an admin (`admin_release_ticket_holds`; same migration). RLS on, no policies, no grants. |
| `private.ticket_hold_watch` | `(event_id, ticket_type_id)` | When a ticket type's holds were recently high (`high_at`), for the ops notice (`watch_ticket_holds`; same migration). Cascades with the event. No buyer data. RLS on, no policies, no grants. |
| `private.order_transfers` | `id` (`order_id` unique) | One row per order whose organiser share is sent as a Stripe transfer (see "Delayed payouts"): `amount_cents` (the share, fixed when the row is made; a trigger checks it is `total_cents - support_cents - application_fee_cents` of a paid `transfer` order and forbids changing it), `destination_account_id`, `status` (`sending`, `retry`, `sent`, `held`, `failed`, `cancelled`), `attempts`, `key_version` (part of the Stripe idempotency key), `next_attempt_at`, the lease (`lease_token`, `lease_expires_at`), `stripe_transfer_id` (unique), `last_error` (a short code, never a Stripe message), `create_started` (a create request may have reached Stripe: set by `begin_transfer_create` just before the worker calls Stripe, never cleared; `attempts` can't stand in for it because an admin's retry or release resets `attempts` to 0), `sent_at`, the last admin action, who and when. A transfer id is only ever on a `sent` row, or on a `cancelled` one when a transfer reached Stripe after an admin cancelled it ("cancelled but paid", `order_transfers_sent_state`). Deleting the order is restricted. Written only by the `private.*` functions below. |
| `private.early_charge_refunds` | `payment_intent_id` | A `charge.refunded` that arrived before its order's payment was recorded, for a payment to one of our organisers' Stripe accounts (any other payment writes nothing): charge, destination, cumulative amount (the greatest seen), full flag (OR-ed), last Stripe event, and `applied_at` / `applied_order_id` once `fulfil_order` acted on it. No buyer data. Deleted 35 days after its last update (`purge_operational_data`). See "Refunds made in Stripe". |
| `private.refund_status_marks` | `refund_id` | The newest Stripe refund event applied per refund (its status, the event's `created` time and id), written by `record_refund_status` for events only (never for our own refund call's answer, which has no event time). An event older than the mark, delivered later, is `stale` and changes nothing: a `succeeded` that arrives before an older `requires_action` or `failed` leaves a resolved tombstone, so the late one opens no exception. Statuses only, no buyer data. Deleted 35 days after its last update (`purge_operational_data`). |
| `private.payment_exceptions` | `id` | Payment problems that need a person (see "Refunds made in Stripe"): `kind` `refund_not_completed` (keyed on the refund id, unique), `partial_refund`, `manual_refund_required` or `amount_mismatch` (`20261110000150_support_in_exceptions.sql`; one open per order); `status` open → resolved (`resolution` `auto` or `admin`, with the admin and a 1–500 character note); order (null until a payment is matched to one; set null if the order is deleted), payment intent, refund and latest Stripe event ids and that event's time (older events are ignored); `details`: amounts and statuses only (the order's total and its Support Sheltüh amount, `supportCents`, when the order is known; `20261110000150_support_in_exceptions.sql`; `supportKeptCents` only on a `partial_refund` closed by the tickets-only rule while `20261110000200_support_ticket_refund.sql` was the latest definition; nothing sets it since `20261111000300_refund_no_inference.sql`); `amount_mismatch` is always `urgent` and its payment is refunded automatically as it opens (`20261110000300_amount_mismatch_refund.sql`); `alerted_at` (an ops alert queued). Resolved ones are deleted 2 years after resolution; open ones never. |
| `private.email_outbox` | `id` | Transactional email jobs of several kinds: `ticket_email`, one per paid order (`(order_id, kind)` unique), `waitlist_available`, one per person told that tickets are available again (`waitlist_entry_id`; at most one pending or sending per entry), `organiser_new_events`, a follower's new-event email (`follow_id`; at most one pending or sending per follow; see "Following organisers"), `event_review` / `organiser_review`, the admins' "waiting for your review" email (`event_id` / `organiser_id`; at most one pending or sending per event or application; see "Admin review emails"), `event_published`, the admins' "an organiser published an event" email (`event_id`, sharing the per-event active-job index with `event_review`; see "Publishing events"), `organiser_joined`, the admins' "an organiser joined with a link" email (`organiser_id`, sharing the per-organiser active-job index with `organiser_review`; see "Organiser links"), `onboarding`, a welcome or next-steps email to one account (`onboarding_id`, unique: one job per record, ever; see "Onboarding emails"), `event_reminder`, the day-before reminder to one ticket holder (`reminder_id`, unique; see "Event reminders"), `holder_message`, an organiser's message to one ticket holder (`message_recipient_id`, unique; see "Messages to ticket holders"), the five `transfer_*` kinds (`ticket_transfer_id`; see "Ticket transfers"), `account_deletion_request`, the admins' "a host asked to delete their account" email (`account_deletion_request_id`, unique: one job per request, ever; see "Account deletion", "Host requests"), `host_sale`, an event's new sales, to its host (`host_sale_event_id`; at most one pending or sending per event; see "Sale emails"), and `ops_alert`, keyed on `payment_exception_id` for a payment exception (see "Refunds made in Stripe") or on `ops_event_id` for a checkout surge (see "Checkout idempotency"), exactly one of the two, at most one pending or sending per exception and per event. A check ties each kind to its key. Status, attempts, next attempt, lease, redacted last error. No address or content (read from the order, the waitlist entry, the follow, the event, the application or the exception, at send time). Deleted with the order, the entry, the follow, the event, the organiser, the exception or the deletion request. |
| `private.onboarding_emails` | `id` | One row per (account, kind) ever queued: `member_welcome`, `organiser_welcome` or `organiser_next_steps` (`(user_id, kind)` unique, so none is ever queued twice; deleting the account deletes it and, through `email_outbox.onboarding_id`, its job). It outlives its job (the purge deletes sent jobs after 90 days, never these). RLS on, no grants. See "Onboarding emails". |
| `private.event_reminders` | `id` | One row per (event, recipient) ever queued for the day-before reminder: `(event_id, recipient_hash)` unique, so a person is never queued twice for an event (the hash is `private.email_recipient_hash`, SHA-256 of `private.email_key` of the buyer's address, never the address); `order_id` is the order whose address and ticket page the reminder uses. Its outbox job hangs off it (`email_outbox.reminder_id`, unique, cascade). It outlives its job (the purge deletes sent jobs after 90 days); deleted 12 months after the event ended (`purge_operational_data`), and with the order or event. RLS on, no grants. See "Event reminders". |
| `private.holder_messages` | `id` | An organiser's message to their event's ticket holders: event, organiser, sender (set null if the account goes), `request_id` (`(event_id, request_id)` unique: a repeat is the same message), subject (5–100 characters) and body (20–1500), plain text with no control characters (table checks), `recipient_count`, `attested_at`, `cancelled_at` / `cancelled_by` (an admin stopped it), `created_at`. Indexes `(event_id, created_at desc)` (the per-event caps and history) and `(created_at desc, id desc)` (the admin list, the purge). Deleted 12 months after it was sent (`purge_operational_data`), with its recipients and jobs. RLS on, no grants. See "Messages to ticket holders". |
| `private.holder_message_suppressions` | `(organiser_id, recipient_hash)` | An inbox (`recipient_hash`, never the address) that asked one organiser to stop messaging it ("Stop messages from {organiser}"); applies to all of that organiser's events. Cascades from the organiser; kept otherwise, because an opt-out must outlast the message it came from. RLS on, no grants. See "Messages to ticket holders". |
| `private.holder_message_stop_tokens` | `token_hash` | SHA-256 hashes of the stop tokens in message emails (one per email sent), never the tokens. Cascades from the recipient row (so deleted with the message, 12 months after it was sent). RLS on, no grants. |
| `private.holder_message_recipients` | `id` | One row per address a message was queued for: message, order (whose buyer address is read at send time), `recipient_hash` (`(message_id, recipient_hash)` unique; never the address), `sent_at`, `skip_reason` (a fixed phrase). Its outbox job hangs off it (`email_outbox.message_recipient_id`, unique, cascade). RLS on, no grants. |
| `private.host_sales` | `order_id` | One row per order that became paid since `20261227000100_host_sales.sql`, for an approved organiser with an account and sale emails on: the event, when, the outbox job that reports it (`job_id`, null while it waits; no foreign key, so purging sent jobs can't make a sale waiting again), `send_started_at`, set just before the mail server is called, and `refused` (its job ran out of attempts with nothing delivered: it goes in the event's next email). No buyer and no amount. The primary key is what makes a sale reported at most once. Deleted with the order. RLS on, no grants. See "Sale emails". |
| `private.host_sale_email_opt_outs` | `organiser_id` | Organisers who turned sale emails off (no row: on). Deleted with the organiser. RLS on, no grants. |
| `private.email_job_recipients` | `(job_id, recipient_hash)` | Which admins already have a review job's email (the lower-cased address's SHA-256 only), so a retry skips them. Deleted with the job. |
| `private.cron_runs` | `name` | One row per cron route (only `email_outbox` so far): when its last run finished and that run's counts (claimed, sent, retrying, failed), written by the route. Read by `GET /api/admin/emails/health`. Nothing personal. |
| `private.retention_job_watch` | `job_name` | When the hourly check on the data retention jobs (`lib/server/retention-jobs.ts`, run by `GET /api/cron/payouts`) first saw each `pg_cron` job scheduled, so one that hasn't had time to run isn't reported as overdue; a job no longer scheduled is forgotten (`20261231000100_retention_jobs.sql`; `docs/schedules.md`, "Supabase Cron"). Nothing personal. |
| `private.event_waitlist` | `id` | One entry per `(event_id, email_key)` (see "Waitlist"): the address as typed and `private.email_key` of it, `user_id` (only when a member joined with their own verified email; deleted with the account), `confirmed_at` (on the list from then: join order), `unsubscribed_at` (left), `notified_at` and `notify_count`. Deleted with the event, and by `purge_social_data` 30 days after the event ends. Never shown to organisers except as a count. |
| `private.event_waitlist_tokens` | `token_hash` | SHA-256 hashes of emailed waitlist tokens, never the tokens: `confirm` (a guest's join link, 24 hours, used once) and `leave` (one per notification email, valid while the entry exists). Deleted with the entry; expired confirmation links a week after expiry. |
| `profiles` | `user_id` | A member's social identity: `display_name` (1–40 characters), `adult_confirmed_at` (required: no profile without an 18+ confirmation). Deleted with the Supabase account. `social_suspended_at` is deprecated and ignored (see `private.social_suspensions`). Member profile fields (see "Member profiles"): `public_id` (random uuid, unique: the opaque `profileId`, never the user id; a recreated profile gets a new one), `profile_visible` (opt-in, default false), `bio` (1–200 characters) and `instagram_handle` (Instagram's username pattern, check constraint), both optional. |
| `private.event_extra_photos` | `id` | Up to 6 more photos on an event, beside its one main photo (`event_images`), added by admins (`20261224000000_event_extra_photos.sql`; see "Extra event photos"): the server's re-encode (≤ 2 MB, no metadata) and an optional `description` (1–100 characters), in the order added (`seq`). A row's bytes never change, so its id is its version. Every write bumps the event's `updated_at`. Deleted with the event. |
| `private.profile_avatars` | `user_id` | The member's photo as the server re-encoded it: `image` (512 × 512 WebP, ≤ 512 KB) and `thumb` (96 × 96 WebP, ≤ 64 KB), no metadata. Deleted with the profile. |
| `private.profile_photos` | `id` | A member's photos beside the profile photo, at most 6 (`20261125000000_profile_photos.sql`; see "Member photos"): `image` (WebP fitted inside 1080 px, ≤ 512 KB, as the server re-encoded it, no metadata), `thumb` (320 × 320 WebP, ≤ 64 KB), `width`/`height` (1–1080), optional `description` (1–100 characters, one line, trimmed), `image_sha256` (checked `= sha256(image)`, unique per member: the same image again is the same photo). At most 6 per member is enforced by the trigger `profile_photos_cap` (it locks the profile row, then counts) as well as by `add_profile_photo`. Index `(user_id, created_at, id)`: a member's photos oldest first. Deleted with the profile. |
| `private.profile_covers` | `user_id` | A member's cover photo (`20261231000500_profile_extras_event_reports.sql`; see "Covers, links and interests"): `image` (1560 × 768 WebP, ≤ 512 KB) and `small` (780 × 384 WebP, ≤ 192 KB), as the server re-encoded it, no metadata. Deleted with the profile. |
| `private.profile_extras` | `user_id` | A member's interests, Spotify path and other links (same migration and section): `interests` (at most 5, distinct, from the fixed list: `profile_interests_ok`), `spotify_path` (the organisers' pattern), `links` (at most 3, distinct, ≤ 300 characters, `external_ticket_url_ok`: `profile_links_ok`). No row: none. Deleted with the profile. |
| `private.profile_moderation_log` | `id` (identity) | An admin's removal of a member's photo, bio, Instagram handle, username, cover or links: the member's account, the admin, which fields (never the content) and the reason (1–500). Deleted with the member's account, and 2 years after the entry (`purge_social_data`). |
| `private.member_usernames` | `username_key` | Usernames (`20261201000100_member_usernames.sql`; see "Usernames"): live names and holds in one key space, keyed on `private.member_username_key(username)` (lookalike-folded; check constraint), so the primary key decides every race. `user_id` (unique; set null with the account) is the owner; null means held until `held_until` (check: exactly one of the two), set by the trigger `member_usernames_hold` whenever a name is released. Trigger `member_usernames_valid` checks a name new to the row (`member_username_ok`). Expired holds deleted by `purge_social_data`. RLS on, no policies, no client grants. |
| `private.member_username_changes` | `user_id` | A member's username change clock: `first_claimed_at`, `last_claimed_at` (both null while a first claim is in progress or failed). Kept for the account's life once a claim completed (so the typo window is only ever the first claim's); deleted with the account, and by `purge_social_data` if no claim ever completed. RLS on, no policies, no client grants. |
| `event_attendees` | `id` | One row per Who's Going opt-in, unique per `(event_id, user_id)`. `id` is the opaque `attendeeId` shown to members: a fresh one per event, so it can't be linked across events or to a user. Deleted with the profile or the event, and by `purge_social_data` 30 days after the event ends. |
| `private.external_event_going` | `(event_id, user_id)` | One row per "I'm going" tap on an external-ticket event (`20261116000000_external_going.sql`; see "External ticketing"). Count only: no name, profile or ticket behind it. RLS on, no policies, no client grants. Deleted with the event or the member's account, and by `purge_social_data` 30 days after the event ends. Index on `user_id` for the account cascade. |
| `private.event_interest` | `(event_id, user_id)` | One row per ticketless "I'm going" tap on a Sheltüh-ticketed event (`20261231000000_event_interest.sql`; see "Interested (going without a ticket)"). Count only: no name, profile or ticket behind it, never on Who's Going. RLS on, no policies, no client grants. Deleted with the event or the member's account, and by `purge_social_data` 30 days after the event ends. Index on `user_id` for the account cascade. |
| `private.social_suspensions` | `user_id` | Admin-set Who's Going suspensions (SQL only, `docs/supabase-setup.md`). Keyed on the auth user, not the profile, so a member can't clear one by deleting and recreating their profile. Deleted with the Supabase account. |
| `private.rate_limits` | `(user_id, bucket)` | Fixed-window per-member request counters (`take_rate_limit`). Deleted with the account; stale rows purged daily. |
| `conversations` | `id` | One per pair of members, ever: `(user_low, user_high)` unique with `user_low < user_high`. `initiator_id` sent the request; `status`: requested → accepted (a reply) / declined. `event_id` is where they met (set null if the event is deleted). Per-side last-read message ids; `last_message_at` for ordering and retention. `id` is the opaque `conversationId`. Deleted with either member's profile, and 12 months after the last message. Every conversation has a row in `private.conversation_pairs`. |
| `messages` | `id` (identity) | Plain text, 1–1000 characters (check constraint). The id is the opaque, increasing `messageId` (keyset cursor). Deleted with the conversation or the sender's profile. |
| `user_blocks` | `id` | `(blocker_id, blocked_id)` unique, keyed on the accounts (not profiles), so recreating a profile doesn't lift a block. `id` is the opaque `blockId`, shown only to the blocker. `blocked_display_name` is a snapshot of the blocked member's name taken when the block was made, never refreshed (the live name would tell the blocker about renames and deletions). It's kept, like the block, until either account is deleted or the block is lifted. |
| `private.conversation_pairs` | `(user_low, user_high)` | Content-free record that two accounts have had a conversation: the pair and when the first request was sent. References `auth.users` only (not profiles), so deleting and recreating a profile, which deletes the conversation, doesn't reset "one conversation per pair" or undo a decline. Deleted with either account, and by `purge_social_data` once no conversation remains and it's over 12 months old. |
| `organiser_follows` | `id` | A member following an approved organiser (see "Following organisers"): `(user_id, organiser_id)` unique, keyed on the account (not the profile). `notify_new_events` (chosen when following; off unless chosen, default false), `notified_through` (the newest announcement already emailed) and `next_notify_at` (24 hours after the last email). Never shown to anyone else; counted for the organiser's profile (from 10) and analytics. Deleted with the account or the organiser. |
| `private.organiser_follow_tokens` | `token_hash` | SHA-256 hashes of the unsubscribe tokens in follower emails (one per email), never the tokens. Deleted with the follow, and 90 days after the email (`purge_social_data`). |
| `private.organiser_event_announcements` | `event_id` | Each event the first time it's published (organiser, time), so publishing it again emails nobody, and an email can list what was announced since the last. Backfilled with every event approved before the migration. Deleted with the event. |
| `event_favourites` | `(user_id, event_id)` | A member's favourites (account, not profile). At most 500 per account (`add_favourite`). Kept when the event is unpublished, but hidden until it's published again. Deleted with the account or the event. Never shown to anyone else; counted only as an aggregate input to the trending score, never per event or per person (see "Trending"). Indexed on `(event_id, created_at)` for that count. |
| `event_tracking_links` | `id` | Up to 20 per event (`create_tracking_link`): a server-made `code` (8 characters, `[2-9a-hjkmnp-z]`, unique per event) and an organiser `label` (1–40 characters, unique per event ignoring case). Deleted with the event. |
| `private.event_promo_codes` | `id` | Up to 20 per event (`create_promo_code`; see "Promo codes"): `code` (`[A-Z0-9]{3,20}`, unique per event), exactly one of `percent_off` (1–100) and `amount_off_cents`, `ticket_type_ids` (null: every paid ticket type), `max_uses` and `ends_on` (null: none; the last day, in the event's zone), `disabled_at`. Uses are counted from `orders`, not stored. Deleted with the event; a code an order has used can't be deleted. |
| `private.host_plans` | `(organiser_id, livemode)` | An organiser's Stripe customer and a copy of their Pro subscription's state, per Stripe mode (see "Pro plan"). `status` is Stripe's word; `past_due_since` starts the days of grace; `sync_started` / `sync_applied` order the reads of Stripe. An organiser with a row can't be deleted. |
| `private.host_plan_comps` | `id` | Free Pro access an admin gave: the last day (`until`, Melbourne) and the moment it's over (`ends_at`), the reason, who gave and ended it. One open row per organiser; earlier ones are kept. |
| `event_view_counts` | `(event_id, day, source, coalesce(link_code, ''))` (unique index) | Aggregate page-view counters, one row per event, Melbourne day, source bucket and tracking code: no visitor data of any kind. `link_code` is a plain copy of the code (no foreign key), so a deleted link's counts are kept. Deleted with the event, and by `purge_analytics` after 25 months. |
| `event_outbound_clicks` | `(event_id, day)` | Clicks on an external event's ticket link, one row per event and Melbourne day: `clicks` (≥ 0) and `cap_reached` (the per-minute click cap was reached that day, so `clicks` is a lower bound). No visitor data of any kind. Deleted with the event, and by `purge_analytics` after 25 months. |
| `private.event_rate_limits` | `(event_id, bucket)` | Fixed-window counters keyed on an event, never a person (`take_event_rate_limit`): caps the views (bucket `views`) and ticket-link clicks (`outbound`) counted per event per minute. Deleted with the event; idle rows purged daily. |
| `private.client_rate_limits` | `(client_key, bucket)` | Fixed-window counters keyed on a client (`take_client_rate_limit`): the per-client seat-hold limit (buckets `seat_holds:<event id>` and `seat_holds`, see "Reserved seating"), paid general admission checkouts per minute (`paid_checkouts`) and per 10 minutes (`checkouts:<event id>` and `checkouts`, see "Checkout idempotency"), payment page reads (`order_payment`; see "Payment flow"), the buyer email checks' DNS lookups (`email_domain_lookups`) and the buyer's email changes (`order_email_change`; see "Buyer email checks"). Two buckets, `order_payment:order` and `order_email_change:order`, are keyed on an order instead: their `client_key` is the keyed SHA-256 of the order id (salt labelled `sheltuh/order-key/v1`), never the id. `client_key` is the API's keyed SHA-256 (HMAC) of the client's IP address (an IPv6 address's /56), salted with a value derived from `STRIPE_WEBHOOK_SECRET` (`lib/server/client-key.ts`); the raw address is never stored or sent to the database (check constraint: 64 hex characters). Idle rows purged daily (`purge_operational_data`). |
| `private.checkout_attempts` | `idempotency_key` | One checkout attempt per `Idempotency-Key` (see "Checkout idempotency"; a free one's row is `completed` from the start, with `free_answer`, `placed` or `confirmation_sent`, for `placed` the account, `member_id`, for a guest's when its link was sent, `link_sent_at`, and no `client_key`: `20261225000000_free_order_keys.sql`, check `checkout_attempts_free`): event, kind (`ga` or `seated`), `fingerprint` (SHA-256 hex of the event, kind, canonical basket, normalised buyer email and tracking code: no email is stored), status (`in_progress` with a lease, `open` with the URL the client was given (our payment page, `/checkout/pay?order=…`) and the session's expiry and, seated, the hold's expiry, `failed`, `completed`), the order id (chosen before the order exists, so no foreign key), and `client_key`: the requester's keyed IP hash (null when the API had none), which a replay must match. Deleted 2 days after creation (`purge_operational_data`; `checkout_attempts_created_idx` serves it). |
| `private.event_view_cap_days` | `(event_id, day)` | A marker that the event's view cap was reached on that Melbourne day, so reports can flag the day's views as a lower bound. No visitor data. Deleted with the event, and by `purge_analytics` after 25 months. |
| `private.event_curation` | `event_id` | An admin's trending curation (see "Trending"): `boost` (0.5 to 2, default 1, check constraint) and `excluded`, with who changed it last and when (null until changed). Written only by `set_event_curation`. Deleted with the event. |
| `private.trending_snapshot` | `rank` | The ranked trending list (at most 24): rank, event (unique), score and when it was computed. Rebuilt as a whole by `refresh_trending`; holds no counts. Deleted with the event. |
| `private.analytics_settings` | single row | `views_tracked_since`: the Melbourne day view counting started (when its migration ran), so reports show earlier days as "not counted" rather than 0. |
| `private.user_reports` | `id` | A member's report, about another member or an event: copies of the reported message, up to 20 messages of context and the reported display name; `target_type` (`conversation`, `attendee`, `profile`, `event` or `event_message`); for an event chat message (see "Event chat"), `chat_message_id`, the message and up to 5 messages either side with each sender's display name in `context`, at most one open per reporter and message (`user_reports_open_chat_message_key`, `user_reports_event_message_check`); for an event report (see "Event reports"), a copy of the title (`reported_event_title`), its own reasons and nobody named (`user_reports_event_check`, `user_reports_reason_check`), at most one open per reporter and event (`user_reports_open_event_key`); for a profile report, copies of the username (`reported_username`), the links (`reported_links`, Spotify's first), the cover (`reported_cover_sha256`, also into `private.report_photos`), bio, Instagram handle and photo (512 px WebP: `reported_avatar_sha256`, a key into `private.report_photos`; reports made before that keep the copy inline in `reported_avatar`, never both: `user_reports_one_avatar_copy`). At most one open profile report per reporter and reported member (partial unique index `user_reports_open_profile_key`). Every reference is `on delete set null`, so the evidence survives the messages and both accounts. `status`: open → actioned (suspended; for an event, dealt with) / dismissed. Resolved reports are deleted 2 years after resolution. |
| `private.account_invites` | `id` | Admin invites (see "Account invites"): `kind` (`organiser`, with `organiser_profile`: the application's fields, the organisers columns as keys; or `member`, without), the address as typed, `token_hash` (SHA-256 of the emailed token, never the token; unique), `status` pending → accepted / revoked / expired (a pending invite past `expires_at` reads as expired), who invited, last sent, accepted and revoked it (each `on delete set null`), `expires_at` (14 days from the last send), `last_sent_at`, `last_send_failed_at`, `send_count`, `links_issued` (sign-up tokens requested with the current link), `accepted_organiser_id`. At most one pending invite per address, ignoring case (`account_invites_pending_email_key`). Check constraints tie a profile to organiser invites and `accepted_at` / `revoked_at` to their statuses. Deleted 90 days after it was accepted, revoked or expired (`purge_operational_data`). |
| `private.organiser_invite_links` | `id` | Organiser links (see "Organiser links"): `token_hash` (SHA-256 of the link's token, never the token; unique), `status` active → used / cancelled (an active link past `expires_at` reads as expired), who created, used and cancelled it (each `on delete set null`; cancelled with no canceller: its creator stopped being an admin), `expires_at` (7 days from creation, after `created_at`: check), `used_at`, `organiser_id` (the organiser it created or approved, `on delete set null`), `cancelled_at`. Check constraints tie `used_at` / `cancelled_at` to their statuses. `organiser_invite_links_created_idx` (created_at desc, id desc) serves the admin list. Deleted 90 days after it was used or cancelled, or expired (`purge_operational_data`). |
| `private.user_report_additions` | `id` | What the same person reported again while their event or profile report was open (`20261231000500_profile_extras_event_reports.sql`; see "Event reports"): `report_id`, `reason`, `details`, `created_at`. Deleted with the report. Index `(report_id, id)`. |
| `private.report_photos` | `sha256` | Profile reports' photo and cover copies, once per distinct image (`sha256 = sha256(image)`, check constraint), however many reports take it. `last_used_at` is bumped whenever a report takes it. Deleted by `purge_social_data` once no report references it and it's been unused for a day. |
| `private.ticket_transfers` | `id` | One offer of a ticket to someone (see "Ticket transfers"): the ticket (`ticket_code`, its identity; never changes), its order and event, who sent it (`sender_kind` `buyer` or `holder`; `sender_user_id` when signed in), the typed names (`sender_name`, `recipient_name`, `person_name_ok`) and address (`recipient_email`), `status` pending → accepted / declined / cancelled / expired, `expires_at`; once accepted the account (`accepted_user_id`), its verified email then (`accepted_email`), the confirmed `holder_name`, `holder_notice_at` (the organiser notice shown), and the recipient's own door credential `issued_code` and pass id `wallet_serial`. Checks tie every status to its columns; `ticket_transfers_guard` allows only a decision from pending, `superseded_at` and `holder_details_withdrawn_at` set once, and the foreign keys' set-null. Partial unique indexes: one pending offer and one current holding per ticket, issued codes and serials unique. Declined, cancelled and expired offers are deleted 30 days after their event; accepted ones are kept. |
| `private.account_deletions` | `id` (identity) | One row per account deleted by `delete_account` (`20270101000000_account_deletion.sql`; see "Account deletion"): the account's id (`user_id`, no foreign key: the row outlives the account) and `deleted_at`. Nothing else about the person. Read by hand: the owner erases those people from PostHog, and re-applies the deletions after a backup restore (`docs/supabase-setup.md`). Deleted 35 days after the deletion (`purge_account_deletions`; `lib/retention.ts` `ACCOUNT_DELETION_LOG_DAYS`). RLS on, no grants. |
| `private.account_deletion_requests` | `id` (identity) | A host's request for support to delete their account (`20270101000300_account_deletion_requests.sql`; see "Account deletion", "Host requests"): `user_id` (`on delete set null`), `status` `open` / `completed` / `withdrawn`, `requested_at`, `resolved_at` (null exactly while open). No email, name or free text. At most one open request per account (`account_deletion_requests_open_key`, partial unique), and an open one always names its account (`account_deletion_requests_open_has_user`). `account_deletion_requests_guard` (before update): an open request whose `user_id` is nulled (the account deleted) becomes `completed`; a request that closes drops its admin email if still `pending`; a closed request stays closed, `requested_at` never changes and `user_id` only ever becomes null (23514 otherwise). `account_deletion_requests_user_idx` (`user_id` where not null) serves the foreign key's set null and the 24-hour re-email check. Kept indefinitely: a closed row holds nothing about anyone once the account is gone, but a `withdrawn` one keeps its `user_id` for as long as the account exists (the record that this account once asked and cancelled, and what the 24-hour check reads); no purge yet. RLS on, no grants. |
| `private.member_privacy` | `user_id` | A member's account-wide switches (`20261231000400_member_social.sql`; see "Member privacy"): `show_as_going` (default true), `show_been_to` (default false), `open_follows` (default true), `updated_at`. No row means the defaults. Keyed on the account, not the profile, so recreating a profile doesn't turn an opted-out member back on; deleted with the account |
| `private.member_follows` | `(follower_id, followed_id)` | A member following a member (`20261231000400_member_social.sql`; see "Following members"): `status` `requested`, `accepted` or `declined`, `status_at`, and `withdrawn` (the follower took a declined request back, or a block or a profile's deletion ended it). Both reference `auth.users`, `on delete cascade`; not yourself (check). Withdrawn declines are deleted 30 days after the decline (`purge_social_data`). Index `(followed_id, status, status_at desc)`. Separate from `organiser_follows` |
| `private.order_accounts` | `order_id` | The account that made an order (`20261231000400_member_social.sql`; see "Been to"): `user_id`, `created_at`. Written after a signed-in checkout for the account's own confirmed email (`lib/server/order-account.ts`, best effort); none for guests or for orders from before the file. Used only to decide which events other members may see on a Been to. Deleted with the order or the account (index on `user_id`) |
| `private.ticket_transfer_tokens` | `token_hash` | SHA-256 hashes of an offer link's tokens (32 random bytes, base64url), one per offer email sent (PR-2), never the tokens. Deleted with the offer, and 30 days after it was decided. |
| `private.event_chats` | `event_id` | One event's chat (`20270107000000_event_chat.sql`; see "Event chat"): `chat_enabled` (null: `EVENT_CHAT_ON_BY_DEFAULT`), an admin's lock (`locked_at`, `locked_reason`; a locked chat is off: `event_chats_locked_off`), `last_seq` (the last message number given out). Made by the first switch or join. Deleted with the event, and 90 days after it ends (`purge_event_media`). |
| `private.event_chat_members` | `(event_id, user_id)` | Who's in a chat: `public_id` (the `chatMemberId`, unique), `rules_accepted_at`, `joined_at`, `left_at` (leaving keeps the row, so a timeout and the id survive a rejoin), `last_read_seq`, `muted_until`. Keyed on the account (`on delete cascade`; the host may have no profile); deleting a profile deletes the member's rows except in the events they host (`profiles_end_event_chats`). Index `(user_id)`. |
| `private.event_chat_messages` | `id` (the `messageId`) | `seq` (unique per event, given out under the chat row's lock), `sender_id`, `client_id` (unique per event and sender: a retried send finds the first), `body` (1–500), `created_at`, `hidden_at` / `hidden_by` (`host`, `admin` or `reports`; both or neither). `(event_id, sender_id)` references the membership (`on delete cascade`): an account or membership gone takes its messages. Deleting one adds a removal (`event_chat_messages_removed`). |
| `private.event_chat_removals` | `(event_id, message_id)` | What polls must drop: messages hidden or deleted, and when (`removed_at`). No foreign key to the message (it may be gone). Showing one again deletes its row. Deleted after 2 days (`purge_event_media`). Index `(event_id, removed_at)`. |
| `private.event_chat_moderation_log` | `id` (identity) | Every host and admin action on a chat (`hide`, `unhide`, `auto_hide`, `mute`, `unmute`, `chat_on`, `chat_off`, `lock`, `unlock`, `admin_read`): event, the host's or the admin's account (at most one; `on delete set null`), the message or `chatMemberId` acted on, an optional reason. Never message text. An admin's entries make deleting their account a job for support (`account_closed_by_support`). Deleted after 2 years. |

Timestamps are `timestamptz`. Organisers enter an event's times as local
times in the event's own zone (`events.time_zone`; Melbourne by default),
which are converted to instants honouring daylight saving
(`lib/time-zones.ts` `localToUtcIso`; see "Events: state and time zone").
Every other time (analytics days, trending, rate-limit days, retention,
admin and message times) is in the platform's zone, Australia/Melbourne.

## Database functions (schema `private`)

| Function | What it guarantees |
|---|---|
| `create_event_draft`, `edit_event_draft` | Event row (ticketing fields, refund policy, state and time zone included; the edit keeps the stored state and zone when they aren't sent) and ticket types saved together. `edit_event_draft` locks the event row, and only succeeds while the event is draft or rejected (`not_editable`) and owned by the caller's organiser (`not_found`); once the event has ever been approved, a change to its ticketing mode or link is `ticketing_frozen` (409) and nothing is saved. Switching to external removes the ticket types first. Both also save the venue location from `p_fields` (`locationSource`, `placeId`, `pinLat`, `pinLng`, validated by the API; `20261111000100_event_venue_location.sql`): without `locationSource`, create writes `legacy` and the edit keeps the stored location, so an older caller changes nothing. (`update_event_draft`, the earlier boolean form, is kept for the deploy window and no longer called, and doesn't touch the location; drop it once that's over: see "Not built yet".) |
| `submit_event` | The organiser's submit for review (`POST /events/{id}/submit`, the review path; `20261109000000_paid_events_need_payouts.sql`; `20261111000100_event_venue_location.sql` added a `location_required` refusal, which `20261111000400_submit_event_location_in_app.sql` removed again so the previous app's submit keeps working: the handler checks the pin instead, see "Venue location"): share-locks the organiser (still approved, else `not_found`), then locks the event (for no key update); only from draft or rejected (`not_submittable`); `payouts_required` for a paid Sheltüh ticket type without payouts; then `transition_event` to `pending_review` (`submitted`). Nothing is written on a refusal. |
| `publish_event` | The organiser's publish (`POST /events/{id}/publish`; `20261111000000_event_publish_now.sql`, redefined in `20261111000100_event_venue_location.sql`; see "Publishing events"). Share-locks the organiser (approved and owned by the caller, else `not_found`), then locks the event (for no key update), as `submit_event`. Refusals, nothing written: `already_published` (the API's idempotent 200), `in_review`, `ended`, `payouts_required`, `location_required` (no organiser's pin), `stale` (the ticket link isn't the one the API judged). Then the review exceptions (the organiser's `event_review_required`; the event rejected now, or an admin's latest decision about it `rejected` or `unpublished`; a seat map; the API's `p_force_review`), then the caps (`take_rate_limit` `event_publishes` 10 per 24 hours, then `take_platform_rate_limit` `event_self_publishes_daily` 100 per 24 hours; taken only when nothing else sends it to review): any of them sends it to `pending_review` (`submitted`, whose trigger queues the review email). Then the organiser's first paid Sheltüh event (`20261111000200_first_paid_event_review.sql`: paid on Sheltüh, and no paid Sheltüh event of theirs whose latest admin decision is an `approved` by someone other than the owner). Otherwise `transition_event` to `published`, logged `approved` by the organiser's own account, and `queue_review_email('event_published', …)`. Returns `published` or `submitted:<reason>` (`review_required`, `removed_before`, `seated`, `unknown_ticket_site`, `first_paid_event`, `daily_limit`: the first rule that applied), or the refusal. |
| `admin_unpublish_event` | An admin's unpublish with `reviewFuture` (`POST /admin/events/{id}/unpublish`; `20261111000200_first_paid_event_review.sql`; see "Publishing events"). Locks the organiser (for update, with the review switch) before the event; `transition_event` published → draft, logged `unpublished` with the reason; then `set_event_review_required(…, true, …)`. One transaction. Returns `unpublished`, `not_published` (nothing written) or `not_found`. |
| `set_event_review_required` | An admin turns review of an organiser's events on or off with a reason: locks the organiser row (for update), updates `event_review_required` and logs a `profile_edit` by the admin (`changed_fields.event_review_required`, `"on"` / `"off"`). Returns `updated`, `unchanged` (already so, nothing logged) or `not_found`. |
| `organiser_edit_live_event` | The organiser's live edit (`PATCH /events/{id}/live`; `20261219000300_event_live_edit.sql`, its log entry's long values as digests since `20261219000400_live_edit_log_digest.sql`, `live_edit_log_value`; see "Live edits"). Raises on any `p_fields` key but `description`, `category`, `beforeYouGo`, `ticketNote`, `ageRestriction`, `sections`. Share-locks the organiser (owned by the actor, else `not_found`; `not_approved`), then locks the event (for no key update; `not_found`); `not_published`, `ended`, `review_required` (the organiser's `event_review_required`, or the latest approved / rejected / unpublished entry isn't `approved`), `stale` (`updated_at` to the millisecond), `unchanged` (nothing written), `age_restriction_tightened`, then the account's and the event's allowances (`rate_limited`, `event_rate_limited`), then the update and one `edited` entry by the actor. Returns the result and `updated_at`. |
| `age_restriction_rank`, `event_sections_ok`, `event_section_ok`, `event_section_body_ok`, `event_playlist_url_ok`, `event_sections_of` | Immutable helpers of "Age restriction and sections" (`20261219000100_event_age_sections.sql`): the age restriction's order (the loosen-only rule in `edit_event_draft` and `admin_edit_event`, `age_restriction_tightened`), the sections' structural check behind `events_sections_check`, and `p_fields`' sections as stored (null and `[]` are SQL null). |
| `event_location_json` | Immutable helper: the `{source, placeId, pin}` object (null for `legacy`) that `admin_edit_event` logs as `changes.location`. |
| `admin_create_event` | An admin's new event (see "Admin authoring"): share-locks the organiser, which must exist and be approved; refuses a paid Sheltüh ticket type for a platform-managed organiser (`platform_paid`); then `create_event_draft`, a `created` log entry and, if asked, `transition_event` to published (`approved`), in one step. Nothing is written on a refusal. |
| `admin_edit_event` | An admin's edit of any event, any status: share-locks the organiser, then locks the event; refuses (`stale`) unless its `updated_at` still equals the version the admin edited (to the millisecond); computes each changed field (the venue location included, logged as `changes.location`: old and new `{source, placeId, pin}`, null for none); decides every refusal (`platform_paid`, `has_orders`, `reason_required`, `organiser_not_approved`) before writing; then ticketing through `admin_set_event_ticketing`, the other fields, `replace_ticket_types`, one `edited` entry with old and new values, and the optional publish. Nothing changing is `unchanged` (nothing written). |
| `admin_put_event_image`, `admin_delete_event_image` | An admin's photo change on any event, any status, with an `edited` entry (`{"image": {old, new}}`, `"set"` or null). Locks the event row (for no key update) first; the write bumps the event's `updated_at`. A replacement moves the photo's own `updated_at` (its `?v=` version) on by at least a whole second (`20261221000400_admin_event_image_version.sql`; see "Event photo sizes"). Deleting when there's no photo is `unchanged`, not logged. |
| `admin_add_event_photo`, `admin_remove_event_photo` | An admin's extra photo on any event, any status, with an `edited` entry (`{"extraPhotos": {old, new}}`, how many). Lock the event row (for no key update) first, so the limit of 6 holds for uploads at once. `added` / `exists` (the same image already there: nothing written) / `full`; `removed` / `unchanged`; `not_found`. |
| `admin_set_event_image_display` | An admin's change to how an event's saved photo is shown, any status (`PATCH /admin/events/{id}/image`; `20261129000000_event_banner_fit.sql`; see "Photo focus"): the focus point (only when `p_set_focus`) and/or the banner fit (only when not null), in one step. Locks the event row (for no key update), then the image row (for update). One `edited` entry with `imageFocus` and/or `bannerFit` (`{old, new}`) for what changed; nothing written or logged when nothing does. Returns `updated`, `unchanged`, `no_image` or `not_found`. `admin_set_event_image_focus` (`20261115000000_event_image_focus.sql`, focus only) stays for the app version before it and is no longer called. |
| `admin_set_event_ticketing` | An admin's change to an event's ticketing, any status: locks the event row; nothing changing is `unchanged` (nothing logged); switching to external an event with any order is `has_orders` (409), otherwise its ticket types are deleted; then the update and a `ticketing_changed` moderation log entry with the reason and the old and new values, in one step. |
| `external_ticket_url_ok` | Immutable check behind the `events_external_ticket_url_valid` trigger (run when a link is inserted or changed): the stored ticket link's rules (see "External ticketing"). Its shortener and non-public-name lists mirror `lib/ticketing.ts`; `tests/server/ticketing-url.test.ts` checks they agree. |
| `replace_ticket_types` | Upserts by id and removes ticket types that were dropped. Refuses to remove one with sales, or to cut a quantity below what's already sold. |
| `transition_event` | Changes status and writes the moderation log entry in one step. It only moves an event from an expected status, so two admins acting at once can't both succeed; the loser gets a 409. |
| `set_going` | Opts a member in to an event's Who's Going, checking everything in one step: the event is published, enabled, Sheltüh-ticketed and hasn't ended; the member isn't suspended (checked before the profile, so a suspended member without one still gets `suspended`); they have a profile; and a `paid` order for the event has their verified email (case-insensitive). Share-locks the event, then the profile, so an unpublish or profile deletion can't interleave. A suspension recorded mid-call can't be locked in advance, but every count and list filters suspensions at read time. Idempotent. Returns `going`, `event_unavailable`, `suspended`, `no_profile` or `not_eligible`. |
| `take_rate_limit` | Records one hit on a member's `(user, bucket)` counter and says whether it's within the limit for the window. One upsert, so concurrent requests can't both take the last slot. |
| `set_external_going` | "I'm going" on an external event: share-locks the event row, then re-checks it is published, external and not ended in the same step as the insert. Idempotent. Returns `going`, `event_unavailable` (404), `not_external` (409), `ended` (409) or `user_unavailable` (the account was deleted mid-call; 401). |
| `unset_external_going` | Deletes the member's tap; works in any event state. Idempotent. |
| `external_going_state` | One row for a published event: `open` (external and not ended), the count (0 when not open) and whether the given member is going. The threshold is applied by the handler. |
| `set_event_interest` | Ticketless "I'm going" on a Sheltüh-ticketed event (`20261231000000_event_interest.sql`): share-locks the event row, then re-checks it is published, Sheltüh-ticketed and not ended in the same step as the insert. Idempotent. Returns `interested`, `event_unavailable` (404), `external` (409), `ended` (409) or `user_unavailable` (the account was deleted mid-call; 401). |
| `unset_event_interest` | Deletes the member's tap; works in any event state. Idempotent. |
| `event_interest_state` | One row for a published event: `open` (Sheltüh-ticketed and not ended) and whether the given member tapped. The count is read by `GET /events/{id}/going` (`INTERESTED_COUNT` in `lib/server/handlers/going.ts`), which applies the threshold. |
| `purge_social_data` | Retention: deletes Who's Going opt-ins 30 days after their event ended, withdrawn declines of member follow requests after 30 days, profile moderation log entries after 2 years, username change clocks that never completed a claim and then username holds once they've run out (clock rows before name rows, the order claims lock them in; see "Usernames"), follower-email unsubscribe tokens after 90 days, report photos no report references (after a day unused), rate-limit rows idle for a day, external "going" taps and ticketless "I'm going" taps (`event_interest`) 30 days after their event ended, conversations (with their messages) 12 months after their last message, resolved reports 2 years after resolution, pair records with no conversation 12 months after the pair's first request, and the waitlist (see "Waitlist": entries 30 days after their event ended, unconfirmed entries 8 days after their last link, entries 30 days after their person left, expired confirmation links after a week). Idempotent. Scheduled daily with Supabase Cron (`docs/supabase-setup.md`), not by a migration. |
| `retention_jobs`, `retention_jobs_scheduled` | The retention jobs as `(job_name, schedule, command)` (four since `20270101000200_retention_jobs_account_deletions.sql`), the list `20261231000100_retention_jobs.sql` schedules with `pg_cron` and `lib/server/retention-jobs.ts` mirrors; and whether every one of them is in `cron.job` now, active, on its schedule and with its command (false without `pg_cron`; `cron.job` is read through `execute`, so the function exists on a database without it). Neither is `security definer`. |
| `request_conversation` | A first message to the member behind an `attendeeId`, checked in one step: the sender isn't suspended and is opted in to the same event, which is open; the recipient isn't suspended; neither blocks the other; the pair has no conversation yet and none on record (`conversation_pairs`: a pair whose conversation went with a deleted profile is `unavailable`); the sender is within both rate limits; and the recipient is within their cap on requests received (over it, `unavailable`). Locks the sender's profile first (`for no key update`, so it doesn't block the other member's FK checks and mutual requests can't deadlock). Two members requesting each other at once: the pair's primary key makes the second insert fail, which rolls back its rate-limit hits (and the recipient's count) and returns `exists` (409). The recipient's profile or account deleted mid-call is `unavailable`. Returns `sent`, `sender_suspended`, `not_going`, `unavailable`, `self`, `exists` or `rate_limited`. |
| `send_message` | Locks the sender's profile, then the conversation, then checks visibility (blocks, the other member's suspension, a declined request), that the sender isn't waiting on their own request, and the rate limit, before inserting. A reply to a request accepts it; a reply and a decline racing can't both win. Returns `sent`, `sender_suspended`, `not_found`, `awaiting_reply` or `rate_limited`. |
| `file_report` | Checks the reporter is in the conversation (and the message is the other member's), takes the rate limit and copies the evidence into the report in one step. Key-share-locks the conversation, then the message, when it finds them, so a profile deletion or retention purge waits for the report; one already under way means the report finds nothing (`not_found`, 404). The reported account deleted mid-call (a foreign-key failure) or a deadlock with an account deletion is also `not_found`, never a 500. |
| `create_block` | Blocks, in one step, only a member the blocker can currently see: the other member of a conversation visible to them, or of a request they declined; or an `attendeeId` on a Who's Going list they may view right now (event published, enabled and not ended; blocker has a profile and isn't suspended; attendee isn't suspended; neither blocks the other). Anything else is `not_found`. Snapshots the display name, takes the rate limit, and inserts; a block the blocker already has comes back unchanged with the same result. Returns `blocked`, `not_found`, `self` or `rate_limited`. |
| `resolve_report` | Closes an open report only (a second admin gets 409); `suspend` also records the suspension in the same step. `action` closes an event report as actioned and suspends nobody; `suspend` for an event report, or `action` for any other, is `not_applicable` (400). The four-argument call the previous app makes; a wrapper over `resolve_report_seen` with no count. |
| `resolve_report_seen` | `resolve_report` with how many additions the admin was looking at (`additionsSeen`; null: not checked). More than that now is `changed` (409 `report_changed`) and nothing is closed. Locks the report, then counts; whoever adds to a report locks it first, so an addition is either counted or, finding the report closed, filed as a new one. |
| `file_event_report` | A report about an event: a published one, or one the reporter holds a ticket for (`member_held_tickets`) or has a refunded or oversold order for by confirmed email (else `not_found`, the unknown-id answer); not their own (`self`); an open one by the same reporter about the same event is returned with this added to it (`already_open`, `add_to_open_report`; two at once: the unique index makes the second find the first); then the reports rate limit and the insert, with a copy of the title. Key-share-locks the reporter's account, then the event. Returns `filed`, `already_open`, `not_found`, `self` or `rate_limited`. |
| `add_to_open_report` | Adds a reason and details to a reporter's open report (locked by the caller), under the reports rate limit (`rate_limited`: not added). Nothing they hadn't already said adds nothing and uses no allowance. |
| `profile_interests_ok` · `profile_links_ok` | Immutable: `profile_extras`' check constraints. |
| `add_favourite` | Favourites a published event, idempotently, within the per-account cap (favourites of published events only: hidden ones don't count). A transaction-scoped advisory lock on the account serialises one member's adds, so concurrent requests can't both take the last slot. Returns `added`, `exists`, `not_found` or `limit`. |
| `take_event_rate_limit` | `take_rate_limit`'s fixed-window counter, keyed on an event instead of a member. Once a live window is over the limit it refuses with a plain read and writes nothing, so a flood isn't a write per request. |
| `record_outbound_click` | Counts one click on an external event's ticket link: the event must be published and external (`not_found` otherwise); then the event's per-minute cap (`take_event_rate_limit`, bucket `outbound`; a refused click flags the day `cap_reached`: the first refusal writes the flag, and every later one is plain reads, the cap's counter and then the flag, with no write, row lock or transaction id, `20261022000200_external_ticketing_hardening.sql`); then one upsert increment. Like `record_view`, no row lock on the event and no exception block. Returns `recorded`, `not_found` or `rate_limited`. |
| `record_view` | Counts one view: the event must be published; the source is bucketed (unknown → `other`); a code that's one of the event's tracking codes makes it `tracking` under that code (any other code is ignored); then the event's per-minute cap (a refused view records the day in `event_view_cap_days`; after the first, that's a no-op); then one upsert increment. No row lock on the event and no exception block, to keep the hot path to two small upserts. Returns `recorded`, `not_found` or `rate_limited`. |
| `create_tracking_link` | Adds a link to an event the organiser owns, under an advisory lock on the event (so the 20-link cap holds under concurrency, without locking the events row that checkouts share-lock). Returns `created`, `not_found`, `limit`, `label_taken`, or `code_taken` (the API retries with a fresh code). |
| `create_promo_code` | Adds a promo code to an event the organiser owns, under an advisory lock on the event as `create_tracking_link`. Returns `created`, `not_found`, `code_taken` or `limit` (20 per event). |
| `promo_code_uses`, `promo_code_state`, `lock_promo_code` | A code's uses (paid orders, and pending ones with something to pay); its state at a time: `off`, `ended`, `used_up` or `active`, in that order; and the state with the code's row locked first, `unknown` for another event's code (the `orders_promo_code` trigger and `confirm_free_order`; see "Promo codes"). |
| `grant_host_plan_comp`, `end_host_plan_comp` | Give (replacing any running) and end an organiser's free Pro access, with the organiser row locked and an entry on its log (`pro_access`, with the reason). `granted`, `unchanged`, `not_approved` or `not_found`; `ended`, `unchanged` or `not_found`. |
| `due_transfer_orders`, `claim_due_transfers`, `begin_transfer_create`, `finish_order_transfer`, `flag_transfer_after_refund`, `admin_transfer_action` | Delayed payouts (see that section). `due_transfer_orders(p_delay)` is the one definition of which orders may be transferred. `claim_due_transfers` leases due transfers with `skip locked` (creating the row of a newly due order on the spot) and fails a transfer whose lease lapsed on its last attempt. `finish_order_transfer` records an outcome (lease-checked; `sent` is always recorded and rechecks the order under its lock; on a row an admin cancelled it keeps it cancelled, stores the transfer and opens a `transfer_reversal_required` exception, `reason: transfer_after_cancel`). `begin_transfer_create` is the worker's last step before it asks Stripe to create the transfer: under the order's lock it re-checks the order (paid, nothing refunded) and the lease and sets `create_started`. `flag_transfer_after_refund` cancels an unsent transfer Stripe was never asked to create (full refund) or holds it (partial), holds one whose create may have reached Stripe and opens a `transfer_reversal_required` exception (reason `refunded_outcome_unknown`), or opens that exception for a sent one. `admin_transfer_action` is retry, release or cancel, guarded by the expected status. Lock order: the payment intent, the order, the transfer. |
| `refresh_trending` | Rebuilds the trending snapshot in one step (see "Trending"): an advisory lock serialises concurrent runs, the old rows are deleted (not truncated, so readers are never blocked and see the previous snapshot until it commits), and the eligible events are scored and ranked. Takes an optional `now` (tests). Returns `eligible` and `ranked` counts. |
| `trending_day_utility`, `trending_decay`, `trending_shrink`, `trending_proximity` | The trending formula's parts, immutable, so the SQL is the formula's only definition (tests call them directly). |
| `set_event_curation` | An admin's boost and exclusion for any event, any status: key-share-locks the event, then locks its curation row; nothing changing is `unchanged` (nothing logged); otherwise the update and a `curated` moderation log entry (admin, reason, old and new values), in one step. Returns `updated`, `unchanged` or `not_found`. |
| `purge_analytics` | Retention: deletes view and outbound-click counters for days over 25 months ago and per-event rate-limit rows idle for a day, and, for events that ended over 25 months ago, the check-in log and the tickets' `checked_in_at`. Idempotent. Scheduled daily with Supabase Cron (`docs/supabase-setup.md`). |
| `release_tickets` | The organiser's "Release more tickets" (`POST /events/{id}/ticket-types/{id}/release`; `20261113000000_release_tickets.sql`; see "Releasing more tickets"). Share-locks the organiser (owned by the caller, else `not_found`; not approved, `not_approved`), locks the event (for no key update, so it also excludes `fulfil_order` and seat holds, which share-lock it) and the ticket type (for update), and rechecks under them: the event is theirs and published (`not_published`), not ended (`ended`), Sheltüh-ticketed (`external`), the tier isn't seated (`seated`), the new total is above the current one (`not_increase`) and at most the cap the API passes (`too_many`), then the event's `ticket_releases` allowance (`take_event_rate_limit`, 10 per 24 hours) and the organiser's (`take_rate_limit`, 30 an hour), both `rate_limited`, taken last so refusals cost nothing; a null actor is `not_found`, a null quantity or limit raises. It raises `quantity_available` only, bumps the event's `updated_at` (an admin's older edit is stale) and logs an `edited` entry with `ticketTypes {old, new}` (only the changed tier, `[{id, name, quantityAvailable}]`) by the organiser's account. Returns `result`, and the tier's `total` and `sold`. Not security definer; search_path pinned. |
| `set_ticket_lock` | The organiser's "Opens when the ticket above sells out" toggle (`PUT /events/{id}/ticket-types/{id}/lock`; `20261117000000_ticket_release_lock.sql`; see "Sequential ticket releases"). Locks as `release_tickets` (organiser share, event no key update, ticket type for update) and rechecks under them: the event is theirs (`not_found`), the organiser approved (`not_approved`), the event published (`not_published`), not ended (`ended`), Sheltüh-ticketed (`external`). Asking for what the tier already has is `unchanged` (nothing written, no allowance used). Turning it on for a seated tier is `seated`, for the tier with none above it `first_tier`. Then the organiser's `ticket_locks` allowance (30 an hour) and the event's (10 per 24 hours), `rate_limited`, taken last and in that order, so retries refused by the organiser's limit never spend the event's. Sets the flag, bumps the event's `updated_at` and logs an `edited` entry with `ticketTypes {old, new}` (only the changed tier). Allowed on a tier with sales. Returns `result`, and `locked`, `blocker_id`, `blocker_name` (whether the tier is waiting now, and for which tier). Not security definer; search_path pinned. |
| `ticket_type_locks` | The one definition of which tiers of an event are waiting: `opens_after_previous` is set, there is a tier above (by `position`) that tier has no `sold_out_at`, and something in it is still free to buy: unsold and not held by a live checkout (general admission holds since `20261230000000_ga_ticket_holds.sql`; seats for a seated tier). Returns `(ticket_type_id, blocker_id, blocker_name)`. Used by `orders_tiers_open`, the event reads (`opensAfter`), the checkout's early check and `set_ticket_lock`. Stable; search_path pinned. |
| `check_in_ticket` | One scan, in one step (see "Check-in"): the event must be the organiser's (`not_found`; for an admin, the API passes the platform-managed organiser's id); a hit on the account's `check_in` allowance (`rate_limited`, nothing logged); then, under an advisory lock on (event, request id), a request id already logged returns its original result unchanged, or `conflict` (nothing logged; the API's 409) if the submitted code doesn't resolve to the logged one. Otherwise: a code that isn't one of the organiser's tickets is `invalid`; another of their events' tickets is `other_event`; else it share-locks the order, then locks the ticket (`for update`), and decides `not_admissible` (order not `paid`), `already_checked_in` (with the first time, and `admission_id`: the ticket's current admission, for undo) or `admitted` (sets `checked_in_at`; `admission_id` is the new row). Every result but `not_found`, `rate_limited` and `conflict` logs exactly one row. Ids returned are public ids. Also returns the ticket's seat (section, row, seat, kind) when it has one. |
| `undo_check_in` | Reverses an admission (an `admitted` log row of the event, by its `public_id`) with a reason: same ownership check, allowance and locks as `check_in_ticket`. Returns `undone` (clears `checked_in_at`, logs an `undone` row with the reason), `not_found`, `not_checked_in` (already undone), `superseded` (admitted again since: undo the newer one) or `rate_limited`. Only `undone` logs a row. |
| `take_order_detail_budget` | Adds the rows a page of the Orders view is about to serve to the account's `private.order_detail_views` row for the event and UTC day, in one upsert, unless that passes the daily limit (25,000, passed in by the API): then nothing is written and it returns false and the API serves nothing (429 `daily_limit`). Nothing is written for 0 rows (`20261122000000_order_buyer_details.sql`). |
| `record_order_export` | The Orders CSV's audit, rate limit and budget in one step: a hit on the account's `order_exports` bucket (`take_rate_limit`, 10 an hour), then `take_order_detail_budget` for the export's row count, then, within both, the `private.order_detail_exports` row. Returns `recorded`, `rate_limited` or `budget_exceeded` (nothing written beyond the hit). The API reads the rows and sends the file only after `recorded`, so an export that can't be logged is not served. |
| `place_free_order` | A member's free order, created and fulfilled in one step under an advisory lock on (event, person): the per-person cap, then the daily allowance, then `fulfil_order`. A refusal or sell-out writes nothing (beyond a refusal count). Returns `paid`, `person_event_limit`, `member_daily_limit` or `sold_out`. `20261122000000_order_buyer_details.sql` added a trailing `p_buyer_name text default null` (stored as `orders.buyer_name`; the old argument lists still work, and `request_free_order` keeps its 13-argument delegating form). |
| `request_free_order` | A guest's pending free order: the platform's hourly and 24-hour caps (read-only), then, under an advisory lock on the address, the hourly link limit, then a hit on each platform cap. Returns `requested`, `address_limited`, `platform_limited` or `platform_daily_limited`. (The previous 13-argument form delegates to it with the same daily cap, for the deploy window; the app doesn't call it.) `20261122000000_order_buyer_details.sql` added a trailing `p_buyer_name text default null` (stored as `orders.buyer_name`; the old argument lists still work, and `request_free_order` keeps its 13-argument delegating form). |
| `place_free_order_once`, `request_free_order_once` | `place_free_order` / `request_free_order` (or their seated forms, when seats are passed) once per `Idempotency-Key` (`20261225000000_free_order_keys.sql`; see "Checkout idempotency", "Free orders"): an advisory lock on the key, `existing` if it has an attempt already (nothing written), otherwise the booking and, last, its attempt row in the same transaction. A refusal records no attempt. Return what they call returns, or `existing`; the second also `client_address_limited` (one visitor's limit for one address, taken with the booking), nothing written. |
| `renew_free_order_link`, `claim_free_order_link` | A guest's link under an `Idempotency-Key`, sent once (same migration). Renew: for a repeat whose booking's link was never sent, a new token (24 hours from now) on the pending order, returning what the email needs; one row of nulls otherwise. Claim: just before the email goes out, true for the order's current token only, and marks the link sent, after which it can't be renewed; the same token can claim again, for when the answer was lost. Both lock the attempt, then read or update the order. |
| `confirm_free_order` | Confirms by token hash: locks the order, then (event, person), then the event (share) to check every ticket type is still free (or made free by the order's promo code at the full price it still has), then that code, then `fulfil_order`'s locks. Idempotent within the link's 24 hours. Returns `confirmed`, `already_confirmed`, `expired_confirmed`, `not_found`, `expired`, `unavailable`, `ended` (the event ended before the link was confirmed: read before the allowance, and again under the event's share lock), `person_event_limit`, `no_longer_free`, `promo_code_used_up` (its promo code has no use left right now: the order is left as it was; `20261228000000_promo_codes.sql`), `tickets_held` (enough are unsold, but in other people's checkouts, "General admission holds": the order is left as it was; `20261230000000_ga_ticket_holds.sql`), `promo_code_unavailable` (its promo code was turned off), `seats_taken` (a seated order's seats went to someone else since the link was sent) or `sold_out` (the last six mark the order `failed`). A seated order takes the seat lock before the order row. |
| `purge_operational_data` | Retention for free-ticket and outbox data (see "Free tickets" and "Payment flow"); sent outbox jobs after 90 days, failed ones after a year; per-client counters (`client_rate_limits`) idle for a day; account invites 90 days after they were accepted, revoked or expired (`account_invites_deleted`, `20261108000000_account_invites.sql`); early refund rows and refund status marks 35 days after their last update; resolved payment exceptions 2 years after resolution (open ones never); checkout attempts 2 days after creation, first failing any order a failed attempt kept pending with no session recorded (no Checkout Session lives that long); organiser links 90 days after they were used or cancelled, or expired (`organiser_invite_links_deleted`, `20261111000500_organiser_invite_links.sql`); general admission holds that lapsed more than a day ago (`ticket_holds_deleted`, and the limits' log `ticket_hold_log_deleted`: `20261230000000_ga_ticket_holds.sql`, which drops and recreates the function for the new columns). Idempotent; Supabase Cron daily. |
| `begin_checkout_attempt` | Claims an `Idempotency-Key` for one request from one client key (see "Checkout idempotency"): insert-or-lock the attempt row, then `mismatch`, `other_client` (the attempt's client key differs; nothing given out or changed), `in_progress` (live lease; seconds left), `replay` (order, URL, hold expiry), `expired`, `completed` (with the order's status), or `create` under a 90-second lease (a new key, or a retry of a failed one). A new key's row and its limits are one subtransaction, so a limit refusal (`client_event_limit`, `client_all_limit`) writes nothing; `alert_queued` says the event's checkout circuit breaker queued an ops alert. A retry reuses a still-pending order with no session that's young enough (`reused`), else takes the limits again and releases the old pending order (seats freed). Lock order: the attempt row, the limit counters, then the seat lock and the order when releasing. |
| `finish_checkout_attempt` / `fail_checkout_attempt` | Lease-checked (`lost` otherwise, changing nothing). Finish locks the attempt, then the order: records the session on the still-pending order and opens the attempt (`open`), or fails the attempt if the order stopped being pending (`order_closed`). Fail releases the lease and, when asked, the order (`release_checkout_order`: a seated order through `release_seat_holds`, a general admission one directly). |
| `take_checkout_attempt` | General admission paid checkout limits: per client (skipped for a null key) 'checkouts:<event id>' then 'checkouts' (refusals: `event`, `all`; a refusal keeps no hit), then the event's alert-only circuit breaker, its 'checkouts' bucket (`take_event_rate_limit`): crossing it refuses nobody but queues an ops alert (`queue_checkout_surge_alert`), at most one per event per window (bucket 'checkout_surge_alert') and 10 a day platform-wide (bucket 'ops_alerts_checkout_surge', apart from the payment exceptions' 20). Returns `ok`, `surge` (ok, alert queued), `event` or `all`. `take_checkout_limits` picks it or (seated) `take_seat_hold_attempt`. |
| `create_account_invite` | An admin's invite (see "Account invites"): marks the address's expired pending invite `expired`; refuses an address with a pending invite (`already_invited`) or, for an organiser invite, one whose account already owns an organiser (`already_organiser`); then a hit on the admin's hourly allowance (`account_invites`) and the platform's daily one (`account_invites_daily`) and the insert, in one subtransaction, so a refusal keeps neither hit and two admins inviting the same address at once can't both succeed (the unique index; the loser is `already_invited`). Returns `created` with the id, or the refusal. |
| `account_invite_inviter_is_admin` | Whether an invite's `invited_by` still has `app_metadata.role = 'admin'` (false when null: the account was deleted). An invite whose inviter isn't is dead: read as revoked by `view` and `/invites/me`, and marked revoked by the three functions below. |
| `resend_account_invite` | Locks the invite; only a pending or expired one (`not_pending`; also when its inviter is no longer an admin, which marks it revoked), not within a minute of the last send (`too_soon`); the same allowances, taken only when it's resent; a new token hash, 14 days from now, link count reset, status pending again (`already_invited` if the address has another pending invite by then). |
| `issue_invite_account_link` | The invite page's "Create account", by token hash: locks the invite; `not_found`, `used`, `revoked` (also when its inviter is no longer an admin, which marks it revoked), `expired`; `has_account` when the address already has a confirmed account; `limit` past the per-link cap; otherwise counts one request and returns the address. |
| `accept_account_invite` | The invitee's acceptance: locks the invite; the caller's verified email must equal its address, ignoring case (`not_found` otherwise, revealing nothing); the same account again is `already_accepted` (idempotent), another one `used`; `revoked` (also when its inviter is no longer an admin, which marks it revoked), `expired`. An organiser invite inserts the organiser, approved, reviewed by the inviting admin, owned by the caller (`on conflict (owner_user_id) do nothing`: an account with an organiser, or an application committed meanwhile, is `has_organiser`, nothing written), and logs `invite_accepted`; then marks the invite accepted, in one step. |
| `create_organiser_invite_link` | An admin's organiser link (see "Organiser links"): a hit on the admin's hourly allowance (`take_rate_limit` `organiser_invite_links`, 20) and the platform's daily one (`take_platform_rate_limit` `organiser_invite_links_daily`, 50) and the insert, in one subtransaction, so a refusal (`rate_limited`) keeps neither hit. Returns `created` with the id. |
| `join_with_organiser_invite_link` | A signed-in, verified caller's join, by token hash (see "Organiser links"): locks the link; `unavailable` when there's none, or it's used by another account, cancelled or expired, or its creator is no longer an admin (`account_invite_inviter_is_admin`; then it's marked cancelled, `cancelled_by` null); `already_joined` (the organiser) for the account that used it. Then locks the caller's organiser row: approved → `already_organiser`; rejected (taken down included), or pending with a `suspended` entry on its log (taken down, then resubmitted) → `rejected`; both with the link left active; pending otherwise → approved as submitted (`reviewed_by` the link's creator); none → a new approved organiser (the typed name and categories, the caller's verified email as `contact_email`, an empty bio), `details_required` without them, `conflict` when an application committed meanwhile (`on conflict (owner_user_id) do nothing`). Logs `invite_accepted` (status null or pending → approved), marks the link used and queues the admins' `organiser_joined` email (`on conflict` on the per-organiser active-job index: nothing if a job for it is already waiting or being sent), in the same transaction. |
| `claim_outbox_jobs`, `finish_email_job`, `resend_email_job`, `admin_resend_email_job` | The email outbox: lease due jobs of any kind (optionally one order's, or one kind) with `skip locked` (an expired lease is taken again; one that expired on the 6th attempt fails), record an outcome only for the current lease holder, and an admin resend of a ticket email (not while leased, not twice in 5 minutes; a waitlist email is `not_found`). `admin_resend_email_job` takes a hit on the admin's hourly allowance only when the resend is queued, in the same transaction (over it: `rate_limited`, nothing changed). `claim_email_jobs`, the earlier form, now claims ticket emails only and is kept for the deploy window (see "Not built yet"). |
| `mask_email` | Immutable: `mia@example.com` → `m***@example.com` (the first character, then the domain from the last `@`; `***` without one), `maskEmail`'s (`lib/server/email-address.ts`) rule exactly (`tests/server/order-email-change.test.ts` checks they agree). What the email change log stores. |
| `order_email_change_block` | Stable: the one definition of why the paying browser can't change an order's email now, or null when it can (see "Buyer email checks"): `not_found`, `not_card_order` (`total_cents` 0), `not_paid` (any status but `paid`), `changed_by_support` (any `admin` row in `order_email_changes`: only support changes it from then on), `ended` (`ends_at <= now()`, or no event), `scanned` (any `admitted` row in `ticket_check_ins` for one of its tickets, even if undone since, except a ticket the buyer sent to someone who accepted it: the recipient's scan isn't the buyer's; `20261203000000_ticket_transfers.sql`), `already_changed` (a `buyer` row in `order_email_changes`). Read by `GET /orders/by-session/{id}` for the paying browser and again under the locks by the change. |
| `change_order_email`, `buyer_change_order_email`, `admin_change_order_email` | A paid order's email change in one step (`20261130000000_order_email_changes.sql`; see "Buyer email checks"). Locks the order's `ticket_email` outbox job, then the order (both `for update`: `finish_email_job`'s order, so a change and the email worker can't deadlock; a job queued after the first look is taken only if free, else `busy`); then `not_found`, `not_card_order`, `not_paid`; for the buyer, `order_email_change_block` and an address with a confirmed, undeleted account other than `p_caller_id` (`account_email`); the same address ignoring case is `unchanged` (nothing written). Otherwise sets `buyer_email`, clears `tickets_emailed_at`, logs both addresses masked, and makes the ticket email pending again (due now, attempts 0, lease, error and `sent_at` cleared; a missing job, purged after 90 days, is inserted): a worker mid-send loses its lease, so its finish is `lease_lost`. A lost race on the one-change index is `already_changed`, undone. A malformed address raises 22023. `admin_change_order_email` finds the order by its ticket email job (`not_found`), skips the buyer's checks, needs a reason, and takes a hit on the admin's `order_email_changes` allowance (`take_rate_limit`, 20 an hour) only for a change made, last, in a subtransaction (`rate_limited` undoes the change). Returns `changed`, `unchanged` or the refusal (and the admin form, the order id). Not security definer; search_path pinned. |
| `email_outbox_health(p_overdue_after)` | Per outbox kind: due, overdue (due, or leased by a worker that died, for longer than `p_overdue_after`), the oldest overdue job's age in seconds, waiting, sending, expired leases, failed and failed in the last 7 days. Sent jobs aren't read. Counts only; `GET /api/admin/emails/health` and the SQL editor (`20261109000300_email_outbox_health.sql`). |
| `waitlist_join_state` | Whether an event's waitlist takes joins: `open` (published, Sheltüh-ticketed, not ended, has ticket types and every one is sold out), else `not_found` (missing or not published), `external`, `ended` or `not_sold_out`. |
| `join_waitlist` | A member's join with their own verified email (the API checks it's theirs): on the list at once, idempotently (`already_joined`); someone who left, or never confirmed, joins again at the back. An entry already on the list is linked to the member's account only if its address is exactly theirs (ignoring case), never by a normalised match (`+tag`, Gmail dots). Returns `joined`, `already_joined` or a `waitlist_join_state` refusal. |
| `request_waitlist_join` | Anyone else's join: the event's state; the platform's hourly and daily caps (read-only, before anything about the address); then under an advisory lock on the address: already on the list (`already_joined`, nothing recorded), the address's hourly cap (`address_limited`), taking both platform caps, and a pending entry with the confirmation token's hash. Returns `requested`, `already_joined`, `address_limited`, `platform_limited`, `platform_daily_limited` or a state refusal. |
| `confirm_waitlist_join` | Confirms by token hash: locks the token, then the entry. Returns `joined`, `already_joined`, `not_found`, `expired`, `used` (confirmed before, and left since) or `closed` (the event isn't published, is external or has ended; it needn't still be sold out). |
| `leave_waitlist` | Takes the entry behind a leave token off the list, idempotently (`left`, or `not_found`). |
| `notify_waitlist` | Queues "tickets are available again" emails for an event with tickets left (see "Waitlist"): target 3 per ticket left, at most 100, within a 12-hour window; only the shortfall from people told in the window is queued, so calling it again is a no-op until more tickets free up or the window passes. People never told first, then join order; skips buyers (paid orders, by normalised address), people with an email still waiting, and stops at 500 a day platform-wide. Advisory lock per event. Called at commit by deferred constraint triggers on `ticket_types` (insert with tickets; update leaving more tickets than before) and `events` (status becomes `published`). The triggers catch any error from it and raise a warning instead (event id and SQLSTATE only), so queueing emails can never fail the refund, edit or approval that freed the tickets. |
| `edit_organiser_profile` | An approved organiser's profile edit (`PATCH /organisers/me`): locks the organiser row, checks it's still approved (`not_approved` → 409), writes only the fields sent whose value really changes (the featured video as `"provider:id"`), and appends their old and new values to `organiser_profile_edits`, in one step. A no-op edit writes nothing. Returns `updated`, `unchanged`, `not_approved` or `not_found`. |
| `admin_remove_featured_video` | An admin removes an organiser's featured video (any status): locks the organiser row (for update), clears it and logs a `profile_edit` by the admin with the reason. Returns `removed`, `unchanged` (none: nothing logged) or `not_found`. |
| `put_organiser_logo` | An approved organiser's logo (`PUT /organisers/me/logo`, already re-encoded): locks the organiser row (for no key update), checks it's still approved (`not_approved` → 409: nothing written), writes the logo, bumps the organiser's `updated_at` and logs a `profile_edit` by the owner (`logo`, old and new version), in one step. Returns `updated`, `not_approved` or `not_found`. |
| `delete_organiser_logo` | The organiser removes their logo, any status: locks the organiser row, deletes it, bumps `updated_at` and logs it. Returns `deleted`, `unchanged` (none: nothing written) or `not_found`. |
| `admin_remove_organiser_logo` | An admin removes an organiser's logo (any status), with a reason: as `delete_organiser_logo`, logged as a `profile_edit` by the admin with the reason (`byStaff`). Returns `removed`, `unchanged` (none: nothing logged) or `not_found`. |
| `put_organiser_cover` · `delete_organiser_cover` · `admin_remove_organiser_cover` | The cover image's writes (`PUT` / `DELETE /organisers/me/cover`, `POST /admin/organisers/{id}/remove-cover`), exactly as the three logo functions: the organiser row locked (for no key update) before the cover row, approval re-checked for an upload (`not_approved` → 409: nothing written), `updated_at` bumped, a `profile_edit` logged with old and new version (`cover`; by the admin, with the reason, for a removal). Return `updated` / `deleted` / `removed`, `unchanged` (no cover: nothing written) or `not_found`. |
| `set_organiser_tags` | An approved organiser's profile chips (`PUT /organisers/me/tags`, already checked by the API): locks the organiser row (for no key update), checks it's approved (`not_approved` → 409), writes only the columns that really change (`profile_tags`, `custom_tags`) and logs a `profile_edit` with their old and new values joined with ", ", in one step. A no-op writes nothing. Returns `updated`, `unchanged`, `not_approved` or `not_found`. |
| `admin_remove_organiser_custom_tags` | An admin clears an organiser's own words (any status; the list items stay), with a reason, logged as a `profile_edit` by the admin (`byStaff`). Returns `removed`, `unchanged` (none: nothing logged) or `not_found`. |
| `organiser_custom_tag_ok` | Immutable: one own word passes the database's structural floor (2–24 characters, trimmed, no double spaces, none of `@ # . / : \ < >` or their fullwidth forms, no control, format or separator characters or any other assigned default-ignorable one (the Hangul fillers, the combining grapheme joiner, U+17B4–17B5, U+180B–180F), no emoji building blocks). Called by the trigger `organisers_custom_tags_valid` for newly added words only, so tightening it never blocks an unrelated update. The API's `parseCustomTag` is stricter. |
| `member_profile_visible` | The one rule for seeing a member profile (stable SQL): the member behind a `profileId` if the viewer has a profile, neither is suspended, neither blocks the other, and the profile is visible or the viewer's own; else null. Used by every read and write by `profileId`; the API also requires a verified email. |
| `file_profile_report` | A report about a profile: key-share-locks both accounts, then the profile; only one the reporter can see now (`member_profile_visible`) or a member they've blocked (else `not_found`, the unknown-id answer); an open profile report by the same reporter about the same member is returned with this added to it (`already_open`, `add_to_open_report`; the copies stay as first taken; two at once: the unique index makes the second find the first); then the reports rate limit, the photo and cover copied once per distinct image (`report_photos`, upserted in hash order so a concurrent purge skips them and two reports can't deadlock), and the insert (`target_type` `profile`). Returns `filed`, `already_open`, `not_found`, `self` or `rate_limited`. |
| `create_block_by_profile` | `create_block` for a profile the blocker can see now (`member_profile_visible`); same snapshot, rate limit and results. |
| `join_event_chat`, `leave_event_chat` | Joining an event chat (see "Event chat"): key-share-locks the account first (as `delete_account`), refuses `suspended`, `not_found` (not published, or tickets sold elsewhere), `chat_off`, `not_open`, `ended`, then for anyone but the host (never null: an event with no organiser account has none) `no_profile` and `no_ticket` (`member_held_tickets`); already in it is `joined` with nothing used; otherwise the `event_chat_joins` allowance, then the row (a rejoin clears `left_at`). Leaving sets `left_at`; always allowed. |
| `send_event_chat_message` | A message: account, then the retry check (the same `client_id`: `duplicate` with the first message, nothing used), then the event, the membership (key share: a profile or account deletion waits; a leave or timeout doesn't, so one racing the send can land just after it), mute, ticket, then the chat row for no key update (off or locked: `chat_off`), `posting_closed`, a member's link (`link`), then the allowances (`event_chat_messages_minute`, `_hour`, and the event's `event_chat_messages`, which the host and admins skip) in one block that a refusal rolls back, then `seq = last_seq + 1` and the insert. The chat row's lock is held to commit, so numbers are given out and saved in order: a poll that has seen `n` has seen everything up to `n`. |
| `set_event_chat_message_hidden`, `mute_event_chat_member` | The host's (`is_event_chat_host`: the event's organiser's account, approved) or an admin's moderation; anyone else is `not_found`. Hiding writes a removal and the log; a host can't show what an admin or reports hid (`hidden_by_sheltuh`). A timeout is never the host's or the actor's own (`host`, `self`). The host's changes share an allowance (`event_chat_moderation`, 120 an hour: `rate_limited`; a no-op uses none; admins' aren't limited). Lock only the message or the member row (then the host's rate-limit row). |
| `set_event_chat_settings`, `set_event_chat_lock` | The host's switch (share-locks the organiser: approved, else `not_approved`; `external`; `locked`; the `event_chat_settings` allowance, not for admins), and an admin's lock (off, and the switch refuses to turn it on) and unlock (stays off). Both logged. |
| `file_event_chat_report` | A report about a chat message by someone who is or was in that chat (else `not_found`; their own: `self`): copies of the message, up to `p_context` either side and display names; one open per reporter and message (`already_open`, `add_to_open_report`); `p_auto_hide` different reporters (reports not dismissed) hide it (`hidden_by = 'reports'`, logged `auto_hide`), counting only those in the chat now, since before the message was sent, not suspended and (`p_needs_ticket`) holding a ticket by their confirmed email or a transfer; never the host's own message (its reports stay open in the queue). |
| `create_block_by_chat_member` | `create_block` for a `chatMemberId` in a chat the blocker is (or was) in; the same 404 rules (suspended either side, already blocked either way) and rate limit; never that chat's host (`host`: 400 `cannot_block_host`). |
| `purge_event_media` | Daily (`purge-event-media`, `20270107000100_retention_jobs_event_media.sql`): every chat whose event ended more than 90 days ago (members, messages, removals with it), removals after 2 days, the moderation log after 2 years. |
| `request_conversation_by_profile` | A first message by `profileId`: the profile must be visible to the sender (`unavailable` otherwise, 404); picks the soonest open event both are opted in to (`not_going` if none) and hands over to `request_conversation` with that attendeeId, so every other rule is the same code. |
| `admin_remove_profile_content` | An admin removes a member's photo, bio, Instagram handle, username, cover and/or links (Spotify included): locks the account (`auth.users`, key share, so its deletion waits rather than deadlocks), then the profile (no key update), then the photo, then the username clock and name; removes only what's there; a username is held for 30 days and the member's clock restarts (typo window closed); logs the fields, admin and reason in `profile_moderation_log`. Returns `removed` (with the fields), `unchanged` or `not_found`. |
| `member_username_key` · `member_username_ok` | Usernames' lookalike key (`.` and `_` dropped, then i/1 → l, 0 → o, rn → m: the ASCII part of `skeleton()` in `lib/lookalikes.ts`) and the database's structural floor of a name (3–20 of a–z 0–9 _ ., no leading or trailing `.`, no `..`, a letter, at most 4 digits, no "sheltuh" in the key). Immutable. |
| `member_username_state` | A member's username and `changeable_at` (null when a change is allowed now): the only reader of the 30-day / 24-hour rule. |
| `claim_member_username` | A member claims a username (see "Usernames"): key-share-locks the account, upserts and locks the clock row, then `suspended` / `unchanged` / `too_soon` / `taken` (a plain read), then locks the old and new name rows in key order and, in a subtransaction, releases the old name and inserts the new one (or takes over an expired hold): `taken` if that fails, rolled back. Returns (`result`, `changeable_at`): `claimed`, `unchanged`, `too_soon`, `taken`, `suspended` or `user_unavailable`. |
| `clear_member_username` | A member clears their username (held 30 days; the clock untouched): `cleared` or `unchanged`. |
| `add_profile_photo` | Adds a member photo the API re-encoded (`POST /profiles/me/photos`; see "Member photos"): locks the profile (no key update; lock order profile, then photos, as `admin_remove_profile_content`), re-checks it exists (`no_profile`) and isn't suspended (`suspended`); the same image already one of theirs is `exists` with its id (nothing inserted); 6 already is `full`; else it inserts and returns `added` with the new id. Concurrent uploads for one member queue on the profile lock, so at 5 photos exactly one more is added. |
| `follow_organiser` | A follow (or a change of its email choice): key-share-locks the approved organiser (`not_found` otherwise; `self` for its own account), then an advisory lock on the account; an existing follow is `exists` (its choice updated if sent); else the 500-follow cap (`limit`) and the 60-an-hour allowance (`rate_limited`) before the insert (`followed`, emails off unless the choice sent was true). |
| `unsubscribe_follow` | Turns a follow's emails off by an unsubscribe token's hash (the follow stays). Idempotent: `unsubscribed` or `not_found`. |
| `notify_followers` | Run at commit by the deferred constraint trigger `events_followers_announce` (status becomes `published`): for a published, upcoming event of an approved organiser, records the announcement (once per event ever: a republish is a no-op), then, under an advisory lock per organiser, queues one `organiser_new_events` job per follower with emails on and a confirmed email (`auth.users.email_confirmed_at`) who has none waiting, due at the later of now and 24 hours after their last, until the platform's 500 a day. Locks each follow row as it's queued. |
| `claim_email_outbox` | `claim_outbox_jobs` for every kind, also returning the follow. `claim_outbox_jobs` (the previous release's) now leaves `organiser_new_events` alone, for the deploy window. |
| `lease_outbox_jobs` | `claim_email_outbox` for every kind, also returning the event and the organiser (the review emails). `claim_email_outbox` (the previous release's) now leaves `event_review` and `organiser_review` alone, for the deploy window. Since `20261109000200_payment_reconciliation.sql`, `ops_alert` jobs only when asked for that kind (the app drains them first, then the rest), so a release that can't send them never leases one; `claim_email_outbox` never takes them either. Since `20261111000000_event_publish_now.sql`, `event_published` jobs likewise only when asked for by kind (this app's drain asks for them last), so the previous release's cron can't lease one and fail it as an unknown job. Since `20261111000500_organiser_invite_links.sql`, `organiser_joined` jobs the same way (drained after `event_published`). Since `20261111000700_onboarding_emails.sql`, without a kind it leases only an allowlist (`ticket_email`, `waitlist_available`, `organiser_new_events`, `event_review`, `organiser_review`): every other kind, `onboarding` included and kinds added later, only when asked for by name (drained last). |
| `queue_onboarding_email` | Records that an account is to get a welcome kind and queues its `onboarding` job to run at a given time, only if the `(user_id, kind)` record was new (returns whether it queued). Idempotent; never queues twice. |
| `queue_member_welcomes` | Called at the start of each cron run: queues `member_welcome` for up to N accounts with a confirmed email, not banned or deleted, with an address and no welcome record, oldest confirmation first, within a platform cap of 300 a day (`take_platform_rate_limit`, bucket `onboarding_emails_daily`; the rest wait for the next window). One run at a time (`pg_try_advisory_xact_lock`): a concurrent run queues nothing. |
| `email_recipient_hash` | SHA-256 (hex) of `email_key(address)`: what identifies one inbox across orders without storing the address. Immutable, strict. |
| `queue_event_reminders` | Called at the start of each cron run, after `queue_member_welcomes` (`20261118000000_event_reminders.sql`; see "Event reminders"): queues a reminder (the `private.event_reminders` row and its `event_reminder` job, in one statement) for up to `p_limit` ticket holders, soonest event first, of published, Sheltüh-ticketed events of approved organisers that start more than 3 hours from `p_now` and before the end of tomorrow in the event's own `time_zone` (DST-exact; a 50 hour bound on `starts_at` keeps `events_status_starts_idx` usable), for `paid` orders at least 6 hours old, one per recipient per event (the oldest order). With `p_from_hour` > 0, tomorrow's events wait for that local hour. One run at a time (`pg_try_advisory_xact_lock`). Returns how many it queued. |
| `holder_message_audience` | The one definition of who holds a ticket: the buyer of a `paid` order of the event with an address, once per inbox (`email_recipient_hash`), using the inbox's oldest order, leaving out inboxes that suppressed the event's organiser. Used by the send and by the organiser's read. |
| `stop_holder_messages` | The opt-out behind a message email's stop link, by the token's hash: suppresses that inbox for the message's organiser (idempotent) and marks that inbox's unsent recipient rows for the organiser skipped. Returns `stopped` or `not_found`. |
| `send_holder_message` | The organiser's "Message ticket holders" (`POST /events/{id}/holder-messages`; `20261118000100_ticket_holder_messages.sql`; see "Messages to ticket holders"). Share-locks the organiser (owned by the caller, else `not_found`), locks the event (for no key update), returns a repeat of `request_id` as `replayed`, then rechecks under the locks: approved (`not_approved`), published (`not_published`), Sheltüh-ticketed (`external`), before the event's end plus 2 days (`outside_window`), 1 to `p_max_recipients` holders (`no_recipients`, `too_many`), the confirmed count (`audience_changed`), the event's caps (`event_total_cap`, `event_day_cap`) and the organiser's (`rate_limited`, `take_rate_limit 'holder_messages'`, taken last); then inserts the message, its recipients and their `holder_message` jobs. A null actor is `not_found`; a null input or limit, or `p_attested` not true, raises. Not security definer; search_path pinned. |
| `cancel_holder_message` | An admin stops a message (`cancelled`, `already_cancelled`, `not_found`): each send checks `cancelled_at` again. |
| `organisers_onboarding_email` | The deferred triggers' function on `public.organisers`: queues `organiser_welcome` on insert with an owner, and `organiser_next_steps` one hour after the organiser is inserted approved or updated to approved. Never fails the organiser's change (an error is a warning with the organiser id and SQLSTATE). |
| `record_host_sale` | Trigger `orders_host_sale` on `public.orders`: one `private.host_sales` row when an order becomes `paid`, in the paying transaction, whichever path made it so. Never fails the payment (an error is a warning with its SQLSTATE). See "Sale emails". |
| `queue_host_sale_emails(p_limit, p_host_jobs, p_window, p_free_window, p_daily, p_max_age, p_order_id)` | Queues one `host_sale` job for each event (or only the order's) with waiting sales and none queued: due now, `p_window` after the event's last sale email (`p_free_window` if its tickets are all free), or, once `p_daily` have gone in 24 hours, when the oldest of those is 24 hours old. At most `p_host_jobs` per organiser at once, organisers taking turns, paid events first; sales older than `p_max_age` are left alone. Returns how many it queued. |
| `lease_host_sale_job`, `claim_host_sales`, `take_host_sale_allowance`, `start_host_sale_email`, `release_host_sale_email` | The steps of a `host_sale` send. Lease the job of one order's event (after its checkout; the cron run uses `lease_outbox_jobs`); take the event's waiting sales (`claimed`, `lease_lost`, or `uncertain`: an earlier attempt may have been delivered); take one email from the host's allowance and the platform's, all or nothing (`ok`, `host`, `free`, `platform`); the last check before the mail server (lease, organiser approved, emails on, the orders still paid), marking the sales as started; and, when nothing was delivered, clear that mark or, on the last attempt, hand the sales to the event's next email. |
| `set_host_sale_emails` | The organiser's "Sale emails" setting, checking the owner and the approval again: `updated`, `unchanged`, `not_approved` or `rate_limited` (bucket `sale_email_settings`). |
| `queue_review_email` | Queues the admins' review email for an event in review or a pending application of an account's organiser (called by deferred triggers on `events` and `organisers`), or (`event_published`, called by `publish_event`) the "an organiser published an event" email for a published event of an account's organiser: nothing if one is already waiting or being sent for the subject (whatever its kind), due an hour after the last one sent, at most 10 a day per account and 100 a day platform-wide. The published emails count in buckets of their own (`published_emails`, `admin_published_emails_daily`; the review emails' are `review_emails`, `admin_review_emails_daily`), so publishes never use up the review emails. An advisory lock per subject serialises calls. Returns whether it queued. A trigger deletes a still-waiting job when its subject leaves review, and `drop_published_email` (trigger `events_published_email_drop`) a still-waiting `event_published` job when its event leaves `published`. |
| `suspend_organiser` | An admin takedown, only from `approved` (a second admin gets 409): locks the organiser row, then its published and pending-review events in id order; sets the organiser `rejected` with the reason and reviewer; moves each published event to draft (`unpublished`) and each pending one to `rejected`, through `transition_event`, so the event moderation log records each with the admin and reason; logs the takedown. Deletes nothing. Returns the result and how many events moved. |
| `record_payment_refund` | Records a `charge.refunded` by payment intent (see "Refunds made in Stripe"). Takes the payment intent's lock first, then (seated) the seat lock, then the order (`for update`), and acts only on a `paid` one. Full refund (Stripe's `refunded`, or a cumulative amount of at least `total_cents`; `20261111000300_refund_no_inference.sql`, which removed `20261110000200`'s tickets-only rule): `refunded`, the amount recorded, and each line item's quantity taken off its ticket type's `quantity_sold` (never below 0), updating ticket types in `ticketTypeId` order like `fulfil_order`, so the two can't deadlock; an open `partial_refund` exception is resolved. Partial (anything less, whatever it was for: nothing is inferred from the amount): only `amount_refunded_cents`, which only grows, and a `partial_refund` exception. A redelivery (already refunded, or no larger amount) changes nothing, so inventory is released exactly once. No order yet but the charge's destination is one of our organisers' accounts: an `early_charge_refunds` row, `deferred`. Returns `refunded`, `partial`, `unchanged`, `deferred` or `not_found`, with the order id when found (logged by short reference only). A full refund of a seated order also frees its seats (tickets' `seat_id` cleared, then the seats' sale), after the seat lock. The 6-argument form (charge id, destination, Stripe event id) is the app's; the 3-argument form delegates to it without a destination (never defers), for the previous app version during the deploy window (see "Not built yet"). |
| `lock_payment_intent` | Transaction-scoped advisory lock per payment intent: the first lock `fulfil_order` (paid orders), `record_payment_refund` and `record_refund_status` take, so a refund and its own order's fulfilment serialise. Lock order: payment intent, seat lock, order. |
| `fail_mismatched_order` | A paid Checkout Session whose amount or currency isn't its order's (`20261110000300_amount_mismatch_refund.sql`; see "Payment flow"). Payment intent lock, (seated) the seat lock, the order (`for update`); only a `pending` order: `failed` with the payment intent recorded (so the refund's own `charge.refunded` finds it and answers `unchanged`, never `deferred`), a seated order's holds released, an unapplied `early_charge_refunds` row marked applied and unmatched exceptions tied to the order, then an `amount_mismatch` exception (the app's reason, amount and currency, plus `totalCents`, `supportCents`, `orderStatus`) and its ops alert. Returns the order's status (another status: left alone) and `alert_queued`. The app then refunds the payment as for any failed order. |
| `record_refund_status` | A refund's status (`refund.updated`, `refund.failed`, `charge.refund.updated`, or what our own refund call returned): takes the payment intent's lock; trusts the refund's `metadata.orderId` only when that order's payment intent is the refund's own (otherwise the order is found by payment intent); for an event, compares it with the refund's mark (`refund_status_marks`) and stops (`stale`, nothing written) if it's older than one already applied; then records our automatic refund on its `oversold_refund_required` order (refund id; `refunded` once it succeeded), then `failed` / `canceled` / `requires_action` raise a `refund_not_completed` exception and `succeeded` resolves an open one for the same refund (only for an event strictly newer than the last applied). A payment with no order and no early refund row writes nothing (`not_found`). |
| `raise_payment_exception`, `resolve_payment_exception` | Open or update an exception (`opened`, `reopened`: an automatically resolved refund exception failing again, `updated`, `unchanged`: one an admin resolved, `stale`: an older event), queuing an `ops_alert` outbox job on `opened` / `reopened` within 20 per 24 hours (platform counter `ops_alerts`). An admin closes an open one with a note (`resolved`, `not_open`, `not_found`). |
| `record_payment_dispute` | A card dispute as a `payment_dispute` exception (`20261226000000_payment_disputes.sql`): locks the order, then opens, updates or (won) resolves the dispute's exception; an older event is `stale`. Writes nothing else and queues no email (the webhook sends it). |
| `clear_unpaid_order_details` | Clears the name and email on card orders never paid, once older than the period passed (`20261226000100_unpaid_order_details.sql`; at least 7 days). Only orders with a total, no Stripe payment, no refund and no payment exception that are `failed`, or `pending` with a test-mode checkout the sweep has given up on; the rest of the order stays. |
| `replace_seat_map`, `delete_seat_map` | The organiser's map (see "Reserved seating"): the seat lock, then the event row (owned by the organiser, else `not_found`); only while draft or rejected (`not_editable`) and never approved (`frozen`), not external (`external`), and the event has no orders of any status (`has_orders`); then `write_seat_map` / `clear_seat_map`. |
| `admin_replace_seat_map` | An admin's replacement (layout) or removal (null), any status, only while the event has no orders of any status (`has_orders`); a reason is required; logged `edited` with `changes.seatMap` (old and new `{version, seatCount}`). Nothing changing is `unchanged`, nothing logged. |
| `write_seat_map`, `clear_seat_map` | Internal: store a layout (the seats derived from it in SQL, so the two can't disagree; at most 5 tiers, `event_seat_maps_max_tiers`; then every tier's `seated` and capacity recomputed) or remove it. An identical layout is `unchanged` (version kept). Either refuses (check_violation, `event_seat_maps_no_orders`, the API's 409) when the event has any order, whatever the caller checked: defence in depth, so no caller can rewrite seats a pending order holds or a paid one has sold. |
| `hold_seats` | A paid seated checkout's pending order (with its Support Sheltüh amount, `p_support_cents`, default 0: `20261110000100_order_support.sql`) and its holds, all or nothing (see "Reserved seating"): the seat lock; a used-up hold window refused with a plain read (`rate_limited`, nothing written); then the order, the event (published, Sheltüh-ticketed), the map version, every seat free (else `seats_unavailable` with the ids), lines matching the seats' tiers, and the held-seat cap; only then, with every refusal decided, one hit on the event's hold counter (`take_event_rate_limit`, bucket `seat_holds`, its row locked last) and the holds. A refusal writes nothing at all, so refused attempts (the cap above all) never use up the allowance (`20261102000000_seating_hardening.sql`). Returns `held` (with `hold_expires_at`), `rate_limited`, `not_on_sale`, `version`, `seats_unavailable`, `tier_mismatch` or `hold_cap`. `20261122000000_order_buyer_details.sql` added a trailing `p_buyer_name text default null` (stored as `orders.buyer_name`; the old argument lists still work, and `request_free_order` keeps its 13-argument delegating form). `20261230000000_ga_ticket_holds.sql` added trailing `p_hold_tickets boolean default false, p_client_key, p_limits`: with `true` (today's app) the order's general admission lines are held too (`hold_order_tickets`, after the map version check and before the seats), refusing with `tickets_sold_out` or `tickets_held` (with `ticket_type_id`); when those lines are `unheld` the seats are held all the same, the result is still `held`, and `tickets_held` (a boolean column) is false; the previous app's 20-argument call holds none. |
| `release_seat_holds` | A pending order marked `failed` and its holds cleared, under the seat lock; anything not pending is returned unchanged (its status). |
| `take_client_rate_limit`, `take_seat_hold_attempt` | `take_rate_limit`'s fixed-window counter keyed on a client key (or, for `order_payment:order`, an order key). `take_seat_hold_attempt` takes one hit on the client's `seat_holds:<event id>` bucket, then one on its `seat_holds` (all events) bucket, in that order (nothing else writes them), and returns `ok`, `event` or `all`; a refusal keeps neither hit (`20261103000000_seat_hold_client_limits.sql`). |
| `place_free_seated_order`, `request_free_seated_order` | `place_free_order` / `request_free_order` for a seated free order (the seat lock first; the order records its seats). A guest's order holds nothing until confirmed. `seats_unavailable` when a member's seat is gone. `20261122000000_order_buyer_details.sql` added a trailing `p_buyer_name text default null` (stored as `orders.buyer_name`; the old argument lists still work, and `request_free_order` keeps its 13-argument delegating form). |
| `create_ga_order` | A paid general admission checkout's pending order and its ticket holds in one step (`20261230000000_ga_ticket_holds.sql`; see "General admission holds"): the order insert the app made before, then `hold_order_tickets`. A refusal rolls the order back, so nothing is written. Returns `held` (with `hold_expires_at`), `unheld` (the order is made, holding nothing), `sold_out` or `held_by_others` (with the ticket type). Not security definer; search_path pinned. |
| `hold_order_tickets` | Holds an order's non-seated lines (`create_ga_order`, `hold_seats`), all or nothing. Decides first whether the order is held at all: not while the event's holds are stopped (`ticket_hold_stops`), nor past the client's limits (`p_limits`, counted under a transaction advisory lock on (event, client)). The ticket types are locked `for no key update` in id order either way, each needing `quantity_available - quantity_sold` people unsold (`sold_out`) and that many beside other orders' live holds (`held_by_others`); lapsed holds on those tiers deleted; then the holds (upsert) and their log. `unheld` writes no hold (and deletes any of the order's own). Not security definer; search_path pinned. |
| `extend_order_hold` | The one way a pending order's hold gets longer (same migration): its live holds, or lapsed ones if the tickets are still free, to `p_until`; `p_paid` for an order Stripe already has the payment for (seats too, and it stops counting towards its client's limits); `p_processing` for the app's payment still going through (its live hold and seats, still counted, since it can fail). Locks the order, then the event (share), then the ticket types. False when nothing could be held. Used by the `orders_extend_ticket_holds` trigger (the order's Stripe session or intent recorded) and the pay deadline's sweeper. Not security definer; search_path pinned. |
| `watch_ticket_holds` | Run by the pay deadline's sweep: which ticket types have much of what's unsold held, or all of the last few, noted in `ticket_hold_watch`; returns the events with one noted often enough lately (more often when one client holds it all), with counts (see "General admission holds", "Limits"). Not security definer; search_path pinned. |
| `admin_release_ticket_holds` | An admin's say over an event's ticket holds (`POST /admin/events/{id}/release-holds`): releases them (`p_release`), stops new ones for a while (`p_stop`; zero lets them start again), or both, and logs `holds_released` (actor, reason, `{orders, people, stoppedUntil}`) in `event_moderation_log`, in one transaction that waits for checkouts being made; `not_found` for an unknown event. The orders stay pending. Not security definer; search_path pinned. |
| `ticket_type_held` | People held on a ticket type by live holds, except one order's (its own). `stable`, one `ticket_holds_tier_idx` range. Used by the public counts, the early checks, the payment page and `fulfil_order`. |
| `fulfil_order` | Queues the ticket email in the same step (see "Payment flow"). Takes inventory for every line item, issues the tickets and marks the order paid. If any ticket type has sold out, or the event is no longer published, it takes nothing and marks the order `oversold_refund_required`. Rows are locked in a fixed order, so concurrent orders can't deadlock. It's idempotent, so Stripe's webhook redeliveries are harmless. A seated order takes the event's seat lock first, needs every seat (free, its own hold, or an expired hold) and lines that match its seats exactly (no order buys a seated tier without seats), and gives each ticket one of its tier's seats; otherwise the oversold path, which also clears its holds. A paid order takes the payment intent's lock first and, after the pending check, applies an early refund recorded for its payment (once), by `record_payment_refund`'s rule (`20261111000300_refund_no_inference.sql`): in full (Stripe's `refunded`, or at least `total_cents`), the order becomes `refunded` with nothing taken, issued or emailed (holds cleared; returns `refunded`); in part (anything less), it's fulfilled as normal, then the amount is recorded and a `partial_refund` exception opened. A general admission line the order has no live hold for needs its people beside other orders' live ticket holds (`ticket_type_held`, read after the tier's row lock), so a held ticket is never sold to anyone else (`20261230000000_ga_ticket_holds.sql`); the order's own hold is deleted as it leaves pending. The body is `fulfil_order_detailed`, which also returns `alert_queued` (that exception queued an ops alert), so the webhook drains the alert outbox only then; `fulfil_order` (same signature, the free paths') returns its status. |
| `member_held_tickets` | Stable: the one definition of "holds a ticket" (see "Ticket transfers"): each ticket of a `paid` order whose `buyer_email` is the given verified address (ignoring case) that hasn't been sent to someone who accepted it, plus each ticket the given account accepted and still holds (not superseded, its order paid). Read by `set_going`, `GET /me`, `GET /me/tickets`, `GET /events/{id}/going/me` and the accept's Who's Going cleanup. |
| `create_ticket_transfer`, `create_holder_ticket_transfer` | A send (`20261203000000_ticket_transfers.sql`; see "Ticket transfers"): event (share), order (share) (`owner_only` for the paying browser, `p_sender_user_id` null, once support has changed the order's email, and for a signed-in sender whose `p_sender_email` isn't the order's `buyer_email` any more), ticket (update) by its number in the order; then `ticket_offer_refusal` (`not_paid`, `event_unlisted`, `closed`, `type_not_allowed`, `checked_in`, then, after expiring the ticket's overdue offer, `pending`, `already_sent`, `own_email`, `attempts_used`, `pending_cap`) and `insert_ticket_offer` (the account's, recipient address's and platform's allowances, then the offer and its `transfer_offer` job, in one block that rolls the hits back on `rate_limited`; a lost race on the one-pending index is `pending`). The rules and limits are parameters. The holder's form is refused by the API while recipients may not re-send. |
| `cancel_ticket_transfer` | The buyer's (with the order it must belong to, a buyer's offer only, and the signed-in account or null for the paying browser) or support's (with a reason) cancel of a pending, unexpired offer: order (share; `owner_only` as the send's), ticket (update), transfer (update). `cancelled`, `not_pending`, `not_found`, `owner_only`. No email. |
| `accept_ticket_transfer` | The accept, by the link token's hash, for any verified account: first an advisory lock on the account (its accepts one at a time, so `held_cap` is exact), then event, order, ticket, transfer locked in that order; an overdue offer is expired then (its email queued) and `unavailable`; `closed`, `ticket_unavailable`, `own_ticket`, `held_cap`, `user_unavailable`, `code_taken`; the account's allowance last (`rate_limited`, nothing written). Then the new code and serial, the notice time, a re-send's previous holding superseded, the giver's Who's Going opt-in removed unless they still hold a ticket for the event, and the `transfer_accepted` and `transfer_ticket` jobs. `already_accepted` for the same account again. |
| `decline_ticket_transfer` | Declines a pending, unexpired offer by the link token's hash (no sign-in), queuing `transfer_declined`; else `unavailable`. |
| `withdraw_buyer_details` | Support's withdrawal of one address (`20270101000000_account_deletion.sql`; `docs/supabase-setup.md`, "Withdrawing someone's details"), also run by `delete_account`: clears `buyer_name` and `details_notice_at` on every order with that `buyer_email` (exact address, ignoring case; only orders that have a name: `orders_named_email_idx`), then stamps `holder_details_withdrawn_at` on every accepted transfer with that `accepted_email` (`ticket_transfers_withdrawable_email_idx`), in that order (orders before transfers, as everywhere). Returns `orders_cleared` and `holdings_withdrawn`. Idempotent. A null or blank address raises 22023. Not security definer; search_path pinned. |
| `delete_account` | A member's own account deletion, in one statement (`DELETE /me`; `20270101000000_account_deletion.sql`; see "Account deletion"): `lock_timeout` 5 seconds for the transaction; locks the `auth.users` row `for update` (`gone` when there's none); `admin` for an admin (`app_metadata.role`), nothing written; locks the account's organiser (`for update`) and answers `host` when `account_needs_support` says so, nothing written, else deletes it; for a confirmed email only, `withdraw_buyer_details` and the waitlist rows of that exact address; stamps `holder_details_withdrawn_at` on tickets the account accepted; logs the deletion (`account_deletions`); then `delete from auth.users`, which cascades or sets null everything else. Returns `deleted` and the email (only if confirmed; for a confirmation message, never stored). From deleting the organiser on, it's one exception block: a row that must be kept (23503, or 23001 from PostgreSQL 18) rolls all of it back and answers `host`, its constraint named in the database's log. Not security definer; search_path pinned. |
| `account_needs_support` | Whether support has to delete the account, the one rule of the preview, `delete_account` and `request_account_deletion` (`20270101000000_account_deletion.sql`): its organiser has a Stripe account or any event, or a row in `public` or `private` refers to the organiser or the account by a foreign key that neither cascades nor sets null. The keys are read from the catalog, so a table added later is covered. Reads only; search_path pinned. |
| `request_account_deletion` | A host's deletion request, in one statement (`POST /me/account-deletion`; `20270101000300_account_deletion_requests.sql`; see "Account deletion", "Host requests"): `lock_timeout` 5 seconds for the transaction (55P03: 503 `try_again`); key-share-locks the `auth.users` row first (`user_unavailable` when there's none); `admin` for an admin; `not_host` unless `account_needs_support` (`delete_account`'s rule); `exists` with the open request's time; `rate_limited` past `p_limit` new requests per `p_window` (`take_rate_limit`, bucket `account_deletion_requests`, taken only for a new request); else inserts the open request (`on conflict` on the open key: concurrent calls make one), `requested`, and its `account_deletion_request` outbox job unless the account withdrew a request in the last 24 hours or 20 have been queued platform-wide in 24 hours (`take_platform_rate_limit`, bucket `account_deletion_request_emails`, as the ops alerts; taken only for a job about to be queued). A request closed between its insert attempt and its read is retried; a third miss raises 40001. Not security definer; search_path pinned. |
| `withdraw_account_deletion` | The account's open deletion request becomes `withdrawn`, resolved now (`POST /me/account-deletion/cancel`, and support's): `withdrawn`, or `none` with none open. `lock_timeout` 5 seconds (55P03: 503 `try_again`). One conditional update of the request alone. Not security definer; search_path pinned. |
| `complete_account_deletion` | Support's last step for a host's request, once the host page is closed (`docs/supabase-setup.md`, "Host deletion requests"): `lock_timeout` 5 seconds; the `auth.users` row `for update` first (`gone` when there's none), then the open request `for update` (`not_requested` when there's none: cancelled, or never asked; nothing changed); then `delete_account`'s own answer and email (`deleted` completes the request through the foreign key; `host`, `admin`). A cancel that commits first wins; one that comes later waits, then finds nothing open. Not security definer; search_path pinned. |
| `purge_account_deletions` | Retention: deletes `account_deletions` rows 35 days after the deletion. Idempotent. Scheduled daily with Supabase Cron (`docs/supabase-setup.md`). |
| `set_member_privacy` | Changes the switches given (null leaves one alone) in one upsert and returns all three (`20261231000400_member_social.sql`; "Member privacy"). `member_hides_going(user)` (stable) says whether "Show me as going" is off. |
| `follow_member` | Follows, or asks to, by profile id, in one step ("Following members"): what's wrong on the follower's side first (`suspended`, `no_profile`, `self`, `profile_hidden`), then the target's visibility (`member_profile_visible`, `not_found`), the follower's cap (`limit`), the rate limit (`rate_limited`) and the target's cap (`requests_full`, before anything that depends on a decline); returns `(result, created)`. Locks: the follower's follows, then the pair (`lock_member_pair`, both advisory), then both accounts and profiles (key share), the row, and the target's requests (advisory). |
| `unfollow_member` · `answer_follow_request` | Unfollow or take a request back (idempotent; a decline from the last 30 days is kept, marked `withdrawn`); approve or decline a request, guarded on `requested`. |
| `decline_follow_requests` | Declines every request waiting for a member, seen or not, as `answer_follow_request` declines one. Key-share-locks the account and profile, then the rows in order. |
| `user_blocks_end_follows` · `profiles_end_follows` | Triggers (after insert on `user_blocks`, under the pair's advisory lock, so no follow slips in beside a block; after delete on `profiles`): delete the follows and requests, but keep a decline from the last 30 days, `withdrawn`, so neither gets round it. |
| `member_been_to` | Stable: a member's ended, published events where a ticket they hold (`member_held_tickets`) was scanned at the door, with the first scan's time, and `linked`: a scanned ticket is the account's own order or accepted transfer ("Been to"). |
| `expire_ticket_transfers` | The email cron's sweep: up to `p_limit` overdue pending offers (past `expires_at` or the event's cut-off), soonest first, become `expired` with their `transfer_expired` job. One run at a time (advisory lock), `skip locked`, so it never waits on an accept, cancel or decline. |

## Payment flow

1. `POST /api/events/[eventId]/checkout` (guest, no account):
   - Prices come from the database, never the client.
   - An event that has ended (`ends_at <= now()`, the definition used
     everywhere) takes no new order or seat hold, paid or free: 409 "This
     event has ended." The database enforces it for every caller: the
     `orders_not_ended` trigger refuses any insert into `orders` for an
     ended event (share-locking the event row, as `orders_sheltuh_only`
     does), which covers this insert, `hold_seats`, `place_free_order`,
     `request_free_order` and their seated forms, and the API maps it to the
     same 409 (`supabase/migrations/20261103000100_refuse_ended_event_orders.sql`).
     `fulfil_order` doesn't check it: a payment Stripe confirms after the
     end, for an order made before it, is still fulfilled (the buyer was
     charged).
   - A ticket type that waits for the one above it to sell out can't be in a
     new order: 409 `code: "ticket_locked"` (see "Sequential ticket
     releases"), checked early in `assertAvailable` and enforced by the
     `orders_tiers_open` trigger.
   - An optional `buyerName` (`parseBuyerName`, `lib/server/order-input.ts`:
     cleaned, 1–80 characters, a letter or number, no control or invisible
     characters, no "@" or links, else 400 `fieldErrors.buyerName`) is stored
     on the order with the notice stamp (`orders.buyer_name`,
     `details_notice_at`), whatever the order's kind (paid or free, general
     admission or seated: the insert, `hold_seats`, `place_free_order`,
     `place_free_seated_order`, `request_free_order`,
     `request_free_seated_order`). It is part of the checkout attempt's
     fingerprint, appended only when there is one, so a basket without it
     hashes as before and a replay with another name is 422
     `idempotency_key_reused`. The Stripe session and the logs never carry
     it: it is read by the Orders view, the ticket email (the other tickets'
     rows of an order with several) and the buyer's own ticket page
     (`CustomerOrder.buyerName`, with control of the order, never once support
     has changed its email, and not for the paying browser after the event
     ends; see "Organiser orders"). `/checkout/pay` says above Stripe's form
     that the name and email are shared with the organiser.
   - `buyerEmail`: required for a free order; for a paid one, optional on the
     API for one release (the checkout UI is to ask for it on every
     checkout, owner decision Q4; an older client leaves it to Stripe's form).
     Its format (`fieldErrors.buyerEmail`), then the typo list and DNS (400
     `code: "email_typo"` / `"email_no_mail"`, with any `suggestion`; see
     "Buyer email checks"), after a paid checkout's replay check (a replay
     never depends on DNS) and before anything is written. A paid order's
     address prefills Stripe's form (`customer_email`).
   - An optional `trackingCode` is stored on the order only if it's one of
     the event's tracking codes (anything else is silently ignored). It's
     attribution only: it never changes the price, the status, or what's
     sent to Stripe.
   - A paid order needs card payments to be configured:
     `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` set, and of the same mode as
     `STRIPE_SECRET_KEY` (`pk_test_` with `sk_test_`/`rk_test_`, `pk_live_`
     with `sk_live_`/`rk_live_`; `lib/server/stripe-keys.ts`). Otherwise it's
     a 503 "Card payments aren't available right now." after the usual
     404/409/400 checks and before any order, seat hold or hold attempt is
     written or Stripe is called, so a misconfigured deploy leaves nothing
     behind. The server logs which variable is wrong and the modes, never a
     key's value. Free tickets don't need it. The key is inlined at build
     time (`Deps.stripePublishableKey`, a literal `process.env` reference), so
     the server checks the same value the browser's bundle was built with.
   - Then (general admission; seated has its own per-client hold limit) one
     hit on the client's paid checkout allowance
     (`CHECKOUT_RATE_LIMITS.paidCheckout`: 10 a minute per client, bucket
     `paid_checkouts`, keyed and failing open as the seat-hold limit: see
     "Reserved seating"), taken inside the checkout attempt with its
     per-10-minute limits (20 per event, 60 in all; "Checkout idempotency"),
     only when a new order is about to be made. Over any of them: 429
     `code: "client_rate_limited"`, nothing written in any bucket and
     Stripe not called. The 404/409/400/503 refusals, a settled answer for
     the request's `Idempotency-Key` (a replay, "in progress"), and a retry
     that reuses a kept order never count; free orders have their own
     limits. A buyer starts one, or a few after going Back: 10 leaves
     room for several buyers on one address (venue wifi, a phone network's
     shared address) and bounds the pending orders and Stripe sessions one
     client can make.
   - The order is inserted as `pending` *before* Stripe is called, so a
     payment can never arrive without an order to attach it to.
   - A checkout is one attempt per `Idempotency-Key`: a repeat gets the
     same order and session, never a second one, and Stripe is asked with a
     per-order idempotency key (see "Checkout idempotency" below).
   - An optional `supportCents` (Support Sheltüh, general admission and
     seated) is validated here and stored on the order before Stripe is
     called (see "Support Sheltüh"; paused by default: refused unless
     `NEXT_PUBLIC_SUPPORT_SHELTUH` is `1`).
   - A Checkout Session is created as a destination charge to the
     organiser's Express account, with `application_fee_amount` set to the
     booking fee plus any Support Sheltüh (so the organiser's transfer is
     the same with or without it). (With `DELAYED_PAYOUTS=1`, the order
     is a `transfer` order instead: a charge on the platform with no
     `transfer_data` or `application_fee_amount`, and the organiser's share
     is sent after the event: see "Delayed payouts".) It's an embedded session (`ui_mode: "embedded_page"`) with
     a `return_url` of `{NEXT_PUBLIC_SITE_URL}/checkout/success?session_id={orderId}`
     (no `{CHECKOUT_SESSION_ID}` template: the order id is the only id the
     return page needs), and no `success_url` or `cancel_url` (that mode
     has neither; Back is our own link). Line items, fees, transfer,
     metadata, `customer_email` and `client_reference_id` are what the hosted
     session had. The checkout itself can be paid for 15 minutes from when it
     started (`CHECKOUT_PAY_MINUTES`; see "Checkout pay deadline"); Stripe's
     own session is only an outer bound: general admission sessions expire
     after 33 minutes (`expires_at`, `GA_CHECKOUT_SESSION_MINUTES`; Stripe's
     default is 24 hours and its minimum 30 minutes), which bounds how long
     the client secret is any use and how long a form already on screen could
     still be paid if expiring the session at the deadline failed; seated
     sessions after 31 minutes (see "Reserved seating").
   - Both sessions (general admission and seated) carry the same payment
     options (`SESSION_PAYMENT_OPTIONS`, `lib/server/checkout-attempts.ts`,
     which builds both sessions from the stored order):
     - `adaptive_pricing: { enabled: false }`, pinned whatever the Dashboard
       says. Buyers pay exactly the A$ total from `lib/fees.ts` that every
       page shows (ACL all-inclusive pricing). Left on, Stripe could charge
       a buyer abroad a converted amount plus its conversion fee.
     - No `payment_method_types`, `excluded_payment_method_types`,
       `payment_method_configuration` or `wallet_options`, so the
       platform's Dashboard payment methods apply (cards, Apple Pay, Google
       Pay and Link: step 2).
     - Nothing is saved for later: no `customer`, `customer_creation`,
       `saved_payment_method_options` or `payment_intent_data.setup_future_usage`.
       Anyone holding the order id can load the form, so it must never show
       a member's saved card.
     The API tests assert all three (`expectSessionPaymentOptions`,
     `tests/server/helpers/api.ts`) on both kinds of session.
   - If Stripe errors, or returns no `client_secret` (nobody could mount the
     form, so nobody could pay), the general admission order is marked
     `failed` (a seated one releases its holds) and the checkout is a 500;
     if Stripe didn't answer at all, the checkout is a 503: a general
     admission order is kept for a retry with the same key, a seated one is
     released at once, seats freed (see "Checkout idempotency").
     A missing `NEXT_PUBLIC_SITE_URL` fails the same way, since the
     `return_url` is built in that step.
   - The 201 is `{url, orderId, orderAccess?}` (seated adds `holdExpiresAt`),
     `private, no-store`, with `url` our payment page, `/checkout/pay?order={orderId}`
     (relative). The client secret isn't in it: the payment page reads it.
     `orderAccess` is the order access token (see "Buyer email checks"),
     also in a replay to the same client (only when the request had a client
     key: a replay bound to no client has none), never to another. It's
     optional: left out without `STRIPE_WEBHOOK_SECRET` (nothing to sign
     with) and in an unbound replay; without it the confirmation page shows
     what any device sees: the masked email while the order has an address
     that has never been changed (none once the buyer or support has changed
     it), and support's address.
   - Free orders skip Stripe: see "Free tickets" below.
2. The buyer pays on our payment page, `/checkout/pay?order={orderId}`, in
   Stripe's embedded Checkout form: an iframe served by Stripe, mounted with
   Stripe.js. Card details go from that iframe to Stripe; they never touch
   Sheltüh's servers or our page's own code. The page is under
   `/checkout/*`, so it gets `no-referrer` and `noindex` (below).
   - It reads `GET /api/orders/by-session/{orderId}/payment`
     (`getOrderPayment`), not the checkout's response, so a reload, a new
     tab, or Back then Forward all work, and the client secret is never
     stored in the browser. The order id is the only credential, as for the
     other `/orders/by-session` routes. Every answer is `private, no-store`
     (`OrderPaymentLookup`, `lib/api/types.ts`):
     - an id that isn't shaped like one: 404 without a query;
     - then one hit on the client's allowance (`paymentPerClient`: 30 reads
       a minute per client, bucket `order_payment`, unknown ids included, so
       it also bounds trying ids); over it, 429 before the order is read;
     - unknown, or a guest's free booking (not a card checkout): 404;
     - `done`: the order is `paid`, `refunded` or `oversold_refund_required`
       (Stripe isn't asked);
     - `closed`: the order is `failed` (`reason: "time_up"` once its pay
       deadline has passed, else `"ended"`);
     - `closed`, `reason: "time_up"`: the pay deadline (the order's creation
       plus 15 minutes, by the database's clock) has passed and the order is
       still pending. This read closes it for good, as Back from the payment
       page does: one hit on the order's allowance (below), Stripe's session
       expired, the order failed and its seats released ("Checkout pay
       deadline"). Stripe already having the payment is `processing`
       instead, and nothing changes; if Stripe can't be asked, it's
       `closed` (`unconfirmed`: never "not charged") and the sweeper
       finishes the job;
     - 409 while the order has no Stripe session yet (as the cancel route),
       never once the deadline has passed (then `closed`, `time_up`);
     - otherwise one hit on the order's allowance (`paymentPerOrder`: 20 a
       minute per order however many clients ask, bucket
       `order_payment:order`, keyed on an HMAC of the order id; 429 over it,
       Stripe not asked), then Stripe's session is retrieved. Only these
       answers call Stripe, so only they count per order. `complete` →
       `processing`
       (`delayed: true` while the payment hasn't cleared, for a payment
       method that takes time). `expired`, or past its `expires_at` →
       `closed` (`ended`). `open` → `closed` (`unavailable`) if the event can no longer be booked: not
       published (unpublished by its organiser or an admin, or its organiser
       suspended, which unpublishes every event: what `fulfil_order`
       refuses), or ended (`ends_at <= now()`, as for new orders); else
       `sold_out` if a line's tickets aren't all left or (seated) one of its
       seats is sold, blocked, gone or held by another order (a non-binding
       read, `openOrderState`; `fulfil_order` decides); else `open`, with
       the session's `clientSecret`, `expiresAt` (the pay deadline, or
       Stripe's own expiry if that were ever sooner), `serverTime` (the
       database's clock, moved on by the time the answer took, for a
       countdown on a client whose clock is off), and a summary priced on
       the server: event title and slug, date, venue name and suburb, each
       line's all-inclusive unit and line totals (`calculateOrderSummary`,
       `lib/fees.ts`), whether that line includes a fee the buyer pays
       (`buyerPaysFee`: its ticket type is buyer-pays and paid; per line, so
       an order mixing fee policies says "incl. fee" only where it applies)
       and its seats, and the order's subtotal, buyer fee and total. Never the order, event or organiser ids, the fee split, the
       buyer's email or any other Stripe id.
     - `closed` and `sold_out` carry `eventTitle`, `eventSlug` (when the
       event still has one) and `seated`, for the way back; `closed` also
       carries `reason` (`CheckoutClosedReason`: `time_up`, `unavailable`,
       `ended`, or `unconfirmed` when Stripe couldn't be asked past the
       deadline: never say "not charged" then).
   - The limits are `CHECKOUT_RATE_LIMITS` (`lib/server/handlers/orders.ts`):
     fixed windows on `take_client_rate_limit`, no migration (new bucket
     names). The page reads this on load, on Back-Forward and at expiry, and
     the return page once, so 30 a minute covers several buyers on one
     address; the per-order 20 caps Stripe retrieves for one order from any
     number of addresses. The per-client limit fails open (logged, no
     request detail) without a client IP; both fail open without
     `STRIPE_WEBHOOK_SECRET`. A 429 is `{error}`, `private, no-store`,
     `Retry-After: 60`.
   - Before the pay deadline it writes nothing but those counters; it never
     logs anything about the order or the secret. An
     `open` session without a client secret (a hosted session from before
     embedded checkout) is a 500, logged without the order or session id.
   - `closed` for an unbookable event (`unavailable`), and `sold_out`, only
     change what the page shows. Stripe's session stays open until it
     expires or is cancelled, and a form that was already mounted can still
     be paid; the webhook then settles that payment as any other (step 3:
     refunded if the event is unpublished or the tickets are gone, fulfilled
     if it has only ended). `closed` for `time_up` is binding: the session
     is expired first, and a payment Stripe takes anyway (a form mid-payment
     at that instant) is refunded in full ("Checkout pay deadline").
   - Stripe sends the buyer to the `return_url` when the form completes, and
     also back from a redirect-based payment method, whether or not it was
     paid; the return page tells those apart (step 5).
   - Leaving: the page's Back link goes to the event page (general
     admission: its ticket selector cancels the order this tab stored and so
     releases any ticket holds, "General admission holds"; a tab closed
     without Back leaves them until the pay deadline's sweep) or the
     seat page (seated, which cancels the order and releases the seats: see
     "Reserved seating", "Back from the payment page").
   - Stripe's form is branded in Stripe's Dashboard (white background, black
     button: `docs/supabase-setup.md` §2), not in code. Stripe.js loads on
     this page only.
   - **Wallets and Link** are switched on in the Dashboard, not in code
     (Settings → Payment methods; `docs/supabase-setup.md` §2, step 5). Stripe
     shows Apple Pay, Google Pay and Link in the embedded form only on a
     registered payment method domain where that method is `active` (the
     Stripe SDK's own description of payment method domains). Each domain
     serving `/checkout/pay` is registered with `npm run payment-domains`
     (`scripts/register-payment-domains.ts`, which checks by default and
     exits non-zero unless all three are active) or in the Dashboard. Link
     prefills the buyer's email when the checkout sent one (`customer_email`);
     Link's saved cards are behind Link's own one-time code to the buyer, so
     whoever holds the order id still can't pay with them. **Unverified**
     (sandbox checklist items 11–13): whether one registration covers test
     and live mode (the script reports `livemode`, so run it with each key);
     whether Apple Pay still needs
     `/.well-known/apple-developer-merchantid-domain-association` (if Stripe's
     error message asks for it, serve it from `public/.well-known/`;
     `proxy.ts` doesn't match it); that with destination charges
     and no `on_behalf_of` the platform's payment method settings and
     domains apply, not the connected account's; Link's availability in
     Australia. Afterpay, Klarna, Zip and PayPal stay off (no buy-now-pay-later
     without repricing; the owner's planning notes, private).
3. `POST /api/stripe/webhook`:
   - The signature is verified.
   - `checkout.session.completed` (when the session is paid) or
     `async_payment_succeeded` → `fulfil_order`, but only when the session
     charged exactly the order's stored total in AUD (`amount_total` =
     `total_cents`, Support Sheltüh included, and `currency` = `aud`;
     `moneyMismatch`, `lib/server/handlers/orders.ts`). The session
     is built from the stored order, so this is defence in depth: on a
     mismatch (or a session with no amount or currency) nothing is issued
     or taken. `private.fail_mismatched_order` marks the order `failed`
     (with the payment intent recorded, and a seated order's holds
     released) and opens an `amount_mismatch` payment exception (one open
     per order; details: the reason, `amountChargedCents`, `currency`, the
     order's `totalCents`, `supportCents` and `orderStatus`), always
     `urgent`, with an ops alert. The payment is then refunded in full as a
     failed order's is (`refundPaymentForFailedOrder`: `reverse_transfer`,
     `refund_application_fee`, metadata reason `amount_mismatch`, chosen from
     the exception so every retry sends the same parameters; idempotency key
     `failed-order-refund-<order>`, and `stripe_refund_id` recorded). A
     redelivery finds the order `failed` and goes the failed-order way: no
     second refund. A refund call that errors answers 500 and Stripe's
     redelivery asks again. An admin checks the refund in Stripe and
     resolves the exception. Free orders never reach this (no Checkout
     Session), and the refund path for oversold orders is unchanged. A
     payment for an order that had already failed records the payment
     intent before Stripe is asked for the refund too, so the refund's
     `charge.refunded` finds it.
   - The order's own address wins: `fulfil_order` is given Stripe's
     `customer_details.email` only for an order without one (an older client
     that left the email to Stripe's form), so the address checked on our
     page (and prefilled into Stripe's form) is never replaced by whatever
     was typed there (see "Buyer email checks").
   - If `fulfil_order` finds the tickets sold out, or the event no longer
     published, the payment is refunded straight away (`reverse_transfer`
     and `refund_application_fee`, idempotency-keyed per order). The order
     becomes `refunded` only when Stripe reports the refund succeeded;
     `refund.updated` / `refund.failed` settle pending ones. A refund call
     that errors returns 500, so Stripe redelivers and it's retried.
   - `expired` / `async_payment_failed` → the order is marked `failed`.
   - A payment (`completed` and paid, or `async_payment_succeeded`) for an
     order that's already `failed` (its checkout errored or was cancelled, or
     its session expired, before Stripe reported the payment) is logged
     (`console.warn`, short reference) and refunded in full the same way
     (`reverse_transfer`, `refund_application_fee`, idempotency key
     `failed-order-refund-{orderId}`); the refund id and payment intent are
     recorded on the order, which stays `failed`, so a redelivery asks
     nothing more. A refund call that errors returns 500 (Stripe redelivers);
     a refund that fails later is logged by `refund.updated` / `refund.failed`.
   - `payment_intent.succeeded` / `payment_intent.canceled` /
     `payment_intent.payment_failed`: the native app's checkout only, acted
     on only for the payment intent recorded on the order its
     `metadata.orderId` names (see "App checkout"); every web Checkout
     Session's own payment intent is ignored there. `payment_failed` (a
     decline) counts towards the app's decline limits, which close the
     checkout once reached; a payment intent left payable is cancelled at
     the pay deadline.
   - `charge.refunded` → `record_payment_refund` (see "Refunds made in
     Stripe").
   - `refund.updated`, `refund.failed`, `charge.refund.updated` →
     `record_refund_status` (see "Refunds made in Stripe"). Our own refund
     call's answer goes through it too, with no Stripe event id or time (the
     webhook's event is the checkout's, not the refund's).
   - A refund call Stripe answers with `charge_already_refunded` (the charge
     was already refunded in full, e.g. in the dashboard) is done, not a 500:
     an oversold order is marked `refunded`, a failed one stays `failed`.
     An automatic refund with no payment intent on record opens a
     `manual_refund_required` exception.
   - Any other event type is acknowledged (200) and ignored.
   - Inventory (`quantity_sold`) is only taken here. Until then a paid
     checkout's general admission tickets are held (`private.ticket_holds`,
     released as the order leaves pending), so nobody else is sold them,
     unless the order holds nothing (it's then fulfilled first-to-pay, or
     refunded): see "General admission holds".
   - Seated orders: see "Reserved seating" (holds, `expires_at`, Back from
     the payment page, and releasing seats on expiry or failure).
4. Once an order is paid (free orders included), the buyer is emailed their
   ticket codes over SMTP (`lib/server/email.ts`) through a durable outbox
   (`private.email_outbox`, `lib/server/email-outbox.ts`):
   - `fulfil_order` queues the job in the same transaction that marks the
     order paid, so it can't be lost; a redelivered webhook never reaches
     that point again, and `(order_id, kind)` is unique.
   - The first attempt runs straight after the response (`Deps.defer`, Next's
     `after()`), for that order only. `GET /api/cron/email-outbox` (bearer
     `CRON_SECRET` compared in constant time) sends everything else that's
     due, and records the run in `private.cron_runs`. Vercel Cron calls it
     every 5 minutes (`vercel.json`, Vercel Pro; docs/schedules.md); on
     Hobby, Supabase Cron with `pg_net` did, with the secret in Supabase
     Vault (`docs/supabase-setup.md` §3; unschedule it on Pro). Calling it
     every 5 minutes, or from both at once, is safe: a run takes at most 100
     jobs, stops claiming after 30 seconds (so the last one claimed can
     still be sent within the route's 120-second `maxDuration`), and with
     nothing due its drain is one indexed "anything due?" probe
     (`anyEmailJobDue`) instead of a lease attempt per phase. There's no in-request retry: a second SMTP attempt inside
     `after()` would share the route's `maxDuration` with the first (each can
     take about 20 seconds of timeouts), a failure after the server accepted
     the message would mean a duplicate email, and the 5-minute runner
     already retries within minutes.
   - Workers lease one job at a time (`claim_email_jobs`, `for update skip
     locked`, 2-minute lease), so concurrent workers never take the same job;
     only the lease holder can record the outcome (`finish_email_job`). A
     worker that dies leaves a lease that expires and is retried.
   - Retries after 1 min, 5 min, 30 min, 2 h and 6 h (±20% jitter); the 6th
     failed attempt is final (`failed`, the dead letter an admin resends). An
     order that's no longer paid, or has no address, fails at once. A delay
     is the earliest the next attempt can run; it runs on the next call of
     the cron route. Retry timeline after a failed first send:

     | Runner | 2nd attempt | 3rd attempt | 6th (last) attempt |
     | --- | --- | --- | --- |
     | every 5 minutes | within about 6 min | within about 17 min | 7 to 11 hours later |
     | daily Vercel Cron only | up to about 24 hours | at the next day's run | 4 to 5 days later |
   - `GET /api/admin/emails/health` (admin) shows whether it's working:
     per kind and in total, due, overdue (more than 15 minutes), the oldest
     overdue age, waiting, sending, expired leases and failed jobs, when the
     cron route last finished a run, and whether `CRON_SECRET` is set. Counts
     only. Overdue jobs don't raise an ops email (those are tied to payment
     exceptions), but with `SENTRY_DSN` set the cron run reports them to
     Sentry: after a run that had something to send, if any job is still
     overdue (15 minutes; 2 hours for reminders and organiser messages,
     `BULK_EMAIL_OVERDUE_AFTER_MINUTES`), one "Email queue overdue" issue
     with the counts (`checkEmailQueueOverdue`, `lib/server/monitoring.ts`).
     The run itself checks in with Sentry Crons (`email-outbox`), so a
     missed or failing run is noticed too (docs/DEPLOYMENT.md, "Error
     tracking (Sentry)").
   - Delivery is at-least-once: a crash between SMTP accepting the message
     and recording it means it's sent again.
   - A mail failure never touches the order. `tickets_emailed_at` is set when
     a send succeeds.
   - Admins see jobs at `/admin/emails` (order reference and masked address
     only), can find one by its order's reference, resend one (20 per admin
     per hour, once per job per 5 minutes) and change its order's email (see
     "Buyer email checks"). A resend refused for the job (unknown, being sent, too soon)
     doesn't count towards the 20.
   - Errors are stored and logged with addresses redacted, and logs name an
     order by its short reference (`#7C1F2E0A`), never its id.
   - The email (`lib/server/ticket-email.ts`) is rebuilt from the order on
     every attempt, images included, so the outbox stores no content. It
     is built on the shared layout (`lib/server/email-kit.ts`, below) with
     its own ticket (`ticketCard`, docs/design/ticket-email.md), to the
     owner's Dec 2026 design: white, Instrument Sans and IBM Plex Mono
     self-hosted under `public/fonts/` with Helvetica / Courier New
     fallbacks, light only. The HTML holds what the design draws and nothing
     else: the wordmark, "Order #… · Confirmed", SEE Ü THERE. (an image, alt
     "See you there."), "Your tickets are confirmed."; a ticket for each
     live ticket ("Admit one · Sheltüh", the event's photo, title and
     venue, a dashed rule, date, time and ticket type, the QR, its code,
     "Show this at the door · ticket n of N"), up to
     `TICKET_EMAIL_MAX_FULL_TICKETS` (8); the first live ticket's wallet
     buttons (`ticketWalletLinks`), captioned "Adds ticket n of N" when
     there are several (the others' passes are on the ticket page); "tell a
     friend to tell a friend.", "Need help?" and the footer. A seat is one
     more field. A ticket already sent on (see "Ticket transfers") is drawn
     as sent ("Sent to {name} · accepted {date}", "This QR code no longer
     works"), with no code and no QR. Tickets past the cap are a ruled row
     each ("Ticket n of N", name and type, View: the ticket page), with no
     code. What the design leaves out is one tap away, with nothing drawn
     for it: the order line, the photo and the title link to
     `/checkout/success` for the order. All of it is in the plain-text part:
     "View your ticket(s)" and "Manage order" (that same link), the date,
     venue, address and directions, the Google, Apple `.ics` and Outlook
     calendar links (`lib/calendar.ts`), the host, last entry, the
     organiser's line on the ticket, "Before you go", the order summary
     (each line's all-inclusive amount from `lib/fees.ts`, left out if the
     lines don't add up to the total), the refund policy with
     `TICKET_EMAIL_ACL_STATEMENT`, the share links (WhatsApp, Messages,
     Email, Share page) and, with two or more live tickets, that each QR is
     one person's (`otherTicketsNote`), "Don't post screenshots of your
     tickets" and, only while sending is open (`ticketSendingOpen`: the
     flag on, the ticket's price allowed by `TICKET_TRANSFER_RULES`, before
     the cut-off), "Not arriving together? Send a friend their ticket" (the
     ticket page's `?send=n`). The buyer's name, also only there, is
     passed in only when support hasn't changed the order's email (the
     ticket page's `withBuyerName` rule; `ticketEmailBuyerName` in
     `lib/server/email-outbox.ts`). For an event that's no longer published
     (unpublished, back in draft or review, rejected) the photo, date,
     venue, links and wallet buttons are replaced by "This event is no
     longer listed. Contact support@…"
     (the ticket page's rule, and the public routes' `status =
     'published'`); the tickets still go out, and a resend follows the
     event's status at the time. The wordmark is a PNG (black on
     transparent, shown at 152×34 and 104×24,
     `public/email/headline/wordmark.png`, embedded as base64 in
     `lib/server/email-display.ts`, both written by
     `scripts/render-email-display.ts`) attached inline (`cid:`) like
     the QR codes, so it shows where Outlook blocks remote images; alt text
     "Sheltüh". The remote images are decorative and on the site's own
     origin, the same for everyone with no order data: the headline and the
     two dots in `public/email/headline/`, and the event's own photo
     (cropped to 232px tall where the client can, cut at that height where
     it can't). Gmail clips HTML over 102 KB: past 90 KB
     (`TICKET_EMAIL_HTML_BUDGET`; the largest order checkout allows is 400
     people) full tickets give way only if even no rows fit, then as many
     rows as the space left takes, and the rest are one line pointing at
     the ticket page ("Tickets n–N are on your ticket page", or "Ticket N
     is…" for one). The plain-text part has a line for every ticket: the
     entry code for each full ticket (the ones with a QR in the HTML), a
     View link for the rest. Each full ticket whose code matches
     `TICKET_CODE_PATTERN` gets its QR code (`SH1:` + code, level H,
     version 2, the plain symbol with nothing cleared: `ticketQrMatrix` in
     `lib/ticket-qr.ts` over the vendored encoder `lib/qr/qrcodegen.ts`; the
     ticket page's `TicketQr` adds the ü, the email doesn't) as a 1-bit PNG
     on its own white ground, a quiet zone in the image that keeps it
     scannable when a client darkens the cells around it
     (`ticketPosterQrPng` in `lib/server/qr-image.ts`: 176px of code, with
     28px of white at the sides, 24px above and 17px below, drawn at 3x;
     `tests/ticket-qr-decode.test.tsx` decodes it with ZXing at every shown
     size, on white and on black) attached inline (`cid:`, a
     multipart/related part, `EmailMessage.inlineImages`, named
     `ticket-<n>-qr.png`, never after the
     code), so it shows even where remote images are blocked. Alt text
     names the ticket and points at the backup code printed beneath it, and
     the plain-text part tells text-only readers to show the entry code
     (the QR is in the full email). A code that doesn't match the pattern
     gets no QR. Emails sent before QR codes (and the plain-text part) rely
     on the door typing in the code, which check-in accepts the same way;
     emails sent before Dec 2026 carry the earlier QR with the ü, which
     still scans. **Owner decision (14 Dec 2026):** every live ticket's QR in
     the email, as Figma "Ticket email v3" shows (this replaces the Nov 2026
     decision to put only the first ticket's QR in it). Accepted risk: the
     buyer's original ticket email keeps every ticket's original QR, so a
     ticket sent on later still has its old QR in that email; the door
     refuses the old code as `transferred`. The encoder was verified by
     decoding over a thousand codes, as matrices, PNGs and rendered email,
     with two independent decoders (jsQR, ZXing) outside the repo; the tests
     check the symbol's structure against the standard and pin a
     decoder-verified matrix. Email clients themselves aren't tested. Every customer and
     organiser email (the ticket email around its own card, the reminder,
     the holder message, free-ticket confirmation, waitlist, follower,
     invites and the welcome / onboarding emails) is built on one layout,
     `lib/server/email-kit.ts`, to the owner's Dec 2026 designs: a white
     600px column, the black wordmark over a hairline, two dots and a mono
     label, a Bootzy headline (always an image with alt text), ruled rows,
     body text in Regular with headings and values in Bold, an orange call
     to action with a white label, and one footer (no company line until the
     owner confirms it). Table layout and inline styles, Instrument Sans and
     IBM Plex Mono self-hosted, `mso-padding-alt` on the buttons, the
     preheader hidden with `mso-hide:all`, so the emails can't drift apart;
     `tests/server/email-brand.test.ts` holds every builder to it. The admin
     review and ops alert emails are the same with an outlined "Admin" tag,
     the organiser's own text under "As submitted by the organiser:", and a
     footer line saying why the reader got it. The sign-in emails
     (`supabase/templates/`) are generated from the same kit and pasted into
     Supabase by hand (`supabase/templates/README.md`). No
     email is left on the classic ivory page of `lib/server/email-layout.ts`
     (only its helpers, `escapeHtml` and the wordmark, are still shared).
     Organiser emails A4 (7 days after approval) and A5 (the morning after
     each event) are built (`lib/server/onboarding-email.ts`) but not sent:
     their triggers need new onboarding / outbox kinds, a migration.
   Free orders require the buyer's email address at checkout; a paid one
   has the address typed on our page (checked, and prefilled into Stripe's
   form) or, from an older client, the one Stripe's form collected. The same outbox carries waitlist emails
   (see "Waitlist"), claimed by the same workers (`claim_outbox_jobs`).
5. `/checkout/success?session_id=<order id>` polls
   `GET /api/orders/by-session/<id>`. The unguessable order id is the
   credential, so the response is only what that page shows: status, short
   reference, event title and slug, a masked email (`m***@example.com`;
   none once the order's email has been changed, except for the paying
   browser, which also gets the full `email` and `emailChange`: see "Buyer
   email checks"),
   subtotal, buyer fee, total; only while the order is `paid`, `eventListed`
   (whether the event is still published) and, only while it is, the
   event's current start and end, venue name and suburb (public event
   details; never the street address), and the ticket codes with type
   names, seat (reserved seating) and each ticket's `checkedInAt` (when it
   was admitted at the door, or null), so each ticket on the page shows the
   event (or, once it's unlisted, "This event is no longer listed" with the
   support address and no link to its page), its QR and backup code, and
   "Ready to scan" or "Checked in 8:42 pm"; and, for a refunded or
   refund-pending order, `refundReason`: `oversold` (no tickets were ever
   issued) or `refunded` (paid, then refunded in full; its tickets are void).
   Never the order, event or organiser ids, fee split, Stripe ids, line
   items or any of the order's timestamps but `createdAt` (when it was
   placed, for a paid order's receipt). Every response is `private, no-store`, an id that isn't shaped
   like one (`ord_` + 32 hex) is a 404 without a query, and a pending order
   reveals only its status. `/checkout/*` pages send `Referrer-Policy:
   no-referrer` and `X-Robots-Tag: noindex, nofollow` (`next.config.ts`).
   This page only reads. While the order is still pending after a couple of
   polls, it can ask `GET …/payment` once to tell a payment Stripe already
   has (`processing`: keep waiting, and the tickets follow by email if it's
   slow to clear) from a redirect-based payment that was cancelled or
   failed (`open`: nothing charged, with a way back to the payment page) or
   a checkout that's over (`closed`, `sold_out`).

### Accepted risks (embedded checkout)

- **The payment iframe sits on our page (PCI).** With Stripe's hosted page,
  nothing of ours ran beside the card form. Now `/checkout/pay` hosts
  Stripe's iframe, so a script injected into that page could, for example,
  overlay or replace the form. The card fields themselves are still
  Stripe's, in Stripe's iframe. The SAQ A eligibility criteria in PCI DSS
  v4.0.1 ask the merchant to confirm its site isn't susceptible to attacks
  from scripts that could affect the e-commerce system; check the current
  SAQ and Stripe's guidance before going live. **Follow-up: a strict
  Content Security Policy (nonces) on `/checkout/pay`.** It's sent
  as `Content-Security-Policy-Report-Only` on `/checkout/pay` for now,
  to be enforced once its reports are clean. It is the site's one policy
  ("Content Security Policy" below), which allows Stripe's hosts (Stripe
  publishes the list; it wasn't verified here).
- **The client secret goes to whoever has the order id.** The same model as
  the other `/orders/by-session` routes: the id is `ord_` + 32 hex, a
  UUIDv4, so 122 random bits (6 of its 128 are fixed by the format), sent
  only to the client that made the order (and in Stripe's `return_url`),
  and to a signed-in account whose verified email is the order's buyer
  email (My tickets, `GET /me/tickets`), only once it's paid, refunded or
  oversold: never a pending order's, so never one whose session can still
  be paid,
  never a `Referer` (`no-referrer`), never cached (`no-store`). With the
  secret, someone can mount the form and pay for that order; they can't
  change its amount. They can read what the form shows, until the session
  is expired at the pay deadline (15 minutes; Stripe's own expiry, 33
  minutes for general admission and 31 seated, if that fails): the order's
  line items and total (what our summary shows anyway) and, when the buyer
  typed one at checkout, the prefilled email address (`customer_email`).
  That is personal information, so the id stays a credential: never logged
  in full (short references only), and the expiry is kept short.
- **Order ids in request logs.** The id is in the path of
  `/api/orders/by-session/{orderId}/…` and in the query of
  `/checkout/pay?order=` and `/checkout/success?session_id=`, so Vercel's
  request logs hold it. Before adding a
  log drain or sharing logs, redact `ord_[0-9a-f]{32}` in them (replace
  with the short reference, or `ord_[redacted]`).
- **`GET …/payment` and paid checkout are rate-limited per client and per
  order, not globally.** A client with many addresses (a botnet, rotating
  IPv6 /64s) gets 30 payment reads and 10 paid GA checkouts a minute per
  address; the per-order limit still caps Stripe retrieves at 20 a minute
  per order, and trying ids is futile at 122 bits. A shared address with
  many real buyers (a phone network's CGNAT during a big on-sale) could
  meet a 429; the page then says to wait a minute. Raise
  `CHECKOUT_RATE_LIMITS` if it bites.
- **`closed` for an event that can't be booked isn't binding.** The
  session stays payable until the pay deadline expires it (15 minutes;
  Stripe's own 33 or 31 minutes if that fails) for a form already on screen. Such a
  payment is refunded automatically if the event is unpublished, and
  fulfilled if the event has only ended (`fulfil_order` is unchanged).
- **`no-referrer` on `/checkout/pay`.** Whether Apple Pay, Google Pay and
  Link work with it is unverified (sandbox checklist below). If the wallets
  don't appear on a domain whose methods are all `active`, the fallback is
  `strict-origin` on `/checkout/pay` only: it sends the origin, never the
  path or `?order=`. That changes `next.config.ts` (the `/checkout/*`
  headers), the page's own referrer meta in `app/checkout/pay/page.tsx` and
  the header assertion in `e2e/checkout-pay.spec.ts`; don't make it without
  a sandbox run showing it's needed.
- **Wallets and Link need a registered domain.** Per-deployment
  `*.vercel.app` preview URLs can't be registered ahead of time, so they
  show cards only. Test wallets on a stable preview domain (e.g.
  `preview.sheltuh.com.au`, registered in test mode) and on
  `sheltuh.com.au`.
- **In-app browsers.** Most discovery happens on Instagram, and whether
  Apple Pay or Google Pay appear inside its in-app browser (or the installed
  iOS app's standalone window) is unverified. Link and card entry still work
  there. An "open in your browser" hint would be a product decision.
- **Wallet iframes and the CSP.** Wallets and Link run inside Stripe's
  iframe, which our Report-Only policy doesn't govern; no CSP change is
  expected (unverified: the sandbox run must show no violations). The
  site's `Permissions-Policy` header (`lib/security-headers.ts`) doesn't
  name `payment`, so the browser's default applies and Stripe.js can hand
  the feature to its frames; it must stay that way
  (`tests/next-config.test.ts`).
- **Stripe.js on the payment page only.** Better for privacy, but Stripe's
  fraud checks (Radar) get fewer signals than with Stripe.js on every page.
- **Redirect-based payment methods** (if enabled in the Dashboard) can
  return outside the installed iOS app's standalone window.
- **Preview deploys.** The `return_url` uses `NEXT_PUBLIC_SITE_URL`, so a
  preview needs its own value or buyers return to production.
- **A session without a client secret** is left to expire in Stripe rather
  than expired straight away; its order is already failed (or its seats
  released), so a payment on it would be refunded as for any failed order.
- **Hosted sessions from before the deploy** still use `success_url` and
  `cancel_url` for up to 24 hours, so `/checkout/cancelled` stays (see "Not
  built yet").

### Owner sandbox checklist (embedded checkout)

Nothing below has been run against Stripe: the automated tests use a fake
Stripe. Run it in **test mode** before going live, with the Stripe CLI and
a local server (`npm run dev`, port 3000).

1. **Setup.** In `.env.local`: `STRIPE_SECRET_KEY` (`sk_test_…`) and
   `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (`pk_test_…`) from the **same**
   Stripe account (Developers → API keys). Run
   `stripe listen --forward-to localhost:3000/api/stripe/webhook`, put the
   `whsec_…` it prints in `STRIPE_WEBHOOK_SECRET`, then restart `next dev`
   (the publishable key is read at build/start). An organiser with payouts
   set up and a published event with a paid ticket type are needed.
2. **Success.** Pay with `4242 4242 4242 4242` (any future date, any CVC).
   Expect: the return page shows the tickets; `stripe listen` shows
   `checkout.session.completed` answered 200; in Stripe the payment has the
   application fee and the transfer to the connected account. This also
   proves Stripe accepts a `return_url` without `{CHECKOUT_SESSION_ID}`.
3. **Decline.** Pay with `4000 0000 0000 0002`. Expect: the form shows the
   decline, nothing redirects, the order stays `pending`
   (`select status from orders where id = '<order id>'`). Then pay with
   `4242…` in the same form: it succeeds as in 2.
4. **3D Secure.** Pay with `4000 0025 0000 3155`. "Complete" on the
   challenge succeeds as in 2; "Fail" shows an error and the order stays
   `pending`.
5. **Duplicate delivery.** Find the `checkout.session.completed` event id
   (`evt_…`) in `stripe listen`'s output or Developers → Events, then
   `stripe events resend evt_…`. Expect a 200, no new tickets, no second
   ticket email, `quantity_sold` unchanged. If the resend doesn't reach
   `stripe listen`, use the Dashboard's Resend on a deployed test endpoint.
6. **Sold out.** Set a ticket type's quantity to 1. Open its checkout in
   two browsers (or a normal and a private window) and pay in both. Expect:
   one gets the ticket; the other's order is refunded in full (refund,
   transfer reversed, application fee refunded) and its return page says
   so. Pressing Checkout once it's sold out gives the 409.
7. **Seated expiry.** Start a seated checkout, then
   `stripe checkout sessions expire cs_…` (the session id is the order's
   `stripe_checkout_session_id`). Expect: `checkout.session.expired` is
   answered 200, the seats are free again on the seat page, and reloading
   `/checkout/pay?order=…` shows the checkout has closed. Also: Back from
   the payment page releases the seats straight away.
8. **Reload.** Reload `/checkout/pay?order=…` on an open checkout. Expect
   the form to mount again: this proves `sessions.retrieve` returns the
   session's `client_secret`, which `GET …/payment` depends on.
9. `stripe trigger checkout.session.completed` (a session the app doesn't
   know) is answered 200 and changes nothing.
10. If a redirect-based method is enabled (Dashboard → Settings → Payment
    methods), cancel it at the provider: the return page offers to go back
    to the payment page, and nothing was charged.
11. **Wallets.** First `npm run payment-domains -- <domain>` with the test
    key: Apple Pay, Google Pay and Link all `active` (exit 0). Then, over
    HTTPS on that domain (not localhost, not a `*.vercel.app` URL): Apple Pay
    in iPhone Safari and in the installed iOS app; Google Pay in Android
    Chrome and desktop Chrome; and note what Instagram's in-app browser shows
    on iOS and Android. For each payment: the tickets are issued, Stripe
    shows the application fee and the transfer, and DevTools shows no
    Report-Only CSP violations on `/checkout/pay`. If the wallets don't
    appear although the domain's methods are active, see the `no-referrer`
    accepted risk above before changing anything.
12. **Link.** Signed out: pay with a test card, choosing to save it with
    Link; then start another checkout with the same email and pay with Link
    (one-time code, then one tap). Signed in: the email arrives prefilled.
    Both: tickets issued, fee and transfer as in 2, no CSP violations. Also
    (unverified, "Buyer email checks"): with an email typed on our page,
    whether Stripe's form lets the buyer edit the prefilled address; if it
    does, type another one and check the tickets still go to ours.
13. **Adaptive Pricing.** The form shows only A$ amounts, the total matches
    our summary to the cent, and Stripe → the payment shows AUD with no
    currency conversion (unverified for a buyer abroad: try a VPN if one is
    to hand).
14. `/checkout/pay` responses carry `Referrer-Policy: no-referrer` and
    `X-Robots-Tag: noindex, nofollow`; no other page requests
    `js.stripe.com`.

## Booking fee

6% of the ticket's face value, rounded to the nearest cent (half a cent
up), plus A$0.50, per paid ticket; free tickets carry none, and a paid
ticket costs at least A$1.00 (`MIN_PAID_TICKET_CENTS`, whose fee, 56 cents,
stays below it). It's defined only in `lib/fees.ts` (`BOOKING_FEE_RATE`,
`BOOKING_FEE_FLAT_CENTS`); the UI's prices and the checkout API's order
totals both come from it, and buyer-facing copy uses `describeBookingFee()`
so it can't drift. The database holds no rate: an order records the amounts
the API computed (`buyer_fee_cents`, `application_fee_cents`, `total_cents`)
and nothing recomputes them later. Owner decision, October 2026: 6% +
A$0.50, up from September 2026's 4% + A$0.50 (`docs/PROJECT_CONTEXT.md`).

Who pays it is set per ticket type (`feePolicy`). A new event starts on
the organiser absorbing it (the editor's "I absorb it", `DEFAULT_FEE_POLICY`
in `components/dashboard/editor/manage/manage-summary.ts`; owner decision,
December 2026, over the Figma frames' "Buyer pays"), so buyers see the
ticket price as is until the organiser chooses "Buyer pays".

**Changing the booking fee** (edit `lib/fees.ts`, then the tests that pin
amounts):

- **Existing orders keep their recorded fee.** Paid, refunded and pending
  orders aren't repriced; refunds, payment exceptions and analytics read
  the stored amounts, so they stay consistent with what Stripe charged.
- **Checkouts already open keep their Stripe amount.** A Checkout Session
  created before the change was priced from its order and isn't changed by
  a deploy. The webhook fulfils only when the session's `amount_total`
  equals the order's stored `total_cents` (`moneyMismatch`,
  `lib/server/handlers/orders.ts`), so an old session paid after the
  change matches its old order and is fulfilled as normal. The app's
  payment intents (see "App checkout") are made for the stored total and
  checked the same way (`amount_received`), under the same guard below.
- **A kept order isn't sent at the new fee.** The session's booking fee
  lines are priced by `lib/fees.ts` when the session is made, while the
  order's total was fixed when the order was. They can only differ for an
  order made before a change and reused by a retry after it (Stripe didn't
  answer; within `CHECKOUT_ATTEMPT.gaReuseWithin` or `seatedReuseWithin`).
  `runPaidCheckout` checks the session's line total against the stored
  `total_cents` before calling Stripe; on a difference it ends the attempt
  (the order failed, any seats released) with 409 `checkout_expired`, and
  the buyer's next press makes a new order at the current fee. Without the
  check, that session would charge more than the order and the webhook
  would refund it in full as an `amount_mismatch`.
- **Organisers who absorb the fee see a larger deduction** from each new
  sale (an A$30 ticket: A$2.30 instead of A$1.70), and buyer-pays prices
  rise by the same amount; the change applies only to sales after the
  deploy.

## Promo codes

A host's code takes a percentage or a dollar amount off tickets of one event
(`supabase/migrations/20261228000000_promo_codes.sql`, `lib/promo-codes.ts`,
`lib/server/promo-codes.ts`, `lib/server/handlers/promo-codes.ts`). General
admission only, one code per order.

- **The price.** The server lowers `unitPriceCents` in the order's own lines
  before anything else is worked out, and keeps the full price beside it
  (`OrderLineItem.promo`: `codeId`, `code`, `fullPriceCents`, on the lines the
  code made cheaper). Fees, Stripe's amounts, refunds, payouts, emails and
  analytics read those lines or the order's totals, so none of them knows
  about codes. The client sends the code's text and nothing else that counts.
  The maths is `promoPriceCents` (`lib/promo-codes.ts`), per ticket (per group
  for a group ticket): only 100% off makes a ticket free, with no fee.
  Everything else stops at A$1.00 (`MIN_PAID_TICKET_CENTS`), a dollar amount
  above the ticket's price included; a percentage's discount is rounded half
  up to the cent. A ticket that ends up no cheaper isn't covered, nor is a
  group ticket by a 100% code (`ticket_types_group_paid`). The database
  refuses an order that breaks this (`orders_promo_code_price`). The booking fee is
  worked out on the discounted price, whoever pays it.
- **At checkout** (`createCheckout`). `promoCode` is part of the attempt's
  fingerprint (last, only when there is one, so a basket without a code hashes
  as before), and a repeat of a request is answered before the code is looked
  at: a replay keeps its first answer even once the code has ended. Then the
  code is read, with the attempt's own kept order left out of its uses, and
  the lines are priced. A refusal looks at the attempt once more, so a double
  click that loses the last use to its twin gets the twin's answer. A code that
  makes the whole order free takes the free path (see "Free tickets"), with
  every limit there; Support Sheltüh is then refused. One that makes some of
  the tickets free while others still have to be paid for is refused (400
  `promo_code_free_tickets_alone`, `refuseFreeBesidePaid`; the database too):
  the free tickets a person can have are counted on wholly free orders. A seated checkout with a
  code is refused. A checkout without one never reads the codes.
- **The limit.** Uses are counted, never stored (`promo_code_uses`), and only
  for a code with a limit: `paid`
  orders with the code, and `pending` ones with something to pay. The pending
  order is the reservation, so an order that expires, fails, is cancelled or is
  refunded in full gives its use back with nothing to undo; a part refund
  doesn't. A guest's unconfirmed free booking holds none. One order is one use,
  however many tickets.
- **The binding check** is the `orders_promo_code` trigger, on every insert
  into `orders` whose lines carry a code, whichever path makes it. It locks the
  code's row, then reads its state in the next statement, so the count includes
  the orders it waited for: buyers after the last use are decided one at a
  time. It also sets `orders.promo_code_id`. Lock order: the event, the code,
  then ticket types and seats. The app's look before it is only for a friendly
  answer; the trigger's refusal is the same 409.
- **One client's share.** A client's unpaid card orders can hold at most half
  of a limited code's uses, rounded down, at least one and never more than
  five: past that its next checkout is a 409 `promo_code_busy` ("try again in a few minutes"),
  so unpaid checkouts from one place can't hold all of a code with more than one use.
  The same trigger decides it (`orders_promo_code_client`), under the code's
  lock, so checkouts at once can't pass it together; the app looks first
  (`clientHoldsItsShare`), before the checkout limits are taken, so waiting
  for a code doesn't use up a connection's checkouts. The client is the
  checkout attempt's `client_key`, found by `checkout_attempts_order_idx`;
  without a client IP there's no such limit. Paid orders and a code without a
  limit aren't counted.
- **A payment is never refused over a code.** `fulfil_order` doesn't look at
  it, so a checkout opened before the code was turned off, ended or had its
  limit lowered is charged, and honoured, at the price it was opened at.
- **A guest's free booking** is checked again when its link is confirmed
  (`confirm_free_order`): the code must still be on and have a use left, and
  the ticket must still cost what it did (or have become free). The last day is
  judged at the time of booking, not of confirming. Otherwise 409, and nothing
  is issued. With no use left (409 `promo_code_busy`) the booking stays as it
  is and the link still works, since a use may come back (a refund, or a
  higher limit); any other refusal ends the booking. Any later migration that redefines `confirm_free_order` must keep
  both checks.
- **Guessing.** Every code that can't be used gets one identical answer (409
  `promo_code_invalid`, `PROMO_CODE_INVALID`): no such code, off, ended, used
  up, another event's, or not for these tickets. The lookup is a POST, so a
  code is never in a URL, and codes are never logged. 60 wrong tries per client
  per 10 minutes (`PROMO_CODE_LIMIT`), lookups and checkouts together. Each try
  takes its hit before the code is looked at, so tries at once can't get past
  the limit, and a code that can be used for the basket gives that one hit back
  (`giveBackOneHit`; a counter never goes below 1), so buyers sharing one
  address don't use the limit up. Lookups of any code also have a far looser
  limit, 600 per client per 10 minutes (`PROMO_LOOKUP_LIMIT`). Both fail open,
  logged, without a client IP or the secret, as the checkout's other limits.
  Wrong codes are counted per event as well, across every client: more than
  300 in 10 minutes (`WRONG_CODE_ALERT`) emails the admins, at most once an
  hour per event, without the codes. That count never refuses anyone.
- **The host's side.** At most 20 codes an event (`MAX_PROMO_CODES_PER_EVENT`),
  3 to 20 letters and digits, stored in upper case. On/off, the limit and the
  last day can change; the code, its discount and its tickets can't. The last
  day runs to midnight in the event's own zone. A code any order has used can't
  be deleted (the orders' foreign key), only turned off.
- **Either deploy order works.** Before the migration no code is valid, the
  host's routes answer 503 `promo_codes_unavailable`, and checkouts without a
  code are unaffected (`promoCodesMissing`). After it, an app without this
  feature makes orders as before.

### Accepted limits (promo codes)

- An open card checkout holds its use until it's paid, cancelled or closed at
  its 15-minute deadline (by the sweep within about 2 minutes more), so a
  nearly used-up code can refuse buyers while others are paying. It's held for
  longer while the payment isn't settled: Stripe can't be asked, or has the
  payment but it hasn't cleared ("Checkout pay deadline").
- The try limit and the share of a limited code are per connection, so buyers
  sharing one address share them: a small code can be busy for one of them
  while another pays, and wrong codes from one count for all.
- A code with only a few uses can be held by unpaid checkouts, for as long as
  new ones are opened: each closes at its deadline, as above, but nothing
  limits how long a code can be held in all. A host can raise the code's limit
  meanwhile, or turn it off and make another.
- If the app is rolled back after the migration, a guest confirming a free
  booking whose code has ended gets a generic error; nothing is issued.

## Publishing events

Approved organisers publish their own events straight away (owner
decision, 27 Oct 2026; `supabase/migrations/20261111000000_event_publish_now.sql`,
`lib/server/handlers/event-publish.ts`). The person check is on the
organiser: every organiser is checked by an admin before they can publish
(the application review, see "Organiser profiles"). Their events are checked
after the fact, and a few kinds go to the review queue first.

- **The status flow.**
  - An organiser's draft (or rejected) event: `POST /events/{id}/publish`
    → `published`, or → `pending_review` when an exception below applies
    (the response's `status` says which). It needs a confirmed venue
    location first (409 `location_required`; see "Venue location"), and a
    profile picture (below).
  - `POST /events/{id}/submit` (always → `pending_review`) is kept for the
    previous editor and the deploy window, unchanged apart from
    `location_required` and the profile picture (see "Not built yet").
  - Admins: `pending_review` → `published` (approve) or `rejected`;
    `published` → draft (unpublish, with an optional reason); an admin's
    create or edit can publish directly ("Admin authoring"); a takedown
    unpublishes the organiser's published events and rejects those waiting
    ("Organiser profiles").
- **A profile picture first** (owner decision, 21 Dec 2026;
  `lib/server/logo-refusal.ts`). An organiser's publish or submit of a
  draft or rejected event needs their logo (`private.organiser_logos`, the
  "Logo" of "Organiser profiles"; the UI calls it their profile picture):
  400 `code: "logo_required"`, `fieldErrors.logo` "Add a profile picture
  before publishing.", nothing written. Checked in the handlers, after who
  may and whose event (401, 403, 404 as before) and before the database
  call, so **no migration**: nothing already live is touched. Only a draft
  or rejected event is refused, so a repeat publish of a live event is
  still the idempotent 200 and one waiting for review still gets its 409.
  **Nobody gets round it** (owner, 25 Dec 2026): for an approved organiser
  without one every dashboard page is the picture field (`PictureRequired`,
  from `OrganiserShell`) but the door scanner and the Profile page
  (`pathNeedsPicture`). It's the dashboard's rule, not the API's: their live
  events, tickets and door carry on. A page already open stays open if the
  picture is removed meanwhile, so in the editor the picture is
  added in place, never on another page (the editor has no autosave, so
  leaving would lose an unsaved event): Check it has a Profile picture row
  to fix and the picture field (`OrganiserLogoField`) under the list, and
  Publish… says so before asking the API, with the field moved under its
  refusal. A picture added there clears the refusal and the row (the steps mark it done), and
  updates the page's organiser (`announceOrganiserChange`, so
  `organiserHasLogo` follows). A new organiser joining with
  a link adds one before the dashboard opens; an applicant is told on the
  form and adds it once approved (the logo upload is for approved
  organisers only). **Admins are exempt**: admin authoring (a
  platform-managed organiser has no owner, so no way to add a logo) and an
  admin's approval of an event waiting for review (submitted before the
  rule, or before the organiser removed their logo) are their own judgement.
  An admin who also runs an organiser publishes its events through the
  organiser routes, so the rule applies to them there. Read outside the
  publish's transaction: a logo removed from another tab in between doesn't
  stop that one publish (no invariant depends on it).
- **Logged as `approved`, by the organiser.** A publish that goes live is
  `transition_event` → `published` with action `approved` and the
  organiser's own account as the actor: not a new action. So everything that
  reads "approved before" treats it as an admin's approval: the ticketing
  freeze (`edit_event_draft`, `admin_edit_event`), the seat-map freeze,
  `ticketingLocked` (and the dashboard's "Unpublished" state), trending's
  6-hour rule and "just announced", and analytics' `everPublished`. The
  organiser's view of the log shows the entry as theirs (it's their
  account), not "Sheltüh team". Admin reads tell the two apart by comparing
  the latest approval's actor with the organiser's owner:
  `AdminEventRecord.publishedAt` and `publishedBy` (`"organiser"` or
  `"sheltuh"`), on published events only.
- **What sends it to review instead** (→ `pending_review`, logged
  `submitted`; the review email's trigger queues the admins' email, as for a
  submit). Any one of these, the caps checked last, after the checks that
  write nothing
  (`not_found` → 404; `already_published` → the API's idempotent 200;
  `in_review`, `ended`, `payouts_required`, `location_required` and `stale`
  → 409):
  1. the organiser's events are reviewed (`organisers.event_review_required`,
     an admin's switch, below);
  2. it's rejected now, or an admin's latest decision about it (the latest
     `approved` / `rejected` / `unpublished` entry) is `rejected` or
     `unpublished`: a republish after an admin removed it is an admin's call;
  3. it has a seat map (seated on-sales stay a human decision until hold
     protection exists: "Not built yet");
  4. its ticket link is on a site that isn't a known ticketing site
     (`p_force_review`, set by the API when `ticketProviderName` is null:
     anything not in `KNOWN_TICKETING_HOSTS`; see "External ticketing");
  5. **the organiser's first paid event sold on Sheltüh** (owner decision,
     27 Oct 2026; `20261111000200_first_paid_event_review.sql`): the event
     has a Sheltüh ticket type priced above 0 (`ticketing_mode` `sheltuh`),
     and the organiser has no event that is paid on Sheltüh whose latest
     admin decision (its newest `approved` / `rejected` / `unpublished`
     entry) is an `approved` logged by someone other than the organiser's
     owner. In words: "has had a paid Sheltüh event approved by Sheltüh
     before, and not since taken down". An admin's approval or publish
     counts; the organiser's own publishes never do; an approved event that
     has since ended still counts; one Sheltüh later unpublished, rejected
     or took down doesn't. Free events and events whose tickets are sold
     elsewhere always publish at once (Sheltüh takes no money for them).
     Read with the organiser's events (`events_organiser_created_idx`), their
     ticket types (primary key) and each one's latest decision
     (`event_moderation_log_event_idx`); no lock is needed: a concurrent
     admin approval not yet seen only sends this one to review;
  6. the caps: 10 self-publishes per account per 24 hours (`event_publishes`
     in `private.rate_limits`), then 100 per 24 hours platform-wide
     (`event_self_publishes_daily` in `private.platform_rate_limits`).
     Taken last, the account's first, so an event that goes to review
     anyway takes no slot and an account's refusal takes no platform slot.
     Over either, the event goes to review: a publish is never refused for
     the caps.

  Events with a clip are **not** sent to review (owner decision B-D1).
- **Why it went to review** (`PublishEventResponse.reviewReason`, only when
  this call sent it there): the first rule above that applied, as
  `publish_event` returns it (`submitted:<reason>`): `review_required` (1),
  `removed_before` (2), `seated` (3), `unknown_ticket_site` (4),
  `first_paid_event` (5), `daily_limit` (6). Absent when it went live or was
  already published; an unknown value from a newer database is dropped
  (`parsePublishResult`), so clients show a general message.
- **The review switch**
  (`POST /admin/organisers/{id}/event-review {required, reason}`,
  `private.set_event_review_required`): an admin turns
  review of one organiser's events on or off, with a reason (1–500
  characters), any organiser status. Logged on the organiser's log as a
  `profile_edit` by the admin (`changed_fields.event_review_required`, `"on"`
  / `"off"`); setting what's already set changes and logs nothing.
  `eventReviewRequired` is on `AdminOrganiserRecord` and on the organiser's
  own `OrganiserRecord` (`GET /organisers/me`), so the editor can say a
  publish will go to review.
- **Unpublishing** (`POST /admin/events/{id}/unpublish {reason?,
  reviewFuture?}`): back to draft, nothing deleted. The optional reason
  (1–500 characters, cleaned like a message; absent, null or blank: none)
  is logged with the `unpublished` entry and stored as the event's
  `rejectionReason`, which the organiser sees. Publishing it again goes to
  review (rule 2). `reviewFuture: true` also turns on the organiser's review
  switch (below), so the same content posted as a new event goes to review
  too: `private.admin_unpublish_event` locks the organiser, then unpublishes
  the event and calls `set_event_review_required` (logged as the admin's
  `profile_edit`, reason `Event unpublished: <reason>` or a fixed one), in
  one transaction; an event no longer published is a 409 with neither
  done. No email to the organiser yet ("Not built yet").
- **Checking after the fact.** Admins get an `event_published` email per
  self-published event ("Admin review emails");
  `GET /admin/events?status=published&recent=1` lists events that went live (their
  latest approval, by an admin or the organiser) in the last 14 days, newest
  first, ended ones included unless `upcoming=1` (the email links to the
  admin UI's "Recently published" view, `/admin/events?status=published&view=recent`);
  and `GET /admin/summary`'s `eventsPublishedByOrganisers {count,
  windowHours: 72}` counts events still published whose latest approval in
  the last 72 hours was the organiser's own. Both are served by the partial
  index `event_moderation_log_approved_idx`.
- **After the response** (`Deps.defer`, the route's `maxDuration` 60 s):
  live, the followers' emails (`notify_followers`, first publish only, as
  any publish) then the admins' `event_published` email, sharing one 30-second
  budget (`sendSelfPublishEmailsSoon`); to review, the review email
  (`sendReviewEmailsSoon`). Whatever doesn't fit waits for the outbox cron.
- **Locks.** `publish_event` share-locks the organiser, then locks the event
  (for no key update), as `submit_event`, an admin's approval and
  `suspend_organiser` (organiser, then events) do, so none of them can
  deadlock with it, and a takedown, a payouts change or the review switch
  either waits for the publish or is seen by it. Then the rate-limit rows,
  then (`queue_review_email`) the per-event advisory lock and the email
  limits. The API passes the ticket link it judged; a different stored link
  is `stale` (409 `event_changed`), closing the gap between the API's check
  and the write.
- **The route's module stays light**: `event-publish.ts` doesn't import
  `lib/server/event-input.ts` or `handlers/events.ts` (the 290 kB suburb
  table); `tests/server/event-publish.test.ts` checks the import graph.

### Accepted risks (publishing)

- **Anything an approved organiser publishes is live until an admin acts.**
  Misleading or offensive content, a wrong date or a bad ticket link on a
  known ticketing site goes live at once; the controls are the organiser
  check before they can publish, the admins' email, the "Recently
  published" view and count, unpublishing (with a reason, and optionally
  review of the organiser's next events), the per-organiser review switch
  and the takedown.
- **Paid events go live without a check once Sheltüh has approved one.**
  An organiser's first paid Sheltüh event is reviewed (rule 5), so a fake
  paid listing from a new organiser can't take money unchecked. After that,
  their paid events go live at once and destination charges pay the
  organiser at payment time, before any admin has looked; refunds with
  `reverse_transfer` can't recover money already paid out, and disputes are
  manual. With delayed payouts on (`DELAYED_PAYOUTS=1`, see "Delayed
  payouts") new orders are paid out 2 days after the event ends instead,
  which gives an admin the window to unpublish a fake event before any money
  moves (an unpublished event's orders are held); orders made before the
  switch, and while it is off, are still paid at payment time. The rule
  reads the current ticket prices, so an event that was free when Sheltüh
  approved it and was later made paid (by an admin's edit) counts as an
  approved paid event.
- **Recreating an unpublished event** gets around rule 2 (it's per event)
  unless the admin ticks "review their next events" (`reviewFuture`) or
  turns on the review switch. Trending waits 6 hours after the latest
  approval, so a self-published event isn't in the home's Popular right now before
  admins have had a chance to look.
- **Followers are emailed at once** (owner decision B-D4), before any admin
  has looked; an email sent can't be recalled. One per follower per
  organiser per 24 hours, as for any publish ("Following organisers").
- **After an unpublish, CDN windows still apply**: up to about 3 minutes
  for the feed, about a minute for the event's page, up to an hour for its
  image ("CDN windows").
- **The platform cap is shared.** Ten accounts at their own cap could use
  up the day's 100, after which everyone's publishes go to review (nothing
  is refused or lost; admins see them in the queue).
- **Admin emails are throttled** (10 a day per account, 100 a day
  platform-wide, at most one waiting per event); past that no email is
  queued, but the "Recently published" view and the summary count still show
  every event. One email per event will get noisy at scale; a daily digest
  is the next step.
- **Organisers still can't edit a published event** (owner decision B-D5):
  an admin edits it, or unpublishes it so the organiser can, and it then goes
  through review. The one exception: raising a general admission ticket
  type's total (owner-approved; "Releasing more tickets").
- **Concurrency** (the caps, a publish racing a takedown, the review switch
  or a payouts change) is enforced by row locks and rate-limit rows, but
  PGlite runs on one connection: run `tests/server` on a real Postgres
  (`TEST_DATABASE_URL`) before relying on it.

## Payouts before paid events

An organiser has to set up payouts (Stripe Connect, `organisers.payouts_enabled`) before an event with a paid Sheltüh ticket type can be submitted for review or published. Migration `20261109000000_paid_events_need_payouts.sql` enforces this in the database, whatever the code does:

- `events_paid_tickets_need_payouts` refuses a move to `pending_review` or `published` for a Sheltüh-ticketed event with a ticket type priced above 0 while its organiser's payouts are off. This covers the organiser's submit and resubmit, the organiser's publish (`publish_event`, either outcome), an admin's approval, and an admin's publish through `admin_create_event` or `admin_edit_event`. A move back to draft or rejected (unpublish, reject, takedown) is never refused.
- `ticket_types_paid_need_payouts` refuses a new paid ticket type, or a free one made paid, while the event is `pending_review` or `published` and the organiser has an owner and no payouts. Existing paid types stay editable; if payouts are turned off later, checkout's own guard refuses sales (`orders.ts`).
- `private.submit_event` is the organiser's submit, and `private.publish_event` the organiser's publish (see "Publishing events"). Each share-locks the organiser, then locks the event, so a concurrent Stripe re-sync either waits for it or is seen by it. Each returns `payouts_required` rather than raising (the publish route's message is `PAYOUTS_REQUIRED_TO_PUBLISH`).

The API answers 409 with `code: "payouts_required"` (`lib/api/events.ts`: `isPayoutsRequiredError`); admin create and edit responses also carry `fieldErrors.ticketTypes`. Drafts, free events and external ticketing never need payouts. Platform-managed organisers can't have payouts or paid ticket types at all (`organisers_platform_no_payouts`, `ticket_types_platform_free_only`), so the rule changes nothing for them. The editor warns up front using `OrganiserRecord.payoutsEnabled` from `GET /api/organisers/me`.

## Delayed payouts

Organisers are paid about 2 days after their event ends, not when each ticket is bought (owner decision; `supabase/migrations/20261119000000_delayed_payouts.sql`, `lib/server/order-transfers.ts`, `lib/server/handlers/payouts.ts`). It is "separate charges and transfers": the buyer's payment lands on the platform, and one Stripe transfer per paid order moves the organiser's share to their connected account once `events.ends_at + 48 hours` has passed. Economics are unchanged: the platform still pays Stripe's processing fee, the transfer is `total_cents - support_cents - application_fee_cents` (the same stored columns a destination charge's `application_fee_amount` was made from; `lib/fees.ts` is untouched), and Support Sheltüh and the booking fee never leave the platform.

**The switch.** `DELAYED_PAYOUTS=1` (server-only; `Deps.delayedPayouts`) makes *new* paid checkouts (general admission and seated) transfer orders. Unset or anything else is today's behaviour exactly: the session parameters are byte for byte what they were (`tests/server/order-transfers.test.ts` compares them). The method is stored on the order (`orders.payout_method`) in `runPaidCheckout`, once, while the order is pending, before its Stripe session is made, and everything afterwards follows the order, never the switch: a retry of a checkout, a refund, the payouts job. Existing orders stay `destination` and are **never** transferred (the database refuses it three ways: `due_transfer_orders` only returns paid `transfer` orders, a trigger on `order_transfers` refuses a row for anything else, and `payout_method` can't change after `pending`). Turning the switch off later doesn't strand `transfer` orders: the job pays them out all the same.

**The checkout session** of a `transfer` order has `payment_intent_data: {transfer_group: <order id>, metadata: {orderId, eventId}}` and no `transfer_data`, `application_fee_amount` or `on_behalf_of`. The metadata (which the charge inherits) and the group are how a refund and a transfer are matched to the order, since the charge no longer names the organiser.

**When a transfer is due** (`private.due_transfer_orders`): the order is `paid`, a `transfer` order, with a payment intent, nothing refunded (not even in part), and a share above zero; its event is still `published` and ended at least 48 hours ago; its organiser is `approved` with payouts enabled and an account. Anything else is not due: an unpublished or rejected event, a suspended organiser or one whose payouts went off, simply isn't claimed until it is right again. The job runs hourly (`vercel.json`, at half past), so a share is sent within an hour of becoming due, about 2 days after the event ends, and Stripe then pays the organiser's bank on its own schedule (usually 1 to 3 business days).

**The job** (`runOrderTransfers`, `GET /api/cron/payouts`, `CRON_SECRET`; `maxDuration` 60 s): up to 50 transfers a run, 4 at once, no new one started after 25 seconds (so the run ends within 55: three Stripe calls of 10 s at most can follow the last start). Each worker leases one row (`claim_due_transfers`: `skip locked`, a row made on the spot for a newly due order with attempt 1, a lapsed lease taken over) and then:

1. Reads the payment intent with its charge from Stripe (10 s timeout, no automatic retry) and holds the transfer unless the charge is succeeded, paid, whole (no refund in Stripe even if the webhook hasn't arrived), undisputed, in A$ for the order's total, a plain platform charge (a charge with `transfer_data` or `on_behalf_of` is held as `destination_charge`: it already paid its organiser) and carries this order's id. Held rows wait for a person (admin `release`).
2. Asks Stripe for transfers in the order's transfer group to the organiser (`transfers.list`, always, before creating): one for the share is **adopted** (a worker died after Stripe accepted the request), one reversed since or for another amount is held (`transfer_reversed`, `transfer_mismatch`), never replaced.
3. Calls `private.begin_transfer_create` (`recheckBeforeCreate`): under the order's lock it holds the transfer if the order is no longer `paid` or has any refund recorded, does nothing if the row is no longer leased to this worker, and otherwise sets `create_started` on the row, in the same transaction as the check (so a refund either is seen here, or finds the flag set). Then creates the transfer: `amount` the stored share, `currency: aud`, `destination`, `source_transaction` the order's charge (so it can be sent before the funds settle), `transfer_group` the order id, `metadata {orderId, eventId}`, idempotency key `order-transfer-<order id>-<key_version>`, 10 s timeout and `maxNetworkRetries: 0` (the next attempt is the retry, and it looks first).
4. Records the outcome (`finish_order_transfer`).

*An order is transferred at most once*, because of: the unique `order_id` (one row, ever); the per-order idempotency key; the look-before-create adoption, which also covers a lease that lapsed mid-call; `skip locked` leases; and the database's own refusals above. Only a **definite** rejection (Stripe answered with an invalid-request error and did nothing) moves the key on (`key_version + 1`), because Stripe replays a stored error for the same key; every unknown outcome (timeout, dropped connection, 5xx, rate limit, conflict, authentication) keeps the key and is checked by the next attempt's look.

*Failures.* Attempts are counted when a row is leased. After the 1st to 4th failure the row waits 1 hour, 6 hours, 24 hours, 24 hours (`retry`; on Hobby's daily cron each retry waits for the next run); the 5th is final (`failed`), opening a `transfer_failed` payment exception with an ops alert. `balance_insufficient` opens the exception (and alert) at once and keeps retrying, so the owner can top up the balance; an account Stripe won't pay (`account_invalid`…) is `held` for a person; an authentication or permission error retries with an alert. A `transfer_failed` exception resolves itself (`resolution: auto`) when the transfer is finally sent. A lease that lapses on the last allowed attempt fails the row the same way (that attempt may have made the transfer: check Stripe before retrying). Admins act on rows with retry, release or cancel (below).

*Refunds.*
- **Before the transfer:** the platform's balance pays the refund, so `refundOversoldOrder` and `refundPaymentForFailedOrder` leave out `reverse_transfer` and `refund_application_fee` for a `transfer` order (Stripe refuses them on a charge with no transfer, and there is nothing to reverse); destination orders still send both. `charge.refunded` for a `transfer` order is matched to its order by the charge's metadata (`organiserAccountOfCharge`: the payment intent is read from Stripe if the charge lacks it, and only when the payment isn't recorded yet), so an early refund is held for the payment exactly as for a destination charge. After the order's refund is recorded, `private.flag_transfer_after_refund` (idempotent, run for every delivery) **holds** an unsent transfer of an order refunded in part (no inference from amounts: a `partial_refund` exception is for a person, as ever), and **cancels** one of an order refunded in full only when Stripe was never asked to create it (`create_started` false). If a create request may have reached Stripe (`create_started` true: its response was lost, or its worker died before recording it), the organiser may already hold the money and cancelling would hide it for good (the claim and the admin's look at Stripe both skip cancelled rows, so no reversal would ever be raised and the platform would fund the refund). Such a row is not cancelled: it is **held** (`last_error: refunded_outcome_unknown`, the lease cleared; a worker's late `sent` is still recorded) and a `transfer_reversal_required` exception (urgent, with an ops alert, `reason: refunded_outcome_unknown`) tells an admin to check Stripe. The admin's `cancel` asks Stripe first (`adoptTransferBeforeCancel`): if Stripe has the transfer it is recorded as `sent` and the same exception becomes `reason: refunded_after_transfer` (reverse it, below); if Stripe has none the row is cancelled and `admin_transfer_action` resolves the exception (`resolution: admin`). Retry and release are refused for a refunded order (`transfer_not_payable`).
- **After the transfer (or the cancel):** Stripe doesn't take a transfer back by itself, so `flag_transfer_after_refund` opens a `transfer_reversal_required` payment exception (urgent, with an ops alert) and the owner reverses the transfer by hand (`docs/supabase-setup.md`, "Reversing a transfer after a late refund"). The same exception opens if a refund lands while the job is making the transfer (`finish_order_transfer` rechecks the order under its lock), and it opens one (`reason: transfer_after_cancel`) when a transfer reaches Stripe after an admin cancelled the row: the row stays `cancelled` but records the transfer, because the organiser may be paid twice (the transfer and the hand payment).
- **Disputes:** a disputed charge is held by the job; once a dispute exists after the transfer, it is the owner's to handle in Stripe (the platform bears dispute losses on these accounts).

**Rollout.** (1) Apply the migration (the previous app is unaffected; the migration goes first: the new app tolerates the old schema only for the reads that would break paid checkouts, refunds and the admin summary, `lib/server/payout-schema.ts`, treating every order as `destination` and logging one warning, but the payouts job and pages need the migration). (2) Deploy with `DELAYED_PAYOUTS` unset (= today). (3) Try it in Stripe test mode on a Preview deployment. (4) Set the platform's Stripe payouts to manual (`docs/supabase-setup.md`, "Delayed payouts"): the platform balance must keep the organisers' money until it is transferred. (5) Set `DELAYED_PAYOUTS=1`. To go back, unset it: existing `transfer` orders are still paid out.

**API.**
- `GET /api/organisers/me/payouts?limit&cursor`: `OrganiserPayouts` (`lib/api/types.ts`): per event with orders ever paid by card (paid, or refunded in full after it was paid: it has tickets), newest end first, `paidOutCents` (destination orders: paid with the payment), `pendingCents` (waiting for the transfer: not due yet, waiting, held or failed) and `sentCents` (transferred), all three over orders still paid; `beforeRefundsCents` (the share of every order ever paid), `refundedCents` (the share of those refunded in full: a partial refund isn't subtracted anywhere), `absorbedFeesCents` (application fee less the buyer's fee, over paid orders) and `paidAt` (the last transfer sent); the organiser's share only, plus `dueAt` while something is pending. Per row, `beforeRefunds - refunded = paidOut + pending + sent`, except a transfer an admin cancelled to pay by hand (in none of the three). Totals over all events; `year` (this calendar year in Melbourne, over the events whose end, in their own zone, falls in it: paid out with the payment or transferred, fees absorbed, refunded; no migration, `EVENT_YEAR`) and `statementYears` (years with such an event, newest first); `delayedPayouts` (the switch) and `payoutDelayHours` (48). 401; 404 without an organiser application; 429 over 60 a minute per account (`organiser_payouts`). `private, no-store`.
- `GET /api/organisers/me/payout-account` (`lib/server/handlers/payout-account.ts`, client `getPayoutAccount`): the bank name and last 4 digits of the AUD bank account Stripe pays the organiser into, for the payouts page. Asked of Stripe on each read and never stored or logged; `{ account: null }` whenever there is nothing to show (including Stripe errors, which log the error type only), so the page just leaves the bank out.
- `GET /api/organisers/me/payouts/statement.csv?year=YYYY` (`getMyPayoutStatement`, client `downloadPayoutStatement`): one year's statement (events by `EVENT_YEAR`), oldest end first, one row per event with orders ever paid, then a Total row. Columns: Event, Ended (local date), Status (`Due` while anything waits for its transfer, with the due date; `Refunded` when every order was refunded in full; otherwise `Paid`, dated by the last transfer: shares paid with the payment, or paid by hand, have no date), Gross, Refunds, Fees absorbed, Amount (paid out + sent + pending), Paid/Due date. Partial refunds aren't subtracted (as the report). Money and dates only, never buyer data; organiser titles go through `csvCell` (formulas defused). 400 `fieldErrors.year` (four digits, 2000 to 2100); 401; 404 without an organiser application; 429 over 20 an hour per account (`payout_statements`). A `private, no-store` attachment, `sheltuh-statement_YYYY.csv`.
- `GET /api/admin/transfers?status&limit&cursor`: `AdminTransfersPage`: `counts` per status, `owedToOrganisersCents` (what the platform holds for organisers: shares of paid `transfer` orders not yet sent or cancelled), `lastRun` (the payouts cron's last finished run, from `private.cron_runs`), and `items` (`AdminTransfer`, order by short reference only). `status` is a transfer status or `open` (default: failed, held, retry and sending, oldest first). 401/403; 400 for another status or cursor.
- `POST /api/admin/transfers/{transferId}/action` `{action}`: `retry` (a failed or waiting transfer: due now, with a fresh set of attempts), `release` (a held one: the same) or `cancel` (a held, waiting or failed one: never sent; the organiser is paid by hand). A cancel first asks Stripe for a transfer in the order's group to the organiser (`lookupOrderTransfer`, always, whatever the row's status or last error: any claimed row may have reached Stripe): a whole transfer for the share is recorded as `sent` and returned instead of cancelling; any other transfer is a 409 `transfer_exists_in_stripe`; Stripe unreachable is a 503 `transfer_stripe_unavailable`, and nothing changes. The expected status is part of the update. 400 `fieldErrors.action`; 404 unknown or malformed id; 409 `code: "transfer_in_progress"` (a worker has it), `"transfer_state_conflict"` (not in a status this action applies to: sent and cancelled are final) or `"transfer_not_payable"` (the order was refunded since: retry and release are refused, cancel is not). Returns the `AdminTransfer`.
- `GET /api/cron/payouts`: the job; returns `{claimed, sent, retrying, held, failed, leaseLost}`; 401 without the secret.
- Payment exception kinds `transfer_failed` and `transfer_reversal_required` appear in `GET /api/admin/payment-exceptions` (the latter always `urgent`) and the ops alert email.

**Accepted limits.**
- The share arrives 2 to 3 days after the event, not at exactly 48 hours, and a retry on Hobby waits for the next daily run (Supabase Cron can call the route more often: `docs/schedules.md`).
- A transfer reversed in the Stripe dashboard by hand isn't noticed except through the refund path above: the row stays `sent`.
- Free events and organisers with no paid orders have no transfers; a platform-managed organiser can't sell paid tickets at all.
- The transfer list scan for newly due orders reads every ended published event's `transfer` orders without a row; it is small for years at launch volumes and has a partial index on the orders side (`orders_transfer_paid_idx`).
- Whether Stripe accepts `transfer_group` together with `source_transaction` on `transfers.create`, and copies a Checkout Session's `payment_intent_data.metadata` onto the charge, is per Stripe's documentation and hasn't been run against Stripe from this repo: try it in test mode first (rollout step 3).

## Refund policy

Each event has a refund policy (`lib/refund-policy.ts`, migration `20261109000100_event_refund_policy.sql`): "No refunds for change of mind" (`no_change_of_mind`, the default, which every earlier event has and which matches `/refunds`) or refunds up to N days before the event (`days_before`, N from 1 to 30; `events.refund_days`, check constraints `events_refund_policy_check` and `events_refund_days_check`). Buyers are told a `days_before` policy against the event's start (`refundTermsLine`): "Refunds available until Sat 21 Nov, 7:00 pm (7 days before the event)." until the deadline (the start minus N × 24 hours, shown in the event's zone), then "The refund window for this event has closed. No refunds for change of mind." Buyers see it, with the standing Australian Consumer Law line (`REFUND_ACL_STATEMENT`), on the event page (`PublicEvent`), the payment page (`OrderPaymentSummary`) and the ticket page (`CustomerOrder`, paid and listed only); the ticket email says it too, for an order that cost something, of a listed event (`ticketEmailRefundPolicy` in `lib/server/ticket-email.ts`). The organiser sets it in the event editor (`components/dashboard/RefundPolicyField.tsx`). It applies to Sheltüh-ticketed events; for an external event the ticketing site's terms apply, so the UI doesn't show it.

Organisers set it while the event is a draft or rejected; once it's submitted only an admin can change it. Buyers keep what they bought under: a change that makes the policy less generous for an event with paid orders, or pending ones that can still be paid (`private.event_has_payable_orders`: a card order whose Checkout Session is recorded, or a guest's free order waiting on its emailed link; a card order still being set up, or kept after Stripe didn't answer, has no session and doesn't count, so one unanswered Stripe call can't block an edit for the 2 days until the purge fails it) (`private.refund_policy_tightens`: `days_before` → `no_change_of_mind`, or more days' notice; mirrored by `tightensRefundPolicy`, and a test checks they agree) is refused with 409 `code: "refund_policy_tightened"`, for an admin's edit of any event and for an organiser's edit of an unpublished draft that has orders. The check runs under the event row lock, and every order insert, and recording a card order's session (`finish_checkout_attempt`), share-locks that row, so no order becomes payable in between. Loosening is always allowed. Admin changes are logged in the `edited` entry (`changes.refundPolicy`, `changes.refundDays`). Refunds themselves stay manual (see "Refunds made in Stripe"); nothing enforces the deadline automatically.

## Before you go

Short rows the organiser writes for the people going to their event (owner
request, Nov 2026; the owner's "Editorial minimal" reference): a label and a
value each, "Entry": "7:30 pm – 10:30 pm", "Age": "18+ · Photo ID required",
"Extras": "Free earplugs at the bar". The event page shows them as the
reference draws them (`components/events/BeforeYouGo.tsx`): "The essentials."
before Location, then a `<dl>` of ruled rows, "01 / ENTRY" (the number
decorative, the label uppercased by CSS in the small-text orange,
`--signal-text`) beside its right-aligned value. The editor
(`components/dashboard/editor/BeforeYouGoFields.tsx`) starts with three empty
rows (Entry, Access, Extras as placeholders), adds up to 5 and checks the rows as
typed on save, each input showing its own error. They're also for the ticket email, the
reminder, the free-ticket confirmation, the event-changed email and the
buyer's ticket page, whose displays come separately. Migration
`20261204000000_event_before_you_go.sql`; rules in `lib/before-you-go.ts`
(client-safe: the limits, `BEFORE_YOU_GO_SUGGESTED_LABELS` (Entry, Access,
Extras), `normaliseBeforeYouGo`, and `validateBeforeYouGo`, which returns
each row's errors at its index for the editor), parsed by `parseBeforeYouGo`
in `lib/server/event-input.ts`.

- **Shape.** `beforeYouGo` is an array of up to 5 `{ label: string; value:
  string }`, or absent. The API takes it on the organiser's `POST /events` and
  `PATCH /events/{id}` and on the admin's create and edit: absent keeps the
  stored rows on an edit (none on a create), so a client that predates the
  field never clears them; null, `[]`, or rows that are all blank clear them
  (stored as SQL null, never an empty array).
- **Cleaning and checks, per label and value.** NFC; every whitespace run
  (line breaks and tabs too) collapsed to one space; trimmed. Then a label is
  1 to 20 and a value 1 to 80 characters (code points after NFC, as the
  database's `char_length` counts them: NFC can lengthen text), one line, with
  no control, invisible or text-direction characters (checked on the raw
  text, before cleaning and the blank check, so a part made only of them is
  refused, not dropped: `\p{Cf}` and every other
  Default_Ignorable_Code_Point, the Hangul fillers and variation selectors
  included, and U+2800 BRAILLE PATTERN BLANK; the zero-width joiners, VS16
  right after an emoji and emoji flag tags are allowed), no ill-formed text
  (a lone surrogate, which raw JSON can carry: "Row 1's value can't contain
  incomplete characters. Type it again."), no stacked marks, and no web or email addresses
  (`lib/contact-detail.ts`, which folds fullwidth forms and other full stops
  and undoes "[.]", " dot ", "hxxp://"-style disguises before looking). The
  label is stored as typed (the display uppercases it). Rows with both parts
  blank are dropped; a row with only one is refused. 400
  `fieldErrors.beforeYouGo` with the first problem, naming the row by its
  place in the list sent ("Row 2 needs a label and a value.", "Row 1's value
  can't include links or web addresses.", "Keep it to 5 rows or fewer.").
  Anything HTML-like is stored as typed: it's plain text, and every display
  escapes it. `events_before_you_go_check` holds the shape and limits
  whatever is sent.
- **Review.** Nothing new: an organiser edits only a draft or rejected
  event, so the rows go through the same publish or review as the
  description; an admin's edit of a published event is logged in its
  `edited` entry (`changes.beforeYouGo`, the old and new arrays) like the
  other fields.
- **Read.** On `EventRecord` (the organiser's and admins' records, the review
  queue included), on `PublicEvent` (public like the description, so only
  ever for a published event), and on `CustomerOrder` (the ticket page and
  wallet passes' lookup) only for a paid order of a published event, like the
  date and venue. Absent everywhere when there are none. The ticket email, the
  reminder and the free-ticket confirmation get them on the `EventRecord` they
  are built from (`findEventById`, `EVENT_SELECT`). No organiser-private
  data travels with them.

## Ticket note and last entry

Two optional event fields for the people going (owner request, Dec 2026;
migration `20261208000000_ticket_note_last_entry.sql`).

- **The line on the ticket** (`ticketNote`; the editor's "Line on the
  ticket", in step 2 for Sheltüh-ticketed events): one short line on every
  ticket, under the event's name ("Be here. Be now. Phones stay in the
  pouch."). Rules in `lib/ticket-note.ts` (client-safe:
  `TICKET_NOTE_MAX_LENGTH` 60, `cleanTicketNote`, `normaliseTicketNote`,
  `validateTicketNote`), built on `checkShortText` in `lib/before-you-go.ts`,
  the same per-text check as a "Before you go" value: NFC, whitespace runs
  collapsed, trimmed, then 1 to 60 code points, one line, no control,
  invisible or text-direction characters, no ill-formed text, no stacked
  marks, no web or email addresses. Parsed by `parseTicketNote`
  (`lib/server/event-input.ts`): absent keeps the stored line on an edit
  (none on a create); null or blank text clears it; anything else that
  fails is 400 `fieldErrors.ticketNote`. `events_ticket_note_check`
  (`private.before_you_go_text_ok(ticket_note, 60)`) holds the same whatever
  is sent; tightening that function now governs both columns.
- **Last entry** (`lastEntry` in, `lastEntryAt` out; `lib/last-entry.ts`):
  the latest time people can arrive. The API takes a local `{date, time}`
  read in the event's zone exactly like `start` and `end`
  (`requireLocalDateTime`: a time the zone skips is a 400), and requires it
  at or after the start and before the end (400 `fieldErrors.lastEntry`,
  "Last entry must be between the start and the end."; checked only once the
  start and end are valid). Stored as an instant (`events.last_entry_at`,
  `events_last_entry_check`). The editor asks only for a clock time:
  `lastEntryDate` / `lastEntryInput` put it on the first day that time comes
  round at or after the start (the next day for "1 am" after an 8 pm
  start), and `lastEntryLocalProblem` checks the range on wall-clock times.
  Absent keeps the stored value on an edit, unless the edit's new start and
  end no longer hold it: then the database clears it (in
  `edit_event_draft` and `admin_edit_event`, under the event's row lock)
  rather than refusing the edit with the check's 500. null clears it.
- **Review.** Nothing new: an organiser edits only a draft or rejected
  event; an admin's edit compares and logs both (`changes.ticketNote`,
  `changes.lastEntryAt`, old and new, in its `edited` entry; a last entry
  cleared by moved times is logged too), and an edit that sends the stored
  values is `unchanged`.
- **Read.** Both on `EventRecord` (the organiser's and admins' records, the
  review queue included). `lastEntryAt` on `PublicEvent` too (public like
  the start and end). `ticketNote` never on `PublicEvent`
  (`toPublicEvent` is an allowlist): only ticket holders see it, on
  `CustomerOrder` (`ticketNote`, `eventLastEntryAt`), `TicketOffer` and
  `ReceivedTicket` (both through `eventShape` in
  `lib/server/handlers/ticket-transfers.ts`), each only for a paid order (a
  valid received ticket) of a published event, like the date and venue.
  Absent everywhere when there is none. The ticket email shows both on
  each poster ticket (Dec 2026, Figma "Ticket email v3"; listed events
  only), and so does the recipient's ticket email after a transfer; the
  offer email's locked ticket leaves the ticket note out (it's for
  holders). The reminder and the wallet passes don't show them (owner
  decision).

## Age restriction and sections

Two optional event fields for the event page (owner request, Dec 2026;
migration `20261219000100_event_age_sections.sql`).

- **Age restriction** (`ageRestriction`; `lib/age-restriction.ts`,
  client-safe and shared with the app): `all_ages`, `15_plus`, `16_plus` or
  `18_plus`, or none (absent; null clears it on an edit, absent keeps it).
  Anything else is 400 `fieldErrors.ageRestriction`
  (`parseAgeRestriction`). Stored as `events.age_restriction`
  (`events_age_restriction_check`). The page shows its label ("All ages",
  "15+", "16+", "18+": `lib/live/adapt.ts` puts it in
  `SheltuhEvent.ageRestriction`, which `ageTagLabel` reads). **Loosen
  only**: once the event has orders that are paid or can still be paid
  (`private.event_has_payable_orders`, the refund policy's rule), an edit
  may only relax it (`private.age_restriction_rank`: none and all ages 0,
  then the minimum age; `ageRestrictionTightens` is the same rule):
  `edit_event_draft` and `admin_edit_event` return
  `age_restriction_tightened` before writing anything, the API's 409 `code:
  "age_restriction_tightened"` with `fieldErrors.ageRestriction`.
- **Sections** (`sections`; `lib/event-sections.ts`, client-safe and shared
  with the app; `parseEventSections`): an ordered list of at most six, at
  most one `links` (1 to 5 `{label (1-40), url}`), one `lineup` (1 to 30
  `{name (1-60), detail? (1-60)}`), one `playlist` (`{url}` on Spotify,
  Apple Music, SoundCloud or YouTube, linked out to, never embedded) and
  three `custom` (`{title (1-40), body (1-2000)}`). Short texts follow
  `checkShortText` (one line, no control, invisible or text-direction
  characters, no web or email addresses); a body follows `checkLongText`
  (the same per line, paragraphs kept: at most one empty line in a row; web
  addresses allowed, like the description; no email addresses). Every URL
  passes `checkExternalTicketUrl` (https, public DNS host, no credentials,
  port or shortener) and is stored in the parser's form; on a
  Sheltüh-ticketed event a link to a ticketing site
  (`ticketProviderName`) is refused, so buyers aren't sent elsewhere to buy.
  Blank rows are dropped, a row half filled is refused, and a section left
  empty is removed. Field errors are under `sections` (the list) or the
  part's path (`sections[0].items[1].url`). `events_sections_check`
  (`private.event_sections_ok`, with `event_section_ok`,
  `event_section_body_ok` and `event_playlist_url_ok`) holds the shape,
  counts, lengths and URL rules whatever is written; the ticketing-site,
  email and web-address rules are the API's. Known limit: sections saved on
  an external event keep their ticketing-site links if an admin later
  switches it to Sheltüh ticketing without resending them.
- **Read.** `ageRestriction` on `EventRecord` and `PublicEvent` (feed
  included). `sections` only on single-event reads (`EVENT_ONE_SELECT`:
  the organiser's and admins' reads by id and the create and edit
  responses; `ADMIN_EVENT_SELECT`; `EVENT_DETAIL_SELECT`, the public event
  page), never in the feed or the organiser's list (up to about 10 KB an
  event). Public like the description.
- **Review.** As every other field: an organiser edits only a draft or a
  rejected event (live edits: see "Live edits"); an admin's edit logs
  `changes.ageRestriction` and `changes.sections` (old and new).

## Live edits

An approved organiser changes some details of their own published event
while it's on sale, saved at once with no re-review (owner decision, 19 Dec
2026): `PATCH /api/events/{id}/live` (`lib/server/handlers/live-edit.ts`,
`updateLiveEvent`; client `updateLiveEvent` in `lib/api/events.ts`, body
`LiveEventUpdateInput`; `private.organiser_edit_live_event`,
`20261219000300_event_live_edit.sql`).

- **What can change.** `description`, `category`, `beforeYouGo`,
  `ticketNote`, `ageRestriction` and `sections`, each optional (absent:
  kept; null clears the optional ones), checked exactly as the editor's save
  (`parseLiveEventEdit`, sections against the event's own ticketing). Never:
  dates, venue and location, ticket types and prices (beyond the existing
  release and lock routes), the seat map, ticketing mode and link, the
  refund policy, fee policy, title or photo. Any other field in the body is a
  400 naming it (`LIVE_EDIT_LOCKED`), and the database function raises on
  any other key, so nothing else can be written through it.
- **When.** The organiser is approved and owns it (403 / 404), its events
  aren't under review (`event_review_required`), and the event is
  published, not ended, and its latest approved / rejected / unpublished
  log entry is `approved` (the gate `publish_event` uses): 409 `code`
  `event_not_published` (a draft or rejected one is edited in the editor),
  `event_ended` or `review_required`, nothing written.
- **Concurrency.** `expectedUpdatedAt` is required (the
  `EventRecord.updatedAt` read). The function share-locks the organiser,
  then locks the event (for no key update), as `publish_event`, and
  compares `updated_at` to the millisecond: of two edits of one version only
  the first is saved; the second is 409 `code: "event_changed"`
  (`fieldErrors.expectedUpdatedAt`, the editor's conflict message), as is
  any edit after another write to the event (an admin's edit, a Who's Going
  change: `PUT …/whos-going` returns the new `updatedAt`). Note the
  editor's draft save uses `event_edit_conflict` for the same situation.
- **Age.** Only relaxed (or kept) while `event_has_payable_orders`: 409
  `age_restriction_tightened` (`fieldErrors.ageRestriction`), as the
  draft and admin edits.
- **Limits.** 60 edits an hour per account and 30 a day per event
  (`take_rate_limit` / `take_event_rate_limit` bucket `live_event_edits`,
  taken last, so refusals and no-ops use none): 429 `rate_limited` or
  `event_rate_limited` with `Retry-After`.
- **Log.** One `edited` entry by the organiser's own account with each
  changed field's old and new values (`changes`, as an admin's edit), except
  that a value whose JSON text is over 1024 bytes is logged as
  `{omitted: true, bytes, sha256}` (`private.live_edit_log_value`,
  `20261219000400_live_edit_log_digest.sql`; `LoggedValueDigest`,
  `isLoggedValueDigest` in `lib/api/types.ts`): a long description or
  sections, up to 30 times a day, would otherwise grow the log by megabytes,
  and the event holds the newest value anyway. Whether anything changed is
  judged on the whole values. An admin's edit still logs whole values. An
  edit that changes nothing is a 200 with nothing written. The status
  doesn't change, so no follower, waitlist or review email.
- **Checking after the fact.** `GET /admin/events?status=published&edited=1`
  ("Recently edited", `AdminEventRecord.organiserEditedAt`): published
  events whose organiser changed them in the last 14 days (live edits and
  Who's Going changes: `edited` entries by the owner's account), newest
  first, ended ones included unless `upcoming=1`; the event's log says what
  changed. Served by `event_moderation_log_edited_idx`.

## Support Sheltüh

An optional amount a buyer adds to a paid checkout, which goes entirely to
Sheltüh, the platform (`lib/support.ts`, migration
`20261110000100_order_support.sql`). It's never called a donation: Sheltüh
is a partnership, not a charity, and nothing says or implies it's tax
deductible. It isn't a fee: `lib/fees.ts` doesn't know about it, and no
booking fee is charged on it.

- **Paused by default** (owner decision, 27 Oct 2026). `isSupportSheltuhEnabled()`
  in `lib/support.ts` is true only when `NEXT_PUBLIC_SUPPORT_SHELTUH` is
  exactly `1` (unset: off). The same helper drives the checkout UI (no
  choice shown) and the API: while off, any `supportCents` other than
  omitted, null or 0 is **400** `fieldErrors.supportCents` ("Support
  Sheltüh isn't available right now", `SUPPORT_PAUSED`), checked before its
  other rules, with nothing written (no order, attempt or Stripe call).
  Next.js inlines `NEXT_PUBLIC_` variables at build time, in the server's
  bundle too, so turning it on or off takes a new deployment. Orders that
  already carry support are fulfilled, shown and refunded as below.
- **Input.** `POST /api/events/{eventId}/checkout` (general admission and
  seated) takes an optional `supportCents` (when it's on): omitted, null or 0 is none;
  otherwise a whole number of cents from A$1 to A$500
  (`SUPPORT_MIN_CENTS`, `SUPPORT_MAX_CENTS`), else **400**
  `fieldErrors.supportCents`. Only an order with a paid ticket may carry it
  (a free order never goes through Stripe): **400**
  `fieldErrors.supportCents` for a wholly free one. The UI's one-tap amounts
  (A$2, A$5, A$10, `SUPPORT_PRESETS_CENTS`) and Other are a client matter:
  nothing is pre-selected. No other money field from the client is read.
- **Idempotency.** The amount is part of the attempt's fingerprint (only
  when above 0, so a basket without it hashes as before): the same key and
  amount replays (200), another amount is **422** `idempotency_key_reused`
  ("Checkout idempotency").
- **Storage.** `orders.support_cents`, written with the pending order in the
  same statement (general admission: the API's insert; seated:
  `private.hold_seats`), before Stripe is called. `total_cents` includes it
  (what the buyer pays); `subtotal_cents`, `buyer_fee_cents` and
  `application_fee_cents` (the booking fee) never do. Database checks:
  0 to 50000, only with a paid ticket, and in the total.
- **Stripe.** The session is built from the stored order only
  (`lib/server/checkout-attempts.ts`): one more line after the tickets and
  their booking fees, "Support Sheltüh", `unit_amount` the amount, quantity
  1; and `application_fee_amount` = booking fee + support, so Sheltüh keeps
  all of it and the organiser's transfer (total − application fee) is
  exactly what it is without support. An order without support gets the
  very same parameters as before, and a retry for the same order the same
  ones.
- **Example.** Two A$30 buyer-pays tickets (booking fee A$2.30 each) and
  A$5 support: subtotal A$60, buyer fee A$4.60, support A$5, total A$69.60;
  application fee A$4.60 + A$5 = A$9.60; the organiser's transfer A$60,
  the same as without support (A$64.60 − A$4.60). Stripe's processing fee
  comes out of the platform's share, as ever.
- **Buyers see it** as its own line: `OrderPaymentSummary.supportCents` (the
  payment page) and `CustomerOrder.supportCents` (the ticket page), each
  only when above 0, with `totalCents` including it; and in the ticket
  email's order summary (HTML and text), above the total, which says
  "incl. booking fees and Support Sheltüh".
- **The checkout UI** (`components/checkout/SupportSheltuh.tsx`, state and
  the Other amount's parsing in `lib/support-choice.ts`): right above
  Checkout in the ticket selector and the seat page (in its phone sheet),
  only while the order has a paid ticket (the choice is dropped when the
  last one goes) and never in an organiser's seat-map preview. A native
  radio group drawn as chips, nothing pre-selected; tapping the chosen chip
  again, Space on it, or Remove clears it. Other takes A$1 to A$500 in whole
  cents, with its error by the field (an invalid amount stops Checkout).
  The legend says "(optional)", and who gets it ("It goes to Sheltüh, not
  the event organiser.") is said with the blurb, before the chips; only
  Remove is under them. Other's hint and error share one slot two lines
  tall (whichever shows is the field's description), so the error that
  appears when the field is left, which pressing Checkout does, moves
  nothing below it: Checkout stays under the press. Below A$1: "The
  smallest amount is A$1."; above A$500: "The most you can add is A$500.".
  Other chosen but left empty is none: Checkout clears it (nothing shown as
  chosen) and sends nothing. Adding an amount is announced with "Choose it
  again or press Remove to take it off." The chips go to one column in a
  narrow container (below 10rem, e.g. large text on a phone) and their
  labels wrap rather than overflow. The amount is its own summary line and
  in the total; the API's 400 `fieldErrors.supportCents` is shown by the
  chips. The payment page shows the line outside the phone fold ("Show n
  tickets"), and the ticket page shows it with a thank-you.
- **Refund terms.** Wherever the buyer sees the event's refund policy on an
  order with support (the payment page, the ticket page, the ticket email
  in HTML and text), one more sentence follows it: "Support Sheltüh is
  refunded only if your whole order is refunded." (`SUPPORT_REFUND_NOTE`).
- **Organisers' figures in Sheltüh exclude it.** Analytics gross, fees and
  net, and tracking links' gross, use `total_cents − support_cents`
  ("Organiser analytics"); per-ticket figures come from the line items,
  which never include it. Their transfer and payouts don't include it
  either.
- **Known limit: the organiser's Stripe dashboard.** With destination
  charges, support travels in `application_fee_amount`, so an organiser's
  Stripe Express dashboard may show it inside the charge's "fee" (the
  platform's application fee is shown as one amount). Sheltüh's own pages
  never show it to them, but Stripe's can. Orders paid by separate charge and
  transfer ("Delayed payouts") don't have this: the organiser receives a
  transfer of their own amount only, and the support never leaves the
  platform. Destination orders (every order made before that is switched on)
  keep the limit.
- **Refunds.** See "Refunds made in Stripe": a full refund returns it; a
  refund of everything but the support voids the tickets and keeps it
  (`20261110000200_support_ticket_refund.sql`); other partial refunds stay
  manual (the runbook in `docs/supabase-setup.md`,
  "Refunding a paid order", has the dashboard recipes). Payment exceptions
  and their ops alerts carry the order's `supportCents`.

## Checkout idempotency

Payment audit item 4 (`supabase/migrations/20261109000400_checkout_attempts.sql`,
`lib/server/checkout-attempts.ts`, `lib/api/checkout-attempt.ts`). Before it,
every paid checkout request made a new pending order and a new Stripe Checkout
Session, so a double click or a retry after a lost response made two of each
(and, seated, a second hold attempt).

- **The key.** Every checkout request may send an `Idempotency-Key` header: a
  random (version 4) UUID the client keeps for one attempt at one basket
  (lowercased; anything else, the nil UUID or another version or variant
  included, is a 400 `invalid_idempotency_key`). It's **optional for now** (owner
  decision D8): without it, the server makes one up, so the request behaves
  exactly as before (a new order every time). Our own client always sends
  one. Free checkouts honour it too ("Free orders" below). Plan for the
  next release: require it on paid checkouts (a 400 without it) once the
  current client has been live long enough that no cached old page still
  posts without it.
- **The attempt** (`private.checkout_attempts`, one row per key; the key is
  unique on its own, so a key reused for another event is caught). Its
  fingerprint is a SHA-256 of the event, kind, the canonical basket (ticket
  type ids and quantities, map version and seat ids, sorted), the
  normalised buyer email (trimmed, lowercased), the tracking code and, only
  when there is one, the Support Sheltüh amount (so a basket without it
  hashes as it always did, and a replay with another amount is a 422).
  Prices aren't in it: they come from the database, and a replay returns
  the order as it was made.
- **Answers for a key already used:**
  - the same basket while its session is open (order pending, session and
    any hold unexpired): **200** with the same `{url, orderId}` (`url` is
    our payment page, `/checkout/pay?order=…`, which reads the embedded
    session's client secret itself; seated also `holdExpiresAt`),
    `Idempotent-Replayed: true`, `private, no-store`;
  - still being made by another request (a live lease): **409**
    `checkout_in_progress`, `Retry-After` and `retryAfterSeconds` (2);
  - a different basket, buyer, tracking code, promo code or event: **422**
    `idempotency_key_reused`;
  - its checkout ended (the order was cancelled, Back from the payment page,
    or failed, or the session or hold expired): **409** `checkout_expired`,
    "start a new checkout" (the client then uses a new key);
  - its order is paid, or was paid and then refunded or is being refunded:
    **409** `checkout_completed`, worded for what happened (only a `paid`
    order says "check your email for your tickets"; `oversold_refund_required`
    says it's being refunded in full, `refunded` that it was, with no
    tickets);
  - the key belongs to another client: **409** `checkout_other_client`
    (below), with no URL or order id;
  - its last try failed: tried again (below).
  The first look is a plain read, before the request's own checks, so a
  replay isn't refused for seats its own order holds or tickets sold since.
  A seated request refused for taken seats looks again, so a double click
  racing its twin gets the twin's answer rather than "taken".
  `begin_checkout_attempt` then decides again under the row lock.
- **Bound to the requester.** The attempt stores the requester's client key
  (the same keyed IP hash as the per-client limits). A request with the
  same key from a different client key gets 409 `checkout_other_client`
  ("started from another connection; start a new checkout"): it can't read
  the order id (the confirmation page's credential) or the payment page's
  URL, retry the attempt or take over its lease, and the attempt is
  unchanged.
  A key leaked from one buyer's page is therefore useless elsewhere. A
  buyer whose address changes mid-attempt (wifi to mobile) gets the 409,
  and the client starts a new attempt. With no usable IP header (never on
  Vercel) or no `STRIPE_WEBHOOK_SECRET`, the client key is null and null
  matches only null: the binding then fails open for those requests (they
  can replay each other's attempts, as before this change), logged as for
  the limits.
- **Concurrency.** Two requests with one new key both insert; the second's
  `on conflict` waits for the first to commit and then sees its live lease
  (409). The lease is 90 seconds, above the route's `maxDuration` (60), so
  it only lapses once its request is gone; a later request then takes over.
  Lock order: the attempt row, the limit counters, then (releasing an old
  order) the seat lock and the order. Nothing that holds a seat lock or an
  order row goes on to lock an attempt. Finishing locks the attempt, then
  the order.
- **Stripe.** `checkout.sessions.create` gets `idempotencyKey:
  checkout-session-<orderId>`, a 15-second timeout and one network retry.
  The session is the embedded one described in "Payment flow" (`ui_mode`
  `embedded_page`, `return_url`, Adaptive Pricing off, nothing saved),
  built from the order as stored (lines, fee, email, title; seated: the
  seats), with `expires_at` fixed by the order: its creation + 33 minutes
  (general admission, `GA_CHECKOUT_SESSION_MINUTES`) or + 31 (seated), so a
  call repeated for the same order sends the same parameters. (The
  checkout's own pay deadline, 15 minutes, comes first: "Checkout pay
  deadline". An attempt replays only until then; after it, the same key is
  409 `checkout_expired`.) Failures:
  - **No answer** (connection error or timeout, Stripe's 429, or a 409
    because the same key is still running there): the outcome is unknown;
    the attempt is marked failed: **503** `payment_provider_unavailable`.
    General admission keeps the order and its ticket holds: a retry with the
    same key reuses it and repeats the call with the same Stripe key, so if
    the first call did make a session, Stripe returns that one. A seated
    order is released at once, seats freed: the client never got its id, so
    nothing else could release its holds before they lapse (20 minutes); a
    retry with the same key holds the seats again under a new order. (If
    Stripe did make a session for the released order, nobody is shown it,
    and a payment for a failed order is refunded in full.) Reuse needs the
    order still pending, with no session recorded, and younger than 2
    minutes (general admission: its `expires_at`, creation + 33, then still
    reaches Stripe over 30 minutes ahead even through the retry's own
    worst-case call of about 33 seconds; 2 minutes covers the first
    request's 503 and the client's retry, keeps most of the 15-minute pay
    window, and bounds reusing an old price snapshot) or 15
    seconds (seated, which only keeps an order when the request that made
    it died: Stripe refuses an `expires_at` less than 30 minutes ahead,
    it's fixed at creation + 31, and a retry starting within 15 seconds
    reaches Stripe in time even through its own call's 15-second timeout
    and one network retry; 15 seconds was chosen over 32-minute sessions,
    which once changed the timings buyers were told). Otherwise the old
    order is released (seats freed) and a new one made, with a new Stripe
    key.
  - **Anything else** (an API error, which Stripe replays for the same key,
    or an invalid request), or a session without a client secret: the order
    is released (failed, seats freed), **500**; a retry with the same key
    makes a new order.
  A session Stripe made for an order we then released is an orphan whose
  client secret nobody gets (the payment page reads only the session
  recorded on a pending order); it expires on its own (33 minutes, seated
  31). A duplicate session isn't a duplicate charge in itself: a buyer pays
  only in the form our payment page mounts for the order's recorded
  session, and a payment for a failed order is refunded automatically
  ("Payment flow" step 3).
- **Limits** (owner decision D7), general admission paid checkouts only:
  the per-minute limit from the embedded checkout (10 a minute per client,
  `CHECKOUT_RATE_LIMITS.paidCheckout`, bucket `paid_checkouts`; "Payment
  flow", **429** "…in the last minute") and the per-10-minute ones, all
  taken by `begin_checkout_attempt` only when a new order is about to be
  made (never for replays,
  in-progress answers, reused orders or refusals decided earlier: sold out,
  bad input, payouts not set up), in the same subtransaction as a new
  attempt's row, so a refusal writes nothing: per client (its keyed IP hash,
  as for seat holds, `lib/server/client-key.ts`; an IPv6 address by its
  /56) 20 per event and 60 across events, each per 10 minutes: **429**
  `client_rate_limited` ("You've started a lot of checkouts…"). Per event,
  across clients, 600 per 10 minutes (`CHECKOUT_LIMITS.perEventAlert`) is an
  **alert-only circuit breaker** (a manager decision after the security
  review: as a refusal, about 30 addresses could use it up and lock real
  buyers out of an on-sale). Crossing it refuses nobody; it queues an
  `ops_alert` about the event (title and id only), at most one per event per
  window and 10 a day platform-wide, emailed to `OPS_ALERT_EMAIL` straight
  after the response, and logs a warning with the event id. Per client
  fails open, with a log line and no request detail, when there's no IP
  header or `STRIPE_WEBHOOK_SECRET` isn't set; the circuit breaker still
  counts.
  Seated checkouts keep their own limits (`SEAT_HOLD_LIMITS`: per client in
  `begin_checkout_attempt`, per event in `hold_seats`): nothing is counted
  twice.
- **Client** (`lib/checkout-attempt-runner.ts`, shared with the native app;
  the web's set is `lib/api/checkout-attempt.ts`, used by `createCheckoutSession`
  and `createSeatedCheckout`, with `crypto.randomUUID()`; the app's is
  `mobile/src/api/checkout.ts`, with expo-crypto's): one key per event and
  basket, at most 15 minutes old (the pay window); a request in
  flight is shared, so a double click sends one request; a network failure
  or 503 is retried once, and an in-progress 409 after its Retry-After (each
  wait at most 5 seconds) up to 20 times and 35 seconds of waiting in all,
  which covers the server's worst case for the first request (a 15-second
  Stripe call and its one network retry), all with the same key. The key is dropped
  after a success and after any other 4xx; a 5xx or network failure keeps
  it, so the next press resumes the same attempt. `checkoutErrorCode(err)`
  reads the code (`CheckoutErrorCode`, `lib/api/types.ts`).
- **Retention** (D11): attempts are deleted 2 days after creation
  (`purge_operational_data`); first, an order a failed attempt kept pending
  with no session recorded is marked failed.
- **Tests**: `tests/server/checkout-attempts.test.ts` (replay, double click,
  mismatch, another client, in progress, expired, completed and its
  wording, Stripe failures and retries with the Stripe key checked and
  Stripe's messages kept out of the logs, limits and the surge alert, no
  key, seated double click and
  retries, purge; its concurrency cases need `TEST_DATABASE_URL`), and
  `tests/api-orders.test.ts` (the client's key lifecycle).

### Free orders

`supabase/migrations/20261225000000_free_order_keys.sql`,
`lib/server/handlers/free-orders.ts`. Free checkouts used to ignore the key,
so the client's automatic resend after a lost answer booked twice (or was
refused for the tickets or seats its own first try had taken).

- **One transaction, no lease.** A free order needs nothing outside the
  database, so its attempt is written with the order
  (`place_free_order_once`, `request_free_order_once`) and is never seen
  half-made. Two requests at once queue on an advisory lock on the key; the
  second gets the first's answer. A request refused (409) because its own
  twin just took the last tickets or seats gets the twin's answer too.
- **The same key and basket** (the fingerprint above): the first answer
  again, the same status (201 or 202) and body, `Idempotent-Replayed: true`.
  No second order, email or use of any allowance. Another basket, buyer or
  event is a 422 `idempotency_key_reused`, and paid and free share the keys.
  If a ticket's price changed between two tries, the key still answers for
  the order it made.
- **Who gets it.** A member's order goes only to the account that placed it
  (`member_id`), from any connection: its URL holds the order id. Any other
  account, or a request without a valid token, gets 409
  `checkout_other_client` and nothing about the order. A token that couldn't
  be checked, because Supabase Auth is failing, is a 503 `auth_unavailable`
  instead (`Deps.checkAccessToken`, free checkouts only: everywhere else such
  a request still counts as signed out), so the client keeps its key and can
  try again. A guest's 202 names no order, so it isn't bound to a connection
  (and none is recorded). It is recorded and repeated the same way when the
  address had used up its hourly links, so the header doesn't tell the two
  apart. Those rows are
  bounded by a limit per visitor and address ("Free tickets", per visitor).
- **A guest's link is sent once.** The booking is recorded before its email
  goes out, so a request can keep the booking and never send the link (it
  lost the database's answer, or stopped). A repeat then puts a new token on
  the order and sends that (`renew_free_order_link`). Every sender first
  claims the link with its token (`claim_free_order_link`): only the order's
  current token can, and a claimed link is never renewed, so there is never a
  second email. A claim that errors is tried again, a few times over about
  four seconds, since the guest already has their "check your email".
- **Refusals record nothing** (sold out, a limit, the 503 caps): the same key
  can be tried again. If the confirmation email can't be sent, the order and
  its attempt go together, so the same key books again.
- **Later**: an order since refunded is `checkout_completed`; one that's gone,
  or a guest's link past its 24 hours, `checkout_expired`.
- **Without a key** nothing changes: every request books, and no attempt is
  recorded.
- **Deploy order**: either way round. Without the migration the key is
  ignored, as before, with one warning in the log.
- **Not covered**: a member whose session lapses between the two tries gets
  the 409, and booking again then goes the guest way (they already have the
  tickets by email). If the server dies between claiming a guest's link and
  handing it to the mail server, a repeat of that key says "sent" although
  nothing was: the price of never sending two. The client drops the key on
  that answer, so booking again sends one.
- **Tests**: `tests/server/free-order-idempotency.test.ts`,
  `tests/server/auth-token-check.test.ts`.

### Accepted limits (checkout idempotency)

- **The header is optional.** Until it's required, a client that sends no
  key (an old cached page, a script) still makes a new order per request;
  the per-client limits bound it.
- **An unpaid checkout holds its general admission tickets, and a limited
  promo code's use,** for as long as it's open ("General admission holds";
  "Promo codes", accepted limits: buyers can still book at full price).
  Checkouts are closed at their 15-minute pay deadline (the sweeper, every 2
  minutes: "Checkout pay deadline"; Stripe's `checkout.session.expired` at
  33 minutes is the backstop). The event-wide limit on new checkouts only
  alerts. Shared addresses share the per-client 20 (as for seat holds), and
  an IPv6 /56 shared by a few customers of one ISP counts as one client.
- **No IP header, no binding.** Off Vercel (or with
  `STRIPE_WEBHOOK_SECRET` unset), requests have no client key: the
  per-client limits are skipped and attempts aren't bound to a requester
  (null matches null), each logged. On Vercel the header is always set.
- **A kept order can sit pending.** After a 503, if the buyer never retries,
  a general admission order stays `pending` until the sweeper fails it at its
  pay deadline (or the payment page does, if it's read). It has no session,
  so it doesn't block a refund-policy edit ("Refund policy"), and its
  tickets are held only for the short first hold ("General admission
  holds"). A seated one is released at once.
- **A reload loses the key.** Keys live in page memory, so a reload starts a
  new attempt; a seated buyer may then see their own earlier hold as
  "taken" until it's released (Back from the payment page) or lapses.

## Checkout pay deadline

Owner request ("Checkout screen needs to timeout"), 15 minutes, for general
admission and seated card checkouts alike
(`supabase/migrations/20261123000000_checkout_pay_deadline.sql`,
`lib/server/handlers/checkout-expiry.ts`, `getOrderPayment` and
`closePendingCheckout` in `lib/server/handlers/orders.ts`,
`CHECKOUT_PAY_MINUTES` in `lib/checkout-window.ts`, re-exported with
`SEAT_HOLD` by `lib/api/types.ts`). The native app's checkouts keep the
same deadline: their payment intent is cancelled where a session is
expired (see "App checkout").

- **The deadline** is the order's `created_at` plus `CHECKOUT_PAY_MINUTES`
  (15), judged by the database's clock. No column: it's derived. The order
  is made when the buyer presses Checkout, so the 15 minutes include
  loading the payment page. A same-key retry that reuses a kept general
  admission order (at most 2 minutes old) keeps its deadline.
- **Stripe's session is an outer bound.** Stripe refuses an `expires_at`
  less than 30 minutes ahead, so sessions keep 33 minutes (general
  admission, `GA_CHECKOUT_SESSION_MINUTES`, which leaves room for a
  same-key retry's call) and 31 (seated). The deadline is enforced by
  expiring the session ourselves.
- **The client contract** (`OrderPaymentLookup`, `lib/api/types.ts`):
  `open` carries `expiresAt`, the deadline (or Stripe's expiry if that were
  ever sooner; the same instant on every read of one order), and
  `serverTime`, the database's clock when it answered, so a countdown can
  allow for a client clock that's off. The payment page shows a countdown
  to that deadline (docs/design/checkout-pay.md §5.2), replaces Stripe's
  form with "Time's up" at zero, and re-reads 1 second after the deadline
  (at least 5 seconds after the last read). `closed` carries `reason`: `time_up` (the
  window is over: closed for good, nothing charged, seats released),
  `unavailable` (the event can't be booked right now), `ended` (cancelled
  or failed before the window was over) or `unconfirmed` (the window is
  over but Stripe couldn't be asked whether the buyer paid at the last
  moment: the pages say "We couldn't confirm your payment. Check your email
  for tickets before trying again.", never "you haven't been charged"; the
  payment page asks again every 10 seconds, 3 times, and the return page
  keeps polling the order, so a payment Stripe took still shows). A failed order read after its
  window says `time_up` whatever ended it. `SEAT_HOLD.stripeMinutes` (what
  the seat page tells buyers: "holds your seats for 15 minutes") is the
  same 15, and `SEAT_HOLD.holdMinutes` is 20. The client's checkout key
  (`lib/api/checkout-attempt.ts`) is dropped after 15 minutes, and the
  server's attempt replays only until the deadline (`finish_checkout_attempt`
  records it as the attempt's `session_expires_at`), so a press after it is
  a new checkout, never the closed one.
- **Closing on read.** `GET …/payment` past the deadline, for a pending
  order: one hit on the order's allowance (Stripe is asked), then
  `closePendingCheckout`, the path Back from the payment page uses
  (`cancelPendingOrder`): Stripe's session expired first (a refusal is read
  back: already `expired` is fine, `complete` means Stripe has the payment:
  `processing`, nothing released), then `private.release_seat_holds` (the
  order `failed`, a seated order's holds cleared; nothing changes unless
  it's still pending). Answer `closed`, `time_up`. If Stripe can't be asked
  (unreachable, the session still open with a payment under way, or not
  found), the answer is `closed`, `unconfirmed`: nothing is released, a
  warning is logged without the order or session, and the sweeper tries
  again. Every Stripe call of the buyer's requests (this route and the
  cancel route, deadline or not) is bounded: 10 seconds and one network
  retry (`BUYER_STRIPE_REQUEST`), inside the routes' 60-second
  `maxDuration`. A kept order with no session past its deadline is
  released without asking Stripe (it used to be a 409 until the 2-day purge).
- **The sweeper**, `GET /api/cron/checkout-expiry` (bearer `CRON_SECRET`,
  `lib/server/cron-auth.ts`; Vercel Cron every 2 minutes, `vercel.json`,
  which needs Vercel Pro), for checkouts nobody reads again (a tab closed
  or left in the background). Workers (4) lease one overdue order at a
  time (`private.claim_overdue_checkouts`: pending, no guest confirmation
  token, a total above 0, created at least 15 minutes ago, oldest first;
  order rows locked `for no key update … skip locked`, a 90-second lease in
  `private.checkout_expiry_checks`), expire its Stripe session (10-second
  timeout, no automatic retry) and record the outcome
  (`private.finish_checkout_expiry`, one transaction): `expired` (now,
  already, or no session) releases the order through
  `private.release_checkout_order` and deletes the row, whoever holds the
  lease (Stripe has closed the session, so releasing is right and
  idempotent); `complete` is never looked at again (the webhook settles
  it); an error is retried after 2, 4, 8, 16, 32 minutes, then hourly, and
  nothing is released meanwhile. A session Stripe says doesn't exist (404
  `resource_missing`: say, the wrong Stripe account or mode) is never
  released for it: it's retried the same way and given up after 24 tries
  (`CHECKOUT_EXPIRY_MAX_MISSING`, about 20 hours), with a `gave_up=N`
  warning (`20261124000000_checkout_expiry_missing.sql`). Each run also
  warns `stale_complete=N` (counts only) while any session it found
  complete still has a pending order an hour after the checkout started: a
  webhook may have been lost (such orders are settled from half an hour on:
  "Payment checks and alerts"). At most 50 orders per run and none started
  after 25 seconds, so a sweep ends within 45 (the route's `maxDuration` is
  120, for those payment checks). Two runs at once never take the same order. A claim that
  picked an order another claim leased and committed after the claim's
  snapshot (READ COMMITTED: the order no longer locked, the other's lease
  not yet visible) claims nothing for it at the insert's `on conflict`; it
  then picks again in a fresh statement, up to 5 times, so an empty claim
  means nothing is claimable right now (or, after 5 lost races in a row,
  that others hold what it tried) and a worker can stop the run on it; the
  next run takes whatever is left
  (`20261202000000_checkout_expiry_claim_retry.sql`). It logs counts
  only, and answers its counts (`claimed`, `released`, `complete`,
  `settled`, `failed`, `leaseLost`), `private, no-store`, plus `gaveUp` and `staleComplete`. The claim also
  deletes up to 100 bookkeeping rows whose order has left `pending`.
  Indexed: `orders_pending_card_created_idx` (`created_at` where pending and
  no confirmation token), a small partial index the claim walks from the
  oldest overdue order.
- **Never touched:** paid, refunded or being-refunded orders (only `pending`
  is claimed or released), a session Stripe reports complete (`processing`,
  including a delayed payment method that hasn't cleared), and guests' free
  bookings (no payment page; the free-order confirm flow is unchanged and
  out of scope). Free orders made at once (a member's own verified email)
  are never pending.
- **A payment that completes anyway.** A form mid-payment as the session is
  expired, or a payment Stripe takes for any order we've failed, reaches
  the webhook's existing "paid for an order that already failed" path
  ("Payment flow" step 3): refunded in full (`failed-order-refund-<order>`,
  `reverse_transfer`, `refund_application_fee`), no tickets, no inventory,
  no seat (the released seats may already be someone else's). Stripe
  answering a payment for a seated order as complete after its deadline but
  before it was closed is fulfilled as usual (its seats are still held, or
  free, or it's the oversold refund).
- **Lock order:** the claim locks order rows (never waiting for one) before
  bookkeeping rows; the finish takes `release_checkout_order`'s locks (the
  seat lock and the order, or the order) before its bookkeeping row. No cycle
  with `fulfil_order`, `release_seat_holds` or the checkout attempts.
- **Tests:** `tests/server/checkout-expiry.test.ts` (the timings, the
  deadline in the payment state and at its boundary, closing on read for
  general admission and seats, Stripe complete, delayed, unreachable or
  already expired, the kept order with no session, the per-order limit,
  same-key replay ending at the deadline, Back still releasing; the
  sweeper's auth, what it picks and leaves alone, idempotency, back-off,
  leases, its bound and its logs; a late `checkout.session.completed`
  refunded with no tickets or double-sold seat; and, with
  `TEST_DATABASE_URL`, three sweeps at once, sweeps racing the payment
  page and paying webhooks, and a claim racing another claim's commit).

### Accepted limits (checkout pay deadline)

- **The last seconds.** A buyer who submits payment just as the deadline
  passes may have it refused by Stripe (the session expired) or, if the
  payment was already under way, taken and then refunded automatically.
  The countdown (frontend) is what makes this rare. What Stripe does when a
  session with a 3DS challenge open is expired is unverified: the
  test-mode check in `docs/DEPLOYMENT.md` covers it before go-live.
- **The countdown's own "Time's up".** At zero the payment page says the
  buyer wasn't charged before the server has answered (it asks again 1
  second later and changes to the order, or to "couldn't confirm", on that
  answer). If that re-read itself fails (the buyer's connection), the panel
  stays as it is.
- **Up to about 2 minutes late.** Without a read of the payment page, an
  overdue checkout's seats are released by the next sweep (every 2
  minutes, 50 orders a run); a backlog beyond that waits for later runs,
  and the holds lapse at 20 minutes regardless.
- **Needs Vercel Pro and `CRON_SECRET`.** Hobby refuses a deploy with a
  2-minute cron. Without `CRON_SECRET` the sweeper refuses every call; then
  only the payment page's reads, Stripe's own expiry (31/33 minutes) and the
  hold's 20 minutes close abandoned checkouts.

## General admission holds

`supabase/migrations/20261230000000_ga_ticket_holds.sql`. A paid checkout
holds its general admission tickets from the moment its order is made, as
seats are held, so in a sell-out rush late payers are refused before they
pay instead of being charged and refunded.

- **Holding.** `create_ga_order` makes the pending order and its holds in
  one transaction (`hold_order_tickets`); a seated order's general admission
  lines are held by `hold_seats` with its seats. Each hold is a row in
  `private.ticket_holds` (order, ticket type, people, `expires_at`). The
  window is the seats' (`SEAT_HOLD.holdMinutes`, 20: the 15-minute pay
  deadline plus time for a last-moment payment to be confirmed;
  `GA_HOLD_LIMITS` in `lib/server/handlers/orders.ts`). The ticket type row
  is locked (`for no key update`, id order, after the event's share lock and
  any seat lock), then: fewer unsold than asked is `sold_out`; enough unsold
  but not beside other orders' live holds is `held_by_others`. Either rolls
  the order back. The API answers 409 with the early check's wording, the
  second with `code: "tickets_held"` ("in other people's baskets ... try
  again in a few minutes"), and gives back what the refused try took from
  the client's checkout limits.
- **Held or unheld.** An order can also be made `unheld`: kept with no hold
  row (all or nothing). The API carries on as for a held one, and it goes to
  whoever pays first, as every order did before holds: fulfilled if the
  tickets are there, otherwise refunded in full. That's an order past its
  client's limits, one made while the event's holds are stopped, or any while
  `TICKET_HOLDS_OFF=1` (every event; "Limits"). A seated order's seats are
  held either way.
- **Short first, then full.** A general admission order's hold lasts
  `GA_HOLD_LIMITS.firstHold` (3 minutes) until the order's Stripe session or
  payment intent is recorded; the `orders_extend_ticket_holds` trigger then
  gives it the full window in the same transaction. So a checkout Stripe
  never answered, which nobody can pay for, doesn't keep tickets. The first
  length covers the slowest checkout that can still succeed (a retry within
  `CHECKOUT_ATTEMPT.gaReuseWithin`, then Stripe's timeouts): change them
  together. If a hold did lapse first, it's made again when the tickets are
  still free, and otherwise the answer doesn't say `ticketsHeld`.
- **Paid, webhook late.** When the sweeper learns that Stripe already has an
  order's payment, it keeps the order's tickets and seats until the order
  settles, at most `PAID_HOLD_FOR` (2 hours) from when it was made
  (`extend_order_hold`), and the order stops counting towards its client's
  limits. The app's card payment still `processing` is kept as long, but
  goes on counting until it's paid, as it can still fail. A Checkout Session
  that's complete but unpaid (a delayed payment method, which
  `docs/supabase-setup.md` keeps off) isn't held longer than any other: once
  it clears it's fulfilled if its tickets are still there, refunded if not.
- **Releasing.** A trigger on `orders` deletes the holds when an order
  leaves `pending` for any reason: paid (the hold becomes the sale), Back
  (the cancel route), the pay deadline (the payment page's read, the
  sweeper), Stripe's `checkout.session.expired` / failure and
  `payment_intent.canceled`, a money mismatch, the oversold path, and the
  purge of abandoned attempts. A hold also lapses at `expires_at` without
  anything running (every reader checks `expires_at > now()`); the next
  hold on the tier deletes lapsed rows under its lock. A checkout kept for a
  same-key retry after Stripe didn't answer keeps its first hold, and the
  early check excludes the request's own order.
- **Selling.** `fulfil_order` locks the tier, then takes a line the order
  holds (live) if it's unsold, as ever: nobody else can take held tickets.
  Any other line has to fit beside other orders' live holds:
  `quantity_sold + people + held by others <= quantity_available`.
  A payment that arrives after its own hold lapsed is still fulfilled if the
  tickets are there, otherwise it takes the oversold path and is refunded
  in full (the backstop, unchanged). Free bookings take their tickets the
  same way (all go through `fulfil_order`), so none can take held tickets,
  whether it races the hold or comes later. A member's is refused (409,
  usually `tickets_held` from the early check). A guest's link answers 409
  `tickets_held` ("in other people's baskets right now") and stays good for
  its 24 hours: `confirm_free_order` leaves the booking as it was, as when a
  promo code has no use left, and fails it as `sold_out` only when the
  tickets really are sold. The API's early check is only the first,
  friendlier refusal (`tests/server/ga-ticket-holds.test.ts`, with
  real-Postgres races).
- **Promo codes** ("Promo codes"). A code's use is its pending order, and
  the discounted price is on the order's lines, so a hold and a use start
  and end together: a checkout refused for its tickets undoes the order and
  keeps no use, and one that runs out of time or is left gives back both. A
  hold that lapses first (an order still pending past its deadline) changes
  neither the price nor the count.
- **Duplicates.** A request that finds its own twin (the same
  Idempotency-Key, a double click) holding the last tickets is answered as
  its twin was, not told they're in someone else's basket.
- **Back on the web.** The checkout's answer (a same-key replay's and a
  retry's too) says `ticketsHeld: true` when its tickets are held. The ticket selector then stores the pending order in
  `sessionStorage` before going to the payment page
  (`lib/seating/pending-checkout.ts`), and releases it through the cancel
  route when the buyer comes back: the payment page's Back link (which also
  stores it, for a payment page opened on its own), the browser's Back
  (`pageshow`), a reload, or the next Checkout, which tries first if an
  earlier try failed. A failed release never stops the new checkout; if that
  one is then refused for want of tickets, it says the buyer's own last
  checkout is still holding them. After a release the event is read again
  past the shared cache (`GET /events/{slug}?fresh=<uuid>`), so the tickets
  can be picked at once, before the page says they were released.
- **Refused for what's on sale.** After a `tickets_held` or `ticket_locked`
  409, the ticket selector and the seat page (its general admission tickets)
  read the event again the same way and keep the message on screen, so the
  page shows what can be booked now. A ticket type that isn't on sale any
  more leaves the order, which its row could no longer take out
  (`stillBookable`, `lib/ticket-limits.ts`).
  The app's checkout shows the server's words with "Change tickets", and
  Pay stays for another try. For a minute after a refusal, or after a
  checkout that made an order closes (once its cancel has answered), the
  event page and the seat picker read the event with `?fresh=`
  (`mobile/src/fan/sale-changed.ts`); a choice that no longer fits is
  lowered, and said.
- **What buyers see.** Public `remaining` subtracts live holds, but is an
  exact number only when the UNSOLD stock is at most the usual threshold
  (`REMAINING_SHOWN_AT_MOST`, 10; a group ticket's `MAX_PEOPLE_PER_TYPE`
  people), as before holds; above it, `remaining` is sent only as 0, when
  every unsold ticket (or all but less than one group) is held, and
  otherwise not at all, so the page doesn't show how large a stock is by
  what's free beside the holds. The `tickets_held` 409 says "Only N ... left
  right now" on the same rule, otherwise "There aren't that many ... left
  right now". These are what's shown, not a secret: whether an order of a
  given size goes through always says something about what's left. `soldOut`,
  `sold_out_at`, `ticketsSold` and the waitlist stay sold-based (a tier whose
  rest are all held isn't sold out: they may come back). The one thing holds
  do decide is whether the next tier opens ("Sequential ticket releases").
  The ticket selector says "The rest are in other
  people's baskets" for such a tier (`lib/ticket-limits.ts`). The payment
  page's `sold_out` counts other orders' holds, not the order's own. It says
  "Going back releases your tickets." (the countdown has the time) when
  `ticketsHeld` is true, and "These tickets aren't held for you: they go to
  whoever pays first" when it's false: an order with a general admission line
  and no live hold for it (made unheld, an admin's release, a lapsed hold, or
  made before holds). A seated one says so of its other tickets.
  Absent (seats only, or no holds on this database yet): nothing is said.
- **Limits.** What one client (its keyed IP hash) can hold at once and over
  time is limited, per ticket type and per event (`GA_HOLD_LIMITS.client`,
  passed to the database as `p_limits`; its lock is per (event, client)).
  Of a group ticket, one whole order (`MAX_PEOPLE_PER_TYPE` people) can always
  be held, so an order for several groups isn't left to race for the last
  places. The allowance over time shrinks with what's left, so the last tickets
  keep coming back on sale whatever one client does.
  Past a limit an order is made unheld, never refused, so a buyer on a
  shared connection can always buy what's unsold. What's been paid for stops
  counting. Without a client IP only the order itself is measured, as the
  other per-client limits fail open. Each unheld order logs one info line
  (the event id and a count).
- **When much of an event is held.** The pay deadline's sweeper
  (`GET /api/cron/checkout-expiry`) reads the holds on each run
  (`private.watch_ticket_holds`; `TICKET_HOLDS_WATCH` in
  `lib/server/handlers/checkout-expiry.ts`) and sends an ops notice
  ("Payment checks and alerts", `raiseOpsNotice`) with the event, the ticket
  type and counts, and a link to the event in Admin. It's sent when much of a
  ticket type is held for a while; if one connection holds it, or it's all of
  the last few, only for longer than one checkout can hold them. A busy
  on-sale looks the same for a while, so look before acting. In Admin,
  the published event's Details, "Ticket holds…"
  (`components/admin/ReleaseTicketHolds.tsx`) shows what's held
  (`GET /api/admin/events/{id}/release-holds`) and changes it (`POST`, body
  `{reason?, release, stopMinutes}`; admin only: 401, 403, 404; bad or
  missing fields 400, so an empty request changes nothing):
  - `release: true` releases every hold of the event, and `stopMinutes` stops
    new ones for that long (up to a day; the page offers an hour first);
  - `release: false` only stops new ones, sparing the buyers paying now;
  - `stopMinutes: 0` lets new checkouts hold again (with `release: false`,
    nothing else changes).

  It answers `{orders, people, stoppedUntil}`. Nothing is cancelled, failed
  or refunded: the orders stay pending, go to whoever pays first, and their
  payment page stops saying they're held. Logged in `event_moderation_log`
  as `holds_released` (the admin, the reason, the counts), kept out of the
  event's `moderationLog` (as `curated` is). Seats aren't affected. The
  server-only env var `TICKET_HOLDS_OFF=1` stops new holds on every event.
- **Per-buyer caps** (free tickets per order and per person) are unchanged
  and checked before the hold.
- **Deploying: either order.** On a database without the migration
  (`lib/server/ticket-holds.ts`) everything answers as it did before holds:
  orders are inserted by the app and hold nothing, whoever pays first gets
  the tickets, the public counts show what's unsold, and the page says
  nothing about holds. Each server remembers that the migration is missing
  for 30 seconds, so holds start within half a minute of its being applied.
  The other way round, the previous app inserts its orders itself and calls
  the 20-argument `hold_seats`, so nothing is held and nothing changes.
  While both versions run, a payment for an unheld order can't take tickets
  a new checkout holds: it's refunded if there's no room beside them. A
  guest's free booking confirmed by the previous app while its tickets are
  held shows "Something went wrong" with "Try again"; the booking isn't
  changed, and trying again works once they're free.

### Accepted risks (general admission holds)

- **Capacity lowered below what's held.** An admin edit that sets
  `quantity_available` below sold plus held is saved, and gives what's left
  to the held checkouts that pay first; the others are refunded at payment.
  The answer says so (`belowHeld`: the ticket types this edit cut, with sold
  and held) and the editor shows it. (An organiser's own release of tickets
  only ever adds.)
- **Shared addresses.** Buyers behind one NAT (a venue's or a campus's wifi),
  or customers of one ISP sharing an IPv6 /56, are one client: past its limits
  their orders are unheld. The limits are smallest when few tickets are left,
  so that's when it's likeliest: such a buyer can still check out, but if
  someone else gets the tickets while they pay, they're refunded in full. The
  payment page says beforehand that the tickets aren't held.
- **Unheld orders can be refunded.** One is fulfilled only if its tickets
  are still there when it pays; otherwise it's refunded in full, as before
  holds.
- **A hold released early.** An admin's release also ends the hold of an
  order whose payment is on its way: it's fulfilled if the tickets are still
  there, refunded otherwise.
- **Leaving without Back.** A buyer who closes the tab, or opens the event
  in another tab, leaves the hold until the pay deadline's sweep (at most
  about 17 minutes): the stored order is this tab's only.

## App checkout

The native app (`mobile/`) sells paid tickets in its own checkout screen
(App v8 E4, `mobile/src/fan/checkout/`) instead of the web's embedded form.
It is the same paid checkout, with a payment intent in place of the
Checkout Session, and no migration. The app pays the order's payment
intent with Stripe's React Native SDK (`@stripe/stripe-react-native`):

- **Card:** Stripe's `CardField`, one native field for the number, expiry
  and CVC (no postcode; the card number never reaches the app's
  JavaScript), confirmed with `confirmPayment` and the buyer's name and
  email as billing details. A bank's check (3-D Secure) runs in Stripe's
  own view while the app shows "Check with your bank" (E4-C3).
- **Wallets:** `PlatformPay`: Apple Pay or Google Pay through Stripe's own
  `PlatformPayButton` (never a custom button), confirmed with
  `confirmPlatformPayPayment` for the server's total. Offered, and chosen
  first, only when `isPlatformPaySupported` says the phone can pay with it;
  Apple Pay also needs `EXPO_PUBLIC_APPLE_PAY_MERCHANT_ID`. A refusal is
  E4-AP3 ("Apple Pay didn't go through"), with Try again and Pay by card.
- **The publishable key.** `GET …/payment`'s `paymentSheet.publishableKey`
  (below) is always the one Stripe is confirmed with. The app may also be
  built with the optional `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` (the same
  key as the web's `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`; `pk_live_…` in a
  production build): with it, Stripe is set up as the checkout opens, so
  the card field and the wallet button are there before the first Pay;
  without it, they appear once the first Pay has made the order (the
  order's key wins when the two differ). `mobile/README.md` has the build
  values.

The server names (`APP_PAYMENT_SHEET`, `paymentUi: "payment_sheet"`,
`paymentSheet`, `OrderPaymentSheet`) date from a first design around
Stripe's PaymentSheet and are kept for compatibility: the app sends
`paymentUi: "payment_sheet"` for its card field and wallets alike.

- **Off by default (dark launch).** `APP_PAYMENT_SHEET=1` (server-only,
  never `NEXT_PUBLIC_`; `paymentSheetEnabled`,
  `lib/server/payment-sheet-flag.ts`, read on each request) lets a
  checkout ask for `paymentUi: "payment_sheet"`. Unset or anything else:
  such a checkout (general admission or seated, paid or free) is a 503
  `PAYMENT_SHEET_OFF`, "Paying in the app isn't available yet."
  (`fieldErrors.paymentUi` too), thrown by `parsePaymentUi` after its 400
  for an invalid value and before anything is written or Stripe is called:
  no order, hold, checkout attempt, rate-limit hit or Stripe object. A
  checkout without `paymentUi` (the web's) is unaffected.
  The app therefore sends `paymentUi` only with something to pay: a free
  basket goes without it, so free tickets are booked in the app whatever
  the switch says. For a paid one the app says it can't take the payment
  yet and offers the website as a button; it never opens it by itself.
  A 503, like member photo uploads (a feature that exists but is switched
  off), not ticket sending's 404. New checkouts only: an order already
  paying by payment intent (which can exist only if the switch was on when
  it was made) keeps `GET …/payment` (its client secret), Back, the
  sweeper and the webhook, so switching it off never strands a buyer
  part way through 3D Secure or a retried card; the payment intent is
  cancelled at the order's pay deadline as ever, so the exposure after
  switching it off ends within `CHECKOUT_PAY_MINUTES`. **Keep it off
  until** the webhook endpoints (test and live) subscribe to
  `payment_intent.succeeded`, `payment_intent.canceled` and
  `payment_intent.payment_failed` (below): without the first two app
  payments are never fulfilled, and the third drives the decline limits
  (card-testing protection, below). Whoever holds the order id gets a raw
  client secret and the publishable key and can confirm the payment intent
  again and again until the pay deadline, which could be used to test
  stolen cards: hence a verified member's own checkout and the decline
  limits.

- **The request.** `POST /api/events/[eventId]/checkout` takes an optional
  `paymentUi: "payment_sheet"` (`CheckoutPaymentUi`, `lib/api/types.ts`;
  `parsePaymentUi`, `lib/server/order-input.ts`), general admission and
  seated alike. Any other value is a 400 `fieldErrors.paymentUi` on any
  checkout; a free order ignores a valid one. With it, `buyerEmail` and
  `buyerName` are required (400 `fieldErrors.buyerEmail` / `buyerName`,
  `requirePaymentSheetDetails`): the app has no Stripe form to collect an
  email in. It's appended (tagged) to the attempt's fingerprint, only when
  set, so a web basket hashes as before and the same `Idempotency-Key`
  sent in the other mode is a 422 `idempotency_key_reused`: one attempt's
  Stripe object is only ever of one kind. Everything else is unchanged:
  the limits, the 503 without a matching publishable key, holds, the
  response (`{url, orderId, orderAccess?, holdExpiresAt?}`; the app uses
  `orderId`).
- **Card-testing protection: a verified member's own checkout**
  (`requireAppBuyer`, `lib/server/handlers/orders.ts`). A paid checkout
  with `paymentUi` needs the caller's bearer token (401 "Sign in
  required." without a valid one), an email Supabase Auth has confirmed
  (403 "Verify your email address first.", `requireVerifiedCaller`), and
  `buyerEmail` equal to that email, trimmed and compared
  case-insensitively (400 `fieldErrors.buyerEmail`, "Use the email address
  you're signed in with."). Order: the 400 for an invalid `paymentUi` and
  the switch-off 503 first (`parsePaymentUi`), then the 400s of
  `requirePaymentSheetDetails`, then this, all before anything is written
  or Stripe is called (no order, hold, attempt, rate-limit hit, DNS lookup
  or Stripe object). General admission checks it before the attempt is
  even looked up; seated, before any answer about an existing attempt
  (only paid checkouts make one) and before a new order's checks, so a
  replay with the same `Idempotency-Key` needs the token too. A free
  order ignores `paymentUi` and keeps its own rule (tickets at once for a
  member's own verified email, an emailed link otherwise); the web's
  checkout (no `paymentUi`) stays a guest checkout. So every new app
  order's buyer is a verified account (the app always sends its token and
  the account's email: `mobile/src/api/checkout.ts`), which the decline
  limits count on.
- **Card-testing protection: one open checkout, and few new ones, per
  account.** Without these, a tester could open many app checkouts before
  any decline landed, read each one's client secret from the
  unauthenticated `GET …/payment`, and try cards on all of them at once.
  - **At most one open app checkout per account**
    (`closeOtherAppCheckouts`). Once a new app checkout is open (its
    payment intent recorded: `runPaidCheckout`'s `afterOpen`, never for a
    replay or a refusal), every other pending order with the same
    `lower(buyer_email)` that records a payment intent (`pi_…`) is closed
    as Back closes one (`closePendingCheckout`: the payment intent
    cancelled first, then the order failed and any seats released; one
    Stripe already has a payment for is left to the webhook). Web
    checkouts (`cs_…`) and other accounts' are never touched. Of several
    made at the same moment, each closes every other one recorded before
    its own look, so at most one is left open (two can close each other;
    the buyer starts again). The read uses
    `orders_pending_card_created_idx` (pending card orders by
    `created_at`, a small set: the sweeper closes each at its pay
    deadline), a day back. A close Stripe can't be asked about is logged
    (a count and the new order's short reference) and left to the pay
    deadline; the new checkout is made all the same.
  - **5 new app checkouts an hour per account**
    (`APP_CHECKOUT_LIMITS.perAccount`, bucket `app_checkouts:account`,
    keyed `accountKey`; `countAppCheckout`), taken in the attempt's
    `createOrder`, so only when a new order is about to be made (never for
    a replay or a reused order), and given back when the order is refused
    (sold out, seats taken, the event closed), so only orders that were
    made count. Over it: 429 `code:
    "account_rate_limited"`, `Retry-After` 3600, before the order is
    written.
  - **No new app checkout while the account is over its decline limit.**
    `refuseLimitedAppBuyer` reads (`keyedLimitOver`, a primary-key read of
    `private.client_rate_limits`, no hit) the account's
    `app_payment_declines:account` counter: once its 10th decline in the
    day has landed, a new app checkout is a 429 `code:
    "account_declines_limited"` ("Too many card payments have been
    declined on your account. Try again later.", `Retry-After` the rest of
    the window), before anything is written. The web's checkout (a guest
    checkout on Stripe's own form) is unaffected.
  - **A platform-wide breaker** (`APP_DECLINE_LIMITS.platform`, bucket
    `app_payment_declines:platform` on the fixed `PLATFORM_KEY`, which
    needs no secret). Every counted decline, all accounts together, hits
    it; the 50th within 10 minutes of the window's first trips it. Until
    the window ends, every new app checkout gets the 503 `PAYMENT_SHEET_OFF`
    (as with `APP_PAYMENT_SHEET` unset, so the app falls back to the web
    checkout; checked in `refuseLimitedAppBuyer`, once the buyer is known
    and any replay answered), and the logs get one warning per window starting `OPS: app
    payment breaker tripped` (bucket `app_payment_breaker_log`). Checkouts
    already open keep their own limits. It bounds an attack spread over
    many verified accounts, each within its own limits.
  Order in a paid app checkout: the 400 / switch-off 503 of
  `parsePaymentUi`, `requirePaymentSheetDetails`'s 400s, the 401 / 403 /
  400 of the verified buyer, the answer again for a repeat of an answered
  request (whatever the limits say by then: its checkout is already open,
  under its own limits), the breaker's 503, the account's decline 429,
  then (new orders only) the per-client limits in the attempt, the
  account's checkout 429, the order, Stripe, and closing the account's
  other app checkouts. All the counters are fixed windows on
  `private.take_client_rate_limit` (no migration); without
  `STRIPE_WEBHOOK_SECRET` the per-account ones fail open, logged.
- **Card-testing protection: decline limits** (`APP_DECLINE_LIMITS`,
  `limitAppDeclines`). Each `payment_intent.payment_failed` for the payment
  intent recorded on a **pending** order (as for the other events: only
  when it's the one its `metadata.orderId` names) takes one hit on the
  order's counter (`app_payment_declines:order`, keyed `orderKey`) and one
  on its buyer's (`app_payment_declines:account`, keyed `accountKey`: a
  keyed HMAC of the lower-cased `buyer_email`, never the email itself), on
  `private.take_client_rate_limit` (no migration: new bucket names in
  `private.client_rate_limits`, salted from `STRIPE_WEBHOOK_SECRET`, purged
  a day after their window starts), and one on the platform's breaker
  (above). Each Stripe event counts once, however often it's delivered
  (`countDeclineOnce`: its id, hashed, claimed for a day in bucket
  `app_payment_decline_events`; given back if counting fails). The 5th decline within an hour of the order's first, or the
  10th within a day of the account's first (across its orders; from then
  until the day's window ends the account can't start an app checkout at
  all, above, and any still open closes on its next decline), closes the
  checkout with
  `closePendingCheckout`, as Back does: the payment intent is cancelled
  first, so it can't be confirmed again, then the order fails and any seats
  are released; `GET …/payment` then answers `closed` (`ended`) and the app
  starts again. When Stripe refuses the cancel because it has the payment
  (`processing` or `succeeded`), nothing is released and the webhook
  settles it; when Stripe can't be asked, or refuses with a payment under
  way, it's logged and left to the pay deadline. Declines below the limits
  change nothing (the buyer tries again on the same screen). A decline on an
  order that isn't pending, an order recording a web Checkout Session
  (`cs_…`), an unknown order or a payment intent that isn't the order's is
  ignored and counts for nothing. The webhook answers 200 either way; logs
  name the order by short reference only (never its id, the payment intent
  or the email).
- **The payment intent** (`paymentIntentParams`,
  `lib/server/checkout-attempts.ts`), made after the order, from the stored
  order, so a retry for the same order sends the same parameters:
  `amount` = the order's `total_cents` (support included), `currency:
  "aud"`, `payment_method_types: ["card"]` (`APP_INTENT_PAYMENT_METHODS`:
  cards, which Apple Pay and Google Pay are to Stripe; never the
  Dashboard's automatic methods, which would admit delayed methods that
  need no redirect, such as BECS Direct Debit or PayTo, once switched on
  there: a payment `processing` for days, then failing, would outlive the
  pay deadline), `metadata: {orderId, eventId}`; a destination
  order gets `application_fee_amount` (booking fee + support) and
  `transfer_data.destination`, a `transfer` order (`DELAYED_PAYOUTS`)
  `transfer_group: orderId` instead, as for a session. No `customer`,
  ephemeral key, `setup_future_usage` or `receipt_email`: anyone holding
  the order id can pay it, so no saved card is ever offered, and
  the ticket email is ours. Stripe idempotency key
  `payment-intent-<orderId>`, `STRIPE_SESSION_REQUEST`. The fee change
  guard is kept: before Stripe is called, the order's lines are priced by
  `lib/fees.ts` as a session's would be, and a kept order whose stored
  total no longer matches is ended (409 `checkout_expired`). Stripe errors
  are handled as for a session (503 and the order kept, or released for
  seats; 500 and released; 500 and released without a client secret).
  A payment intent that was made but never handed out, with its id known
  (Stripe gave no client secret, or `finish_checkout_attempt` found the
  order closed meanwhile: 409 `checkout_expired`), is cancelled, best
  effort (`cancelUnusedPaymentIntent`, `UNUSED_INTENT_CANCEL_REQUEST`: 10
  seconds, no retry; a failure is logged by type, code and short
  reference, never thrown). Not on `lost` (another request holds the
  attempt and gets the same payment intent back).
  Tests: `expectIntentPaymentOptions` (`tests/server/helpers/api.ts`).
- **One column.** The payment intent's id is recorded where a session's is,
  `orders.stripe_checkout_session_id`, by `finish_checkout_attempt`. So the
  refund policy lock (`event_has_payable_orders`), same-key reuse and
  replay, the purge and the sweeper's claim cover it with no SQL change.
  Code tells the two apart by prefix (`isPaymentIntentId`: `pi_` against
  `cs_`) only where Stripe is called. The attempt replays until the pay
  deadline (a payment intent has no expiry of its own). Anything reading
  that column as "a Checkout Session id" (a runbook, a support query) must
  allow for `pi_` ids.
- **`GET …/payment`** for a `pi_` order, after the same rate limits and
  deadline handling: the payment intent is retrieved
  (`BUYER_STRIPE_REQUEST`). `requires_payment_method`,
  `requires_confirmation`, `requires_action` → `open` (or `unavailable` /
  `sold_out` as for a session), with the payment intent's `clientSecret`,
  `expiresAt` = the pay deadline, and `paymentSheet: {publishableKey}`
  (`OrderPaymentSheet`), the server's own key (`Deps.stripePublishableKey`,
  matched to the secret key's mode by `checkPublishableKey`), so the app
  never builds one in and test and live can't be mixed; a 503 when the
  server has no matching key. `succeeded` → `processing`; `processing` →
  `processing`, `delayed: true`; `canceled` → `closed` (`ended`). The web
  payment page (`components/checkout/CheckoutPayment.tsx`) shows "This
  checkout was started in the Sheltüh app" for an answer with
  `paymentSheet` and never mounts Stripe's form for it.
- **Closing** (`closeStripeSession`, `lib/server/handlers/orders.ts`, now
  for either kind): a payment intent is cancelled
  (`cancellation_reason: "abandoned"`); when Stripe refuses, it's read
  back: `canceled` counts as expired (released), `succeeded` as complete
  and paid (left to the webhook), `processing` as complete and not yet
  paid (nothing released); anything else (a payment under way, 3D Secure
  open) or no answer throws, so nothing is released. The cancel route
  (Back), the deadline read (`unconfirmed` on a throw) and the sweeper
  (`lib/server/handlers/checkout-expiry.ts`) all use it. The sweeper's
  outcomes and back-off are as for sessions (a missing payment intent
  counts as `missing`), except that a payment intent still `processing` is
  recorded as an `error` (counted `failed`), not `complete`: it's looked at
  again with the same back-off (2 minutes, doubling to an hour) until it
  succeeds (then `complete`, left to the webhook) or fails, when Stripe
  makes it payable again (`requires_payment_method`) and the next run
  cancels it and releases the order. The deadline read and Back ask again
  on their next call too. Cards rarely sit in `processing` at all; this
  covers the few that do.
- **The webhook.** `payment_intent.succeeded` and
  `payment_intent.canceled` (`handlePaymentIntentEvent`) are acted on only
  when the payment intent is the one recorded on the order its
  `metadata.orderId` names; everything else is acknowledged and ignored,
  above all each web Checkout Session's own payment intent (a `transfer`
  order's carries the same metadata), which its `checkout.session.*`
  events settle. `succeeded` takes the session's paths: an
  `oversold_refund_required` order retries its refund; a `failed` order
  (cancelled, closed at its deadline, or a money mismatch) is refunded in
  full (`refundPaymentForFailedOrder`); a pending one is fulfilled only
  when `amount_received` and `currency` are its stored total in AUD
  (`moneyMismatch`, which now takes amounts so both kinds share it), else
  `fail_mismatched_order` and a full refund. The order's own email is
  used (the app always sends one). `canceled` fails a pending order and
  releases a seated order's holds (`failPendingOrder`, shared with
  `checkout.session.expired`). `payment_intent.payment_failed` counts
  towards the decline limits (above) and otherwise changes nothing: the
  buyer can try again on the same screen, and a payment intent that is
  still payable at the pay deadline is cancelled by the deadline read, Back
  or the sweeper (which rechecks one it found `processing`, above).
  `charge.refunded` and the
  refund events need nothing new: fulfilment records the payment intent on
  the order as for a session.
  - **An outer bound.** A payment intent has no expiry of its own, so a
    pending order whose payment succeeded later than a web Checkout
    Session could have been paid (`APP_PAYMENT_LATEST_MINUTES` from the
    order's creation: `GA_CHECKOUT_SESSION_MINUTES`, 33, for general
    admission, `SEAT_HOLD_LIMITS.stripeSessionMinutes`, 31, seated) is
    failed (seats released) and refunded in full
    (`refundPaymentForFailedOrder`, reason `paid_after_order_failed`)
    instead of fulfilled: our cancel at the deadline never landed (Stripe
    unreachable, no sweeper). "When" is the Stripe event's own `created`,
    so a redelivery days later is judged by when the payment happened.
    Between the pay deadline and this bound a payment is fulfilled, as a
    session's would be.
  - **Not the order's payment intent.** One whose `metadata.orderId` names
    an order that records no Stripe object, or another payment intent, is
    logged by short reference (never its id) and, when it succeeded, a
    `manual_refund_required` payment exception is raised (one open per
    order, with the payment intent's id and `details.reason`
    `unrecorded_payment_intent`) with an ops alert; nothing is fulfilled
    or refunded automatically. An order that records a Checkout Session
    (`cs_…`) is the web's: its payment intent is ignored silently.
- **Deploy order:** the server with `APP_PAYMENT_SHEET` unset, then the
  Stripe webhook endpoint's `payment_intent.succeeded`,
  `payment_intent.canceled` and `payment_intent.payment_failed` events
  (test and live mode, `docs/supabase-setup.md` §2, `docs/DEPLOYMENT.md`;
  checked read-only by `npm run webhook-events -- --mode test|live`,
  `scripts/webhook-events.ts`), then `APP_PAYMENT_SHEET=1` (tried on a Preview deployment in test mode
  first), and only then an app build that sends `paymentUi` (with the
  account's token and email, as `mobile/src/api/checkout.ts` does). Without the events, app payments are taken but only
  settled half an hour later, with an alert ("Payment checks and alerts"):
  the payment page and the sweeper find the payment intent `succeeded` and
  leave the order pending.
- **Tests:** `tests/server/app-checkout.test.ts` (the switch off: the
  503 for general admission, seated and free with nothing written or
  asked of Stripe, the 400 kept, the web's checkout unaffected, an
  existing app order still payable; card-testing protection: the 401s,
  403 and email-mismatch 400 for general admission and seated with nothing
  written or asked of Stripe, the email in any case, a replay needing the
  token, the 503 still first, web and free checkouts unaffected, 4 declines
  changing nothing and the 5th closing the order (`…/payment` then
  `closed`; seated releasing its seats), the per-account limit across
  orders and accounts, the close refused while the payment is processing
  or succeeded, Stripe unreachable, declines ignored for web sessions,
  unknown orders, other payment intents and settled orders, the logs; the
  parameters,
  destination, transfer, support and seated orders; the 400s, the
  cross-mode 422, the 503s; Stripe errors, the kept order's retry and the
  fee guard; each payment intent status on `…/payment`; the deadline, Back
  and the sweeper; the webhook's paths, a web payment intent ignored,
  `charge.refunded`; the card-only method list; an unused payment intent
  cancelled; Stripe's `idempotency_error` for a kept order retried with
  different parameters; a `processing` payment intent rechecked by the
  sweeper until it fails (cancelled, released) or succeeds; the outer
  bound; a payment intent that isn't the order's; logs; and, with
  `TEST_DATABASE_URL`, the webhook
  racing the sweeper, the payment page and Back, a double press, two
  deliveries at once, a seated release race, and the decline limit's close
  racing `payment_intent.succeeded`, general admission and seated; one
  account's checkouts started at once leaving at most one open, and past
  its hourly limit making no more than the limit). Also: a new app
  checkout closing the account's older one (general admission and seated;
  any email case; web checkouts and other accounts untouched; one Stripe
  has a payment for left to the webhook; Stripe unreachable logged), the
  hourly limit (a replay not counted, seated too, another account
  unaffected), the account's decline 429 (a read: no hit; the window's
  end), the breaker (the 50th decline, the 503 for everyone, one warning,
  open checkouts and the web unaffected, counted without the secret), and
  the webhook's mode check, plus
  cases in
  `checkout-attempts`, `checkout-expiry`, `payment-refunds` and
  `order-transfers` (an app transfer order through the payouts job's
  charge check).

### Accepted risks (app checkout)

- **No Stripe-side expiry.** A Checkout Session expires at 31 or 33
  minutes whatever we do; a payment intent never does. Its bound is our
  own cancel: the deadline read, Back, and the sweeper every 2 minutes
  (without `CRON_SECRET` or Vercel Pro, only the first two). A payment
  taken on an order we've failed is refunded in full automatically, and so
  is one on a still-pending order past the webhook's outer bound
  (`APP_PAYMENT_LATEST_MINUTES`, above).
- **Cancelling mid-3D Secure** (a payment intent in `requires_action`
  when the deadline passes): Stripe refuses or accepts the cancel; we
  release nothing on a refusal (`unconfirmed`, retried). What Stripe does
  with a challenge still open in Stripe's view is unverified: the owner's
  sandbox run on an EAS build covers it.
- **The order id is the credential**, as on the web: whoever holds it can
  read the payment (never a saved card) and pay for the order, nothing more.
  Making an app order needs a verified account, but paying one doesn't:
  `GET …/payment` stays the order id's alone (the web's payment page and
  the app share it). The decline limits bound what that holder can do
  with it: at most 4 declines before the 5th closes the order.
- **Card testing, what's left.** One account has at most one open app
  checkout and starts at most 5 an hour, and none once it's over its
  decline limit, so one account tests at most a handful of cards an hour
  however it parallelises. What's left:
  - The decline limits act on Stripe's `payment_intent.payment_failed`,
    so after the event arrives: declines confirmed faster than webhooks
    are delivered can overshoot a limit by however many were in flight on
    the one open checkout (Stripe's own per-payment-intent attempt limits
    and Radar bound that burst).
  - Closing the account's other checkouts happens just after the new one
    is open: for that moment (a Stripe cancel call) two can be payable.
    A close Stripe can't be asked about leaves the older one open until
    its pay deadline (15 minutes, the sweeper). Both are logged.
  - A tester with many verified email addresses (one account each) gets
    each account's allowance; the platform breaker (50 declines in 10
    minutes, all accounts) bounds that in all by sending every app buyer
    to the web checkout while it's tripped. That is also its cost: a
    tester can trip it on purpose and push everyone to the web checkout
    for 10 minutes at a time (never a refusal; the web checkout is Stripe
    Checkout, with Stripe's own card-testing defences). Ops see the
    `OPS: app payment breaker tripped` warning in the logs; it isn't
    emailed.
  - The breaker counts only declines on the app's payment intents; the
    web checkout's are Stripe Checkout's to handle, as before.
  - Stripe Radar's own card-testing defences apply on top (on by default;
    any custom Radar rules are the owner's call in the Dashboard).
- **Per-account limits fail open without the secret.** Without
  `STRIPE_WEBHOOK_SECRET` (which also stops the webhook) the per-order and
  per-account counters, the hourly checkout limit and the account's
  decline 429 are skipped, logged; one open checkout per account and the
  platform breaker still apply.
- **Events of the other mode are ignored.** The webhook ignores, with a
  200 and a warning naming the event id and type, any event whose
  `livemode` isn't the mode of `STRIPE_SECRET_KEY` (`sk_live_` /
  `rk_live_`: live; `Deps.stripeKeyMode`). With a secret key whose mode
  can't be told, nothing is checked (the deploy can't call Stripe anyway).
- **A decline is counted once.** Stripe can deliver one event twice (and
  redelivers after a non-2xx): its event id, hashed, is claimed for a day
  (`countDeclineOnce`), and given back if counting it fails, so the
  redelivery after our 500 counts.
- **Orphan payment intents whose id we never learnt.** When Stripe didn't
  answer the create call (timeout, connection error, 409, rate limit), it
  may still have made the payment intent. A general admission order is
  kept and its retry gets that same payment intent back (same idempotency
  key); a seated order is released at once, and an order nobody retries is
  closed by the sweeper with nothing to cancel. Either way the payment
  intent stays in Stripe awaiting a payment method, uncancelled: we have no
  id to cancel, and repeating the create to learn it would make one where
  none exists. Nobody holds its client secret (only `GET …/payment` hands
  one out, for the payment intent recorded on a pending order), so nobody
  can pay it; were it somehow paid, the webhook raises
  `manual_refund_required` (above). Ones whose id we know are cancelled.

## Buyer email checks

A mistyped address used to mean tickets nobody could receive, and nobody but
support could fix it. Now every address a checkout takes is checked before
anything is written, the paying browser can move its order to the right
address once, and support can at any time while the order's ticket email
job still exists (support finds the order through it; sent jobs are purged
after 90 days: see "Support's change")
(`20261130000000_order_email_changes.sql`; owner decisions 1–12 and Q1–Q7).

**The checks** (`lib/server/email-domain.ts`, over `lib/email-typos.ts`,
which the checkout UI shares for its "Did you mean …?" hint). For every
checkout email, paid or free, general admission or seated, and every new
address of a change, in order:
1. the format (`isPlainEmailAddress`): 400 `fieldErrors.buyerEmail` (a
   change: `fieldErrors.email`);
2. a special-use name (`isSpecialUseDomain`: `.internal`, `.local`,
   `.localhost`, `.test`, `.invalid`, `.example`, `home.arpa`, `.onion`,
   and anything under them) can't receive email: 400 `email_no_mail`
   before any lookup (so the host's resolver is never asked about them),
   for support's change too;
3. a domain on the hand-picked typo list (`EMAIL_TYPO_DOMAINS`: gmial.com,
   gmail.con, gmail.com.au, hotmial.com, bigpond.con …) is refused, 400
   `code: "email_typo"` with `suggestion` (the address with the domain
   corrected, the part before the `@` as typed), even if the domain has a
   mail server: a typo domain's mail server isn't the buyer's. Support's
   change skips this list (they've checked the address with the buyer);
4. a known provider (`KNOWN_MAIL_DOMAINS`: Gmail, Outlook, Yahoo, iCloud,
   the Australian ISPs …) is accepted without DNS;
5. anything else is looked up (`Deps.mailDomain`, `lib/server/mail-domain.ts`,
   Node's own resolver, no dependency): MX, or with no MX an A or AAAA
   record (RFC 5321's fallback), accepts; NXDOMAIN, a null MX (RFC 7505) or
   neither record is 400 `code: "email_no_mail"` (with a `suggestion` when
   the domain is one edit from a popular provider). Each query has one try
   of 1.5 seconds and the whole lookup 2.5 seconds; a timeout or DNS error
   is accepted (fail open). Definite answers are cached in memory per server
   instance for 10 minutes (at most 1,000 domains).

A per-client allowance (`email_domain_lookups`, 30 per 10 minutes, on
`take_client_rate_limit`) bounds the lookups one client can cause, because
a refused email never reaches the checkout limits; over it the lookup is
skipped and the address accepted. It fails open without a client IP or
`STRIPE_WEBHOOK_SECRET`. A paid checkout's replay is answered before any of
this. `EMAIL_DOMAIN_CHECKS=off` (server-only) leaves the format as the only
check: the switch for a typo-list false positive or a DNS problem on the
host (and what the journey harness runs with: its buyers are
`@journey.test`). Only the domain is ever looked up; neither the address nor the domain
is logged. The 400's message never repeats the address.

**Stripe.** A paid order's address prefills Stripe's form
(`customer_email`, as before), and the webhook keeps ours over what Stripe
reports (Payment flow, step 3). Stripe's own receipt, if receipts are on,
goes to the address Stripe has and isn't updated by a change (owner
decision Q6).

**The order access token** (`lib/server/order-access.ts`). The order id
can't tell the paying browser from anyone else: the ticket email's "View
your ticket(s)" link carries it, so whoever got a mistyped email has it
too. The token is HMAC-SHA256 of the order id under its own label
(`sheltuh/order-access/v1`), salted from `STRIPE_WEBHOOK_SECRET` as the
client and order keys are: nothing is stored, and neither stored key can be
turned into it. Only a paid checkout's own answer carries it
(`CheckoutResult.orderAccess`: the 201, and a replay to the same client; a
replay from another client is a 409 with nothing). A replay to a request
with no client key (no client IP, or no `STRIPE_WEBHOOK_SECRET`) has no
token (`replayAccessSecret`): such an attempt is bound to no client, so its
replay could reach anyone else without one who has the Idempotency-Key. The
same goes for a reused order's 201 (a retry of an attempt that failed, as
after a 503): it's a replay of that attempt, so it carries the token only
for a client with a key. The browser keeps it in
localStorage, keyed by a SHA-256 of the order id (`orderAccessKey`,
`lib/order-fingerprint.ts`: the full digest, so two orders never share an
entry; never the id itself), with each save and removal reading the list
again straight before writing it (`lib/order-access.ts`, the frontend's), and sends it in the `x-order-access` header, never in a
URL. It's compared in constant time. No secret, no token (every change is
then a 404). Rotating the secret invalidates every token.

**What the confirmation page sees** (`GET /orders/by-session/{id}`,
`withOrderEmail` in `lib/server/order-email-view.ts`). With the token, for a
paid card order whose event hasn't ended: the full `email` and `emailChange`
(`{allowed: true}`, or `{allowed: false, reason}` with `order_not_paid`,
`changed_by_support`, `ticket_scanned` or `email_already_changed`, from
`private.order_email_change_block`). Once the event has ended, the token
shows what anyone sees (below), with `emailChange: {allowed: false,
reason: "event_ended"}`: the token stays in that browser's storage for up
to 180 days, on a device that may not stay the buyer's, and after the event
there's nothing left to fix. Once support has changed it (any support
entry in the log, not only the newest), the paying browser too gets neither the address nor the masked one, only
`emailChange: {allowed: false, reason: "changed_by_support"}`: its token may
be on a device the old address's holder still uses (often why support was
asked). Without the token: the masked address as before, until the email
has been changed (by anyone); after that, none (owner decision Q7), so the
old address's holder doesn't learn the new one. The browser forgets its
token (`forgetOrderAccessIfFinal`, `lib/order-access.ts`) as soon as the
server says `event_ended`, `ticket_scanned` or `changed_by_support`, in a
read or a change's 409: none of them can ever be changed from there again.
One exception (see "Ticket transfers"): the token is also the paying
browser's proof of control for sending the order's tickets, so after
`ticket_scanned` it's kept while the order still says this browser may send
a ticket (`transfers.canSend`) or cancel an offer (an offer's `canCancel`):
`neededForTickets` in the ticket page's `needsAccessForTickets`. A buyer of
four who's been scanned in can still send the other three from that phone.
`event_ended` and `changed_by_support` still end it (the server stops
honouring it for sends then anyway).
The change's own 200 is the same `CustomerOrder` as the read (`withWallet`
included), so the page keeps its wallet buttons.

**The buyer's change** (`POST /orders/by-session/{id}/email`,
`lib/server/handlers/order-email.ts`). Once per order (decision 4: the
partial unique index), only for a paid card order, before the event ends,
before any of its tickets has been admitted at the door (an undone
admission still counts), and never after a support change (409
`changed_by_support`, "Contact support to change this email again": only
support changes it from then on). In order: the id's shape (404, no query); one hit
on the client's allowance (`order_email_change`, 10 an hour, 429); the
token, else 404 with the same body as an unknown order; one hit on the
order's allowance (`order_email_change:order`, 5 a day, keyed on an HMAC of
the order id, taken only with the token so the link's holder can't use up
the buyer's attempts); the checks above; then
`private.buyer_change_order_email`, which re-checks everything under the
locks. An address with a confirmed account is refused (decision 6), 409
`email_has_account` worded "Contact support to use this address" without
saying an account exists (Q3), unless it's the signed-in caller's own
confirmed address (Q1: the handler passes the caller's id only when their
verified email is the new address, and the database refuses any other
account). The same address ignoring case is `unchanged`: nothing written,
the change still available. A change makes the ticket email pending again
(due now, fresh attempts) and sends it straight after the answer, to the new
address only. Nothing more is sent to the old address, except a send
already in flight when the change commits. The change takes the ticket
email job's lease in the same transaction, and a worker reads again, straight
before calling the mail provider, that the lease is still its own and in
date and that the order is paid with the address it's about to send to
(`stillToSend`, `lib/server/email-outbox.ts`): a worker that read the old
address before the change sends nothing, and the job, pending again, goes
to the new address. What's left is the moment between that read and the
provider accepting the message (a single query's round trip, then the SMTP
hand-off): a change that commits then can't stop it, nor recall a message
the provider already has (or a reminder or organiser message read before
the change); the worker's finish is `lease_lost` and the ticket email goes
again, to the new address. The QR codes and ticket codes
don't change (decision 8). The log keeps both addresses masked.

**Support's change** (`POST /admin/emails/{jobId}/change-email`, at
`/admin/emails`, where an order is found by its reference). Any time (after
the event, after a scan, after the buyer's change) and to any address, an
account's included (Q2), but the address must pass the format and DNS, and
a reason is required and logged with the admin. The reason may not contain
an email address (400 `fieldErrors.reason`, "Leave email addresses out of
the reason"; tested on its NFKC form, so a full-width "＠" or "．" counts):
it is kept in full and shown to every admin, while the log keeps addresses
masked. The 200 is `{result, job}` (`AdminOrderEmailChangeResult`:
`changed`, or `unchanged` for the same address). 20 an hour per admin, taken only for a change made
and undone with it. A support change ends self-serve changes for good (see
above). Support checks the caller paid for the order first (the runbook,
`docs/supabase-setup.md`, "Buyer email changes": the payment's date, amount,
card's last 4 and the card's expiry against Stripe; the expiry because the
old address's holder has the ticket email, and may have Stripe's receipt).
The admin search finds an order by its
ticket email job, and sent jobs are purged after 90 days, so an order whose
ticket email was sent more than 90 days ago can't be found or changed there
("Not built yet"). The previous address isn't told of a support change
(owner decision; an open item below).

**What follows the new address by itself.** Everything that emails or
matches a buyer reads `orders.buyer_email` when it runs: resends, the
day-before reminder, organiser messages to ticket holders (but one queued
before the change isn't sent to the new address: below), the organiser's
Orders view and its export, and Who's Going (`set_going` matches a paid
order's email, so the new address's account can opt in). No index or other
table holds the address.

**For the Privacy Policy** (Q5; wording is the owner's): the domain of the
address a buyer types is looked up in public DNS (only the domain, never the
address, and nothing is kept beyond a short in-memory cache); a change of an
order's email is logged with both addresses partly hidden (`m***@example.com`),
who made it and, for support, why, kept as long as the order; the full
address is shown back to the browser that paid, on the confirmation page;
and the device that paid keeps a token for the order in its browser storage.

### Accepted risks (buyer email checks)

- **The old address keeps working tickets** (decision 8). The first ticket
  email goes out within seconds of payment, so a mistyped address almost
  always has the tickets (QR codes and the ticket page's link) before
  anyone can change it. A change re-sends to the new address but revokes
  nothing; the first scan wins, and a scan by the wrong holder ends
  self-serve changes (support can still change the address).
- **The token can be lost**: another device, cleared storage, a private
  window, or the iOS installed app versus Safari (a redirect-based payment
  method can return outside the app's window). All of these go to support.
  Rotating `STRIPE_WEBHOOK_SECRET` invalidates every token.
- **A script injected into our pages could read the token**, the same
  exposure as the Supabase session, also in localStorage. An HttpOnly,
  SameSite=Strict cookie scoped to the order's API path would avoid it, but
  is a new pattern; not now.
- **Account-existence oracle.** The 409 `email_has_account` says that some
  confirmed account has the address (the wording doesn't, but the code
  does), and a refusal doesn't use up the order's one change. The per-order
  limit is a one-day window that renews, so one card purchase can test 5
  addresses a day, every day, for as long as its order stays changeable
  (until the event ends, a ticket is scanned, or the change is used), and
  more purchases test more; 10 an hour per client also applies. Accepted:
  each order is a real card purchase, and the answer is only "some account
  has it".
- **DNS on the host** is unverified for latency and availability on Vercel.
  It fails open, and `EMAIL_DOMAIN_CHECKS=off` turns it off. A domain the
  buyer chooses makes our resolver query that domain's DNS servers (only the
  domain leaves us).
- **A typo-list false positive blocks a real address at checkout**; only
  the switch lifts it (support can't bypass it at checkout). The list is
  hand-picked and tested against the known-good list.
- **Stripe may let the buyer edit the prefilled email** (unverified, sandbox
  checklist item 12); our address wins either way.
- **Jobs queued before a change keep the old address's recipient hash**: a
  rare duplicate day-before reminder. An organiser message queued before the
  change is sent to neither address (`deliverHolderMessage` compares the
  order's address's hash with the recipient's: skipped as "the order's
  email changed after the message was queued"), unless the old address
  still holds another paid order for the event, which it then goes to. A
  message sent after the change reaches the new address as usual.
- **The previous address isn't told of a support change** (owner decision:
  no notice email). Its holder learns of it only from the confirmation page
  no longer showing the address. Open item if support changes turn out to be
  abused.
- **One secret for many keys.** The order access token is derived from
  `STRIPE_WEBHOOK_SECRET`, as the client and order keys are unless
  `RATE_LIMIT_SECRET` is set (then only the token is); a separate
  `ORDER_ACCESS_SECRET` (rotated on its own, without touching the webhook)
  isn't built: moving the token to another secret would stop the links
  already emailed from working. Open item.
- **A Who's Going opt-in made by the old address's account isn't withdrawn**,
  as with refunds today.
- **Two scans**: the account check reads `auth.users` by `lower(email)` (as
  invites do), and the admin's reference search is a prefix match on the
  outbox's order ids. Both are fine at this size.
- **Stripe could refuse a `customer_email` our pattern accepts**: the
  checkout's existing 500 path.
- **A paid `buyerEmail` stays optional on the API for one release**, for
  pages cached before the UI asks for it.
- **Migration order.** Written as `20261127000000`; renamed to
  `20261130000000` when merged, because production had already applied
  `20261128000000`, `20261128000100` (organiser profile) and
  `20261129000000` (event banner fit), and an older version applied after
  them would be refused by `supabase db push` without `--include-all` and
  break the SQL editor runbook's filename order. No project ran it under the
  old name.

## Payment checks and alerts

Alerts that have no payment exception behind them go through
`lib/server/ops-notice.ts`: a log line, a Sentry issue (when it's on) and an
email to `OPS_ALERT_EMAIL`, holding short order references and Stripe's own
ids, never a buyer's details. A notice can name its own area and button (the
default is payments, and Stripe). One that would repeat is logged each time,
and told to Sentry and emailed once per window (`platform_rate_limits`, bucket `ops_notice:{key}`, kept a day, so no
window is longer); a failed email gives its turn back. Where the alert mustn't
be lost, `emailOpsNoticeOnce` sends it before going on and records it only
once it has gone.

- **Stripe's mode.** Every webhook event is checked against the secret key's
  mode before anything is read or changed (`webhookModeAction`,
  `lib/server/stripe-keys.ts`), by the event's `livemode` and its object's:
  - a live event on a deployment with a test key is a **500** and an alert:
    nothing is settled with the wrong key, and Stripe delivers it again for
    up to 3 days, so it settles once the key is right;
  - a test event where only live payments count (a live key, or Vercel's
    Production) is a **200** that changes nothing, with an alert, unless it's
    a connected account's (Stripe sends those to live Connect endpoints too).
  - On Production a test secret key also turns card checkouts off (503), so
    nobody starts a payment that wouldn't be fulfilled.
    `STRIPE_ALLOW_TEST_MODE=1` allows test payments there for a smoke test.
- **A payment whose webhook never settled its order** (the event was lost, or
  kept failing here). From half an hour after the order, the
  checkout-expiry cron (`settleUnreportedPayments`,
  `lib/server/handlers/payment-recovery.ts`) asks Stripe about orders still
  pending whose checkout the sweeper found complete, at most every 30
  minutes each, for two weeks. Those paid are alerted about, then settled by
  the webhook's own functions (the same amount check, `fulfil_order` and
  refund keys), so the event arriving as well changes nothing twice. A session
  stays `paid` whatever happens to the money later, so its charge is read
  first (`findUnreportedPayment`):
  - refunded: recorded as its `charge.refunded` would have been, so in full
    the order becomes `refunded` and nothing is issued, and in part the
    tickets are issued with a `partial_refund` exception ("Before the payment
    is recorded", below);
  - disputed (`payment_disputed`), for an event that has ended
    (`event_ended`), or not readable, or whose session names another order
    (`payment_unchecked`): a
    `manual_refund_required` exception with that reason, alerted once.
    Nothing is issued, emailed or refunded, and the order stays `pending`
    until a refund in Stripe settles it or a person does. So does one that
    still can't be checked or settled a day after the order
    (`payment_unchecked`), unless it's flagged already. A `payment_unchecked`
    exception closes by itself (`closeUncheckedPayments`) once the order's
    tickets are issued or its refund is made, by its event or by this. It
    never replaces an open one about another payment of the order
    (`unrecorded_payment_intent`), nor closes when it's about one.
  The charge is read again just before the order is settled. The alert leaves
  out orders already flagged, and is waited for at most 5 seconds. A run stops
  starting work at its time limit (15 seconds), but always settles one order
  it found; one it didn't reach is the next run's. `docs/runbooks.md`, "Paid
  orders that were never confirmed", lists what's waiting.
- **Disputes (chargebacks).** `charge.dispute.created` and
  `charge.dispute.closed` are each emailed to the admins once
  (`lib/server/handlers/disputes.ts`; an event resent more than a day later is
  emailed again): the order's reference, the amount,
  Stripe's reason and the date to answer by. A dispute has a deadline, so if
  the email can't be sent the webhook answers 500 and Stripe delivers it
  again. It's also kept as a `payment_dispute` payment exception
  (`record_payment_dispute`), resolved by itself when it's won. Nothing is
  refunded, voided or taken from the organiser automatically. One closed in
  our favour whose payment no order has on record says to look for an open
  exception: its buyer may have paid without getting tickets.
- **Checkouts nobody paid.** The name and email typed into a card checkout
  that was never paid are cleared 30 days after it was made
  (`UNPAID_DETAILS`, `lib/server/handlers/unpaid-details.ts`;
  `clear_unpaid_order_details`), hourly after the checkout sweep. The order,
  its choices and amounts stay. A pending one counts only when its checkout
  was a test-mode one the sweep has given up on (Stripe says it doesn't
  exist). Any order with a sign of a payment, and every other pending one, is
  left alone.
- **Connected accounts' events** come from a second endpoint with its own
  signing secret (`STRIPE_CONNECT_WEBHOOK_SECRET`, optional, tried after the
  first). An event with an `account` never touches an order:
  `account.updated` re-reads that host's account and sets
  `organisers.payouts_enabled` (`syncConnectedAccount`), as opening Payouts
  does; anything else is a 200 that changes nothing. A host whose payouts
  Stripe pauses can't sell paid tickets until they're back (checkout's 409),
  so if they have a paid event on sale the admins are emailed, at most once a
  day per host; if that email fails, the event is a 500 and comes again. An
  event signed with this secret but with no `account` is our own, sent to the
  wrong endpoint: a 500 and an alert until the endpoints or their secrets are
  put right, so none is lost.
- **Telling the buyer.** An order charged but not fulfillable (sold out, or
  the event stopped taking bookings, before the payment) gets one email
  saying so and that they'll get everything they paid back
  (`lib/server/order-refund-email.ts`), queued before the refund is asked
  for. It's the order's `ticket_email` job (one per order), which sends this
  instead of tickets; a paid order refunded later in Stripe's dashboard
  doesn't get it.
- **Our own refunds that don't go through** (an order charged but not
  fulfillable, or paid after it had failed). One that ends `failed`,
  `canceled` or needing action is a `refund_not_completed` exception (below).
  One Stripe refuses when asked (a 4xx) is a `manual_refund_required`
  exception, reason `refund_refused`, alerted once per order however often
  the event is redelivered; once a person refunds it in full in Stripe, its
  `charge.refunded` marks the order `refunded` (`settleRefundByPerson`). One that never reached Stripe is tried again
  hourly by the checkout-expiry cron
  (`lib/server/handlers/payment-recovery.ts`, the same idempotency key) from
  an hour to 16 days after the order, and becomes an exception, reason
  `refund_unconfirmed`, after a day. One Stripe says was already refunded in
  full is recorded on the order and not asked about again. Only one
  `manual_refund_required` exception is open per order: raised again for
  another reason, it takes that reason and is alerted about again. Once an
  admin resolves a `manual_refund_required` exception for a payment, no automatic
  refund of it is asked for again, however often its event comes
  (`settledByPerson`): refund these only in Stripe, where a second refund of
  the same payment is refused.

## Refunds made in Stripe

Refunds of paid orders are made in the Stripe dashboard (there's no refund
button in the app). Stripe tells us with `charge.refunded`, whose charge
carries its payment intent, its cumulative `amount_refunded`, and `refunded`
(true once the whole charge is refunded). The webhook passes those to
`private.record_payment_refund` (`supabase/migrations/20261020000000_payment_refunds.sql`):

- **Order states.** `pending` → `paid` (fulfilled) → `refunded` (refunded in
  full). The automatic path for orders that couldn't be fulfilled is
  separate: `oversold_refund_required` → `refunded`, settled by
  `refund.updated` / `refund.failed` by refund id. `charge.refunded` only
  ever changes a `paid` order, or one whose refund was left to a person (a
  `manual_refund_required` exception), refunded in full by hand.
- **Full refund** of a paid order: it becomes `refunded`, the amount is
  recorded, and its inventory is released (each line item's quantity off its
  ticket type's `quantity_sold`), so the tickets can be sold again. Its ticket
  rows are kept but void: `GET /orders/by-session` no longer returns their
  codes (`refundReason: "refunded"`), the ticket email refuses an order that
  isn't paid, and check-in must accept `paid` orders only.
- **Only a full refund voids** (`20261111000300_refund_no_inference.sql`,
  an owner decision with Support Sheltüh paused): Stripe's `refunded`, or a
  cumulative `amount_refunded` of at least `total_cents`. No refund's
  purpose is inferred from its amount: a refund of the tickets only (every
  cent but an order's Support Sheltüh), of the support only, or of anything
  else short of the total is partial. (`20261110000200_support_ticket_refund.sql`
  voided an order with support once `total_cents − support_cents` was
  refunded; an amount can't tell that from a support-only refund, and the
  early path didn't follow it, so it was removed. Orders it voided stay
  voided.) Voiding tickets without a full refund is a manual step: there's
  no admin "void tickets" action yet (the runbook, `docs/supabase-setup.md`).
- **Partial refund**: `amount_refunded_cents` is recorded and the order stays
  `paid` with valid tickets. It's logged (`console.error`, by short order
  reference) and opens a `partial_refund` payment exception (with an ops
  alert) for someone to decide what to do, e.g. refund the rest; a later full
  refund closes it.
- **Before the payment is recorded.** `fulfil_order` stores the payment
  intent, so a `charge.refunded` processed before the order's payment webhook
  (only possible if that webhook failed and is awaiting Stripe's retry) finds
  no order. If the charge's `transfer_data.destination` is one of our
  organisers' accounts (for a charge made for delayed payouts, which has no
  `transfer_data`: the account of the organiser of the order its metadata
  names), it's kept (`early_charge_refunds`, `deferred`) and
  applied when the payment arrives, by the same rule as after fulfilment:
  in full (Stripe's `refunded`, or at least `total_cents`), the order
  becomes `refunded` with no inventory taken and no tickets or email (owner
  decision D1; the buyer's page says `refundReason: "refunded"`); in part
  (anything less, a tickets-only or support-only refund included), the
  tickets are issued, the amount recorded and a `partial_refund` exception
  opened (D2), exactly as a partial refund after fulfilment leaves the
  order. So the outcome doesn't depend on which of Stripe's events arrives
  first.
  Both take the payment intent's advisory lock first, so a refund racing its
  own fulfilment waits for it and then sees the paid order.
- **Payment exceptions** (`private.payment_exceptions`, `GET
  /api/admin/payment-exceptions`): a refund Stripe reports `failed`,
  `canceled` or `requires_action` (from any of the three refund events, for
  our automatic refunds and dashboard ones alike) opens a
  `refund_not_completed` exception for that refund, `urgent` when its order
  was already voided. A later `succeeded` for the same refund closes it; a
  failure after that reopens it (a card refund can go from succeeded to
  failed). Nothing restores tickets or refunds again automatically (D4): an
  admin re-refunds in the Stripe dashboard and resolves the exception with a
  note. One reported before the payment had an order (an early refund) is
  matched to the order at fulfilment.
- **Out of order, and confirmed.** Stripe doesn't promise delivery order.
  Each refund's newest applied event is kept (`refund_status_marks`), and an
  older one delivered later is `stale`: it changes nothing (no exception,
  no alert, no order change). Before reporting a refund as `failed`,
  `canceled` or `requires_action` (an event, or our own refund call's
  answer, which may be Stripe's stored replay of an older state), the app
  asks Stripe for the refund's current status (`refunds.retrieve`) and acts
  on that; if Stripe can't be reached, the reported status stands and the
  mark is what protects. Logged by Stripe's error type and code only.
- **Whose refund.** A refund's `metadata.orderId` (our automatic refunds
  set it) is trusted only when that order's payment intent is the refund's
  own; otherwise the refund is matched by payment intent, as a dashboard
  refund is.
- **Ops alerts**: each exception opened (or reopened) queues an `ops_alert`
  outbox job, at most 20 per 24 hours, emailed to `OPS_ALERT_EMAIL` (the
  order's short reference, amounts, statuses and Stripe's event id: never the
  buyer, the order id or the payment intent). Unset: logged with
  `console.error` and skipped; the exception is still listed. Sent straight
  after the response and by the outbox cron. Known limit: a long outage with
  many paid orders can use up the day's 20. The exceptions past them aren't
  emailed, so after an outage read the list, not only the emails.
- **Known limit: a host whose Stripe account has changed.** A refund that
  arrives before its order's payment is recorded is held only when the payment
  went to an organiser's current account. For an older one it isn't matched:
  the webhook logs and ignores it, and the check for payments that never
  settled leaves the order to a person (`payment_unchecked`).
- **Idempotent.** Stripe redelivers: a delivery for an order already
  `refunded`, or a partial one that doesn't raise the recorded amount, is
  `unchanged`. Two deliveries at once serialise on the order row, so
  inventory is released exactly once.
- **Not ours.** A payment intent no order has (another integration's
  payment, or a malformed event) is acknowledged with 200 and logged by
  Stripe's event id, never a 500, so Stripe doesn't retry it for days.
- **Refund status events for dashboard refunds** (`refund.updated` /
  `refund.failed` / `charge.refund.updated` without `metadata.orderId`; only
  our automatic refunds carry one) never change the order: `charge.refunded`
  records the refund. They raise or resolve payment exceptions (above). They're logged
  by Stripe's event id and, when the refund's payment intent is one of our
  orders', that order's short reference, so a dashboard refund that failed
  is visible: `failed`, `canceled` and `requires_action` with
  `console.error`, any other status with `console.info`
  (`recordRefundStatus`, `lib/server/handlers/orders.ts`).
- **Support Sheltüh in refunds.** A full refund (dashboard or ours) returns
  everything the buyer paid, support included: `charge.refunded` records
  the charge's whole `amount_refunded`, which includes it. Our automatic
  refunds (an oversold order, a payment for a failed order) refund the
  whole payment with `reverse_transfer` and `refund_application_fee`: the
  organiser's transfer (which never held support) is reversed, and the
  application fee (the booking fee plus support) is returned, so Sheltüh
  gives the support back. A full refund in the dashboard should choose
  both options too, as ours do: reversing the transfer without refunding
  the application fee makes the organiser's side pay back Sheltüh's booking
  fee and support. Partial refunds are split by hand, as before: Stripe
  reverses the transfer and the application fee in proportion to the amount
  refunded, so to refund only the tickets (and keep the support), or only
  the support, work out the split in Stripe (the runbook). The order
  records the amount refunded to the buyer; anything short of the whole
  `total_cents` (a tickets-only refund included) leaves it `paid`, its
  tickets valid, with a `partial_refund` exception.
  With destination charges Stripe transfers the whole charge to the
  organiser and collects the application fee back, so the transfer object
  shows `total_cents` while the organiser's net is `total_cents −
  application_fee_cents − support_cents`.
- Logs name an order only by its short reference (`#7C1F2E0A`): never its id,
  the buyer, or the payment intent.

### Accepted limits (refunds)

- **Disputes (chargebacks) are only alerted about** ("Payment checks and
  alerts"): a disputed order stays `paid`. Handle disputes in the Stripe
  dashboard; if one is lost, refund-and-void isn't automatic.
- **Partial refunds don't void anything.** No ticket is cancelled and no
  inventory released for a partial refund, since we can't know which tickets
  (or whether the tickets at all, rather than Support Sheltüh) it was for.
  Refunding the remainder (so the charge is fully refunded) voids the whole
  order. A tickets-only refund that keeps the support leaves the tickets
  valid until an admin voids them, and the app has no action for that yet
  (the runbook). Before or after fulfilment alike.
- **Who's Going opt-ins survive a refund.** An opt-in isn't revisited when
  its order stops being `paid` (as for a changed email; see "Not built yet").
  The member can't opt in again to an event they hold no paid order for.
- **Early refund edge cases.** A refund failure reported before both the
  payment and its `charge.refunded` (out of order) finds nothing to attach to
  and writes nothing; the early refund then still voids the order at
  fulfilment (D3). An early refund row is purged after 35 days, so a payment
  recorded later than that (no Checkout Session lives that long) isn't voided.
  Stripe's refund event semantics (which events report a refund failing, and
  when) are from the SDK types and Stripe's docs, not yet confirmed in test
  mode (card `4000 0000 0000 5126`, `docs/DEPLOYMENT.md`).
  Out-of-order refund events: a `succeeded` delivered before an older
  `requires_action` or `failed` for the same refund leaves a resolved
  tombstone (`refund_status_marks`, with the event's `created` time), so the
  late one is `stale` and raises no exception or alert; and a reported
  failure is confirmed with `stripe.refunds.retrieve` first. Two events of
  the same second go through (fail safe: a person checks), as does a late
  failure when the mark was purged (35 days) and Stripe can't be reached.
  An early partial refund whose order then sells out isn't flagged: the
  automatic refund repays the rest (the early row is marked applied). An
  early refund for an order that had already failed is never applied: the
  failed order's automatic refund repays the rest, or finds the charge
  already refunded, and the row is purged after 35 days.
- **A manual refund of an `oversold_refund_required` order** (its automatic
  refund failed) doesn't change it: `charge.refunded` only acts on `paid`
  orders, and a dashboard refund carries no order id for `refund.updated`.
  After refunding it in Stripe, set it `refunded` in SQL
  (`docs/supabase-setup.md`).
- **A dashboard refund that fails after it voided the order isn't undone**
  (D3, D4). `charge.refunded` can arrive (and void the order, release its
  inventory) before the refund settles; if it then fails or is canceled, the
  order stays `refunded` with void tickets, though the buyer got nothing
  back. Nothing reverses that automatically: an urgent `refund_not_completed`
  exception and an ops alert are the signal; refund again in Stripe and
  resolve it (restoring the order is a reviewed SQL runbook, never automatic).
- **Disputes stay manual** (D12): see the first bullet.
- **The money side is Stripe's.** For a destination charge, a dashboard
  refund only reverses the organiser's transfer and refunds Sheltüh's
  application fee if those options are chosen in Stripe. We record only the
  amount refunded to the buyer.

## Free tickets

Free tickets are rate-limited by account, by email address and platform-wide,
with a generous limit per visitor beside them, and without a CAPTCHA
(`lib/server/handlers/free-orders.ts`,
`supabase/migrations/20261014000100_free_order_protection.sql`,
`supabase/migrations/20261017000000_free_order_caps.sql`):

- **A signed-in member booking with their own verified email** (the request
  carries their token, and the buyer email matches the account's, ignoring
  case) gets the tickets straight away: `201 {url}` (`place_free_order`). At
  most 10 free orders per account per 24 hours (429). Refused or sold-out
  attempts don't use the allowance.
- **Anyone else** gets `202 {status: "confirmation_sent", expiresInHours: 24}`.
  The order is recorded as `pending` with only a SHA-256 hash of a 256-bit
  token, holding no inventory: requesting links takes nothing, and only a
  confirmed link issues tickets. That bounds, but doesn't prevent, a
  determined guest draining an event's free tickets with inboxes they
  control: see "Accepted risks (free tickets)".
  The token is emailed as `/checkout/confirm#token=…` (the fragment is never
  sent to a server). That page has a Confirm button that POSTs
  `/api/orders/confirm {token}`, so a mail scanner opening the link can't
  confirm it. Confirmation issues the tickets (`confirm_free_order`) and
  returns the success page's URL; confirming again within the 24 hours
  returns the same URL with `alreadyConfirmed: true` (the browser uses it so usage analytics counts a new order once). Expired after 24 hours (410), confirmed or not.
  Confirmation re-checks that every ticket type is still free (price 0) and
  still exists; if not, nothing is issued, the order is marked failed and
  the answer is 409. A link confirmed after the event ended issues nothing
  either (409 "This event has ended.", the order marked failed); one
  confirmed before the end still answers with the same URL afterwards.
- **Caps**: 4 free tickets per order (400, `fieldErrors.lineItems`), in any
  order: a paid order with free lines is held to it too. A paid order is
  identified by its Stripe payment, so it gets no emailed confirmation and
  its free tickets don't count towards (or against) the per-person
  allowance, which counts wholly free orders only. 4 per person per event
  across all their free orders (409), counted on a normalised address
  (`private.email_key`: lower case, no `+tag`, no dots for Gmail,
  googlemail.com folded into gmail.com; if that leaves nothing before the
  `@`, as for `+promo@…`, the whole local part is kept) under an advisory
  lock on (event, person); 3 unconfirmed links per address per hour; 60
  confirmation emails per hour and 400 per 24 hours platform-wide (503
  either way, suggesting signing in, and an ops notice at most once a window;
  `FREE_LIMITS` in `free-orders.ts`). The platform caps are
  checked (read-only) before anything about the address, so their 503 is
  the same whichever address asks, and they're only taken for a link that's
  about to be sent.
- **Per visitor**: a guest's bookings also count against their connection
  (its keyed IP address, `lib/server/client-limits.ts`): 300 a day
  (`FREE_LIMITS.perClient`) of the platform's 400, so one visitor can't use up
  the whole day. A queue at a door is one connection (the venue's Wi-Fi, or a
  phone network's shared address), so there's no hourly limit per visitor:
  the platform's own 60 an hour comes first, and 300 is five such hours in a
  row. Only bookings sent a link count, so mistakes, refusals and one address
  asked for repeatedly cost the people behind them nothing. They're counted
  after the response, so a count that fails (logged) never costs a guest
  their email, and bookings made at once can pass the 300 before they're
  counted: by at most what's left of the platform's hour. The platform's caps
  are the hard bound, taken atomically with each booking. Over it: 429 `client_rate_limited`, the same whatever the address, nothing
  recorded.
  A booking with an `Idempotency-Key` is recorded under it even when the
  address had used up its links ("Checkout idempotency", "Free orders"), and
  those take nothing from any cap, so one visitor also gets 10 keyed bookings
  an hour per email address (`FREE_LIMITS.perClientAddress`), links sent and
  used up counted alike and in the same transaction
  (`request_free_order_once`). Past that: 429 `client_rate_limited`, nothing
  written. It depends only on what that connection asked for, so it doesn't
  say whether the address had used up its links, and nobody else on the
  connection is held up.
  Members booking with their own email aren't counted. The daily limit fails open without
  a client IP or the secret, like the other per-client limits.
- **No enumeration, but for the same connection**: a guest isn't told
  whether an address has booked before or has used up its links. Over the
  hourly link limit, the response is the same 202 and no email is sent (the
  owner already has 3 links). The exception is the limit of 10 an hour per
  connection and address: someone on the same connection who already knows an
  address can, by booking with it until they're refused, count the bookings
  made with it from that connection in the last hour. Accepted: it takes
  sharing the connection, says nothing about which events, and the
  alternatives would hold up a venue's Wi-Fi or leave the records unbounded. The per-person cap is only
  reported at confirmation, to whoever holds the emailed link.
- The confirmation email is sent straight after the response (`Deps.defer`),
  so the 202 never waits on SMTP. If it can't be sent, the pending order is
  deleted (it holds nothing) and the failure is logged by short reference;
  the guest, already told to check their inbox, books again. The only 503s
  are the platform caps, which don't depend on the address.
- A ticket code that clashes with an existing one (40 random bits) is retried
  once with fresh codes, on every fulfilment path.
- **Refusal counts** (`private.free_order_refusals`): per Melbourne day and
  reason only (`order_too_large`, `member_daily_limit`, `person_event_limit`,
  `address_hourly_limit`, `platform_hourly_limit`, `platform_daily_limit`).
  No address, account, event or IP. Each count stops at 10,000 a day (read
  first, then no write), and the platform counters refuse with a read once
  over, so a flood isn't a write per request.
- **Addresses** (`lib/server/email-address.ts`, `isPlainEmailAddress`): buyer
  and organiser contact emails must be one plain address: an unquoted local
  part of `[A-Za-z0-9._%+-]` (at most 64), DNS-label domain, at most 254 in
  all. Display names, comments, quoted local parts, groups and lists
  (`, ; < > ( ) " : [ ] \` and spaces) are a 400. Mail is sent with the
  recipient as a nodemailer address object (`mailOptions` in
  `lib/server/email.ts`), so even a malformed stored value is one recipient,
  never a list.
- **Retention** (`purge_operational_data`, daily): unconfirmed or refused
  guest orders a week after their link expired; refusal counts after 13
  months.
- **The buyer's name.** A free booking carries the optional `buyerName` like
  any checkout (see "Payment flow", "Organiser orders"): a member's order
  stores it at once, a guest's on the pending order when the link is
  requested (so it is there once the link is confirmed; `confirm_free_order`
  is unchanged). The confirmation email doesn't repeat it, and an
  unconfirmed order is never listed to the organiser.
- Live mode without SMTP configured can't send a confirmation link: every
  guest free booking gets its 202, the send fails after the response
  (logged) and the order is dropped, so nothing can be confirmed (members
  booking with their own verified email are unaffected).

### Accepted risks (free tickets)

- **Guests share the mail quota with ticket emails.** Confirmation emails go
  out over the same Google Workspace SMTP account as ticket emails (about
  2,000 messages a day). Mitigated: at most 60 an hour and 400 per 24-hour
  window platform-wide (503 beyond that, nothing recorded). The windows are
  fixed, not rolling, so across a window boundary up to 800 can go out in
  24 hours, and each confirmed link adds one ticket email. Even then about
  400 a day are left for paid orders' ticket emails, and normally far more.
  Accepted: a flood can make guest free bookings unavailable (503) for the
  rest of the window, without an IP address or CAPTCHA to tell people
  apart. Members booking with their own verified email aren't affected.
  Supabase Auth's emails (sign-up confirmation, password reset) use the same
  mailbox if it's set as Supabase's custom SMTP, and aren't counted here.
  Move to a transactional email provider before volume approaches the quota.
- **Disposable or catch-all inboxes can still claim free tickets.** Someone
  who controls many addresses (a catch-all domain, a disposable-inbox
  service) can request and confirm links for each. Bounded: 4 tickets per
  address per event, 4 per link, and at most 60 links an hour and 400 per 24
  hours platform-wide, so at most 240 free tickets an hour and 1,600 a
  window across all events (twice that across a window boundary), and an
  event never loses more than its free stock. Not prevented: there's no bot
  check. **Recommended later step, not built and needing the owner's
  approval:** a bot check (e.g. Cloudflare Turnstile) on the guest free
  path only.
- **The admins are emailed when a platform cap is reached**, since guest
  free bookings are then refused for everyone: an ops notice, at most one per
  cap in its own window (`raiseCapReached` in `free-orders.ts`). The other
  refusals are only counted: `private.free_order_refusals`
  (`docs/supabase-setup.md`).
- **Timing.** The platform-cap 503 doesn't depend on the address, and the
  link is emailed after the response, so no outcome waits on SMTP. What's
  left is a few milliseconds of database work: an address-limited request
  skips the platform-cap write and the insert, so its 202 can come back
  slightly faster than a real one. Accepted: telling that an address has 3
  unconfirmed links in the last hour would need many repeated timing
  measurements and reveals little. The cost of sending after the response:
  a link that can't be sent is no longer a 503; the guest sees the usual
  202 and gets no email (the order is dropped and the failure logged).

## Waitlist

People can join the waitlist of a sold-out event and are emailed when
tickets free up (`lib/server/handlers/waitlist.ts`,
`lib/server/waitlist-email.ts`,
`supabase/migrations/20261024000000_waitlist.sql`, `lib/api/waitlist.ts`;
UI states in `docs/design/brand-direction-one.md` §6.11).

- **Sold-out data.** Public event payloads (the feed, `slug`, favourites,
  organiser profiles, trending) carry, per ticket type, `soldOut` and
  `remaining` only when 10 or fewer are unsold (`REMAINING_SHOWN_AT_MOST`; 0
  when sold out), so an exact large stock (and, through it, sales) is never
  shown; and the event's `soldOut`: every ticket type sold out (false with
  no ticket types, and always for an external event). What's left is
  `quantity_available − quantity_sold`, less the people in other checkouts'
  live general admission holds (`ticket_left` in the event select; never
  below 0), so a tier can show 0 left without being `soldOut`, which stays
  sold-based ("General admission holds"). With more than 10 unsold,
  `remaining` is sent only as 0 (all of them held), never as what's free
  beside the holds. `quantityAvailable` is still the
  capacity. Organiser and admin
  records are unchanged. The server computes no "from" price; the browser's
  `lib/pricing.ts` must skip sold-out tiers.
- **Who can join.** Only a published, Sheltüh-ticketed event that hasn't
  ended and is sold out (every ticket type): an event that isn't published
  is a 404 (as everywhere); external, ended or not sold out is a 409. No
  per-tier waitlist.
- **Joining.** One entry per person per event, the person being the
  normalised address (`private.email_key`, as for free tickets). A
  signed-in member with a verified email who leaves `email` out, or sends
  that address (ignoring case), is on the list at once (201, or 200
  `alreadyJoined`), with no email. Anyone else (a guest, another address, an
  unverified account) gets `202 {status: "confirmation_sent",
  expiresInHours: 24}` and a link, `/waitlist/confirm#token=…`: the token is
  in the fragment and the page POSTs it on a button press
  (`POST /api/waitlist/confirm`), as for free tickets, so a mail scanner
  can't join anyone. Only the token's SHA-256 hash is stored. An entry made
  this way never gets a `user_id`, so nobody can see or leave someone else's
  entry from their account.
- **No enumeration.** A guest gets the same 202 whether the address is new,
  already on the list (no email sent: they have one) or over its hourly cap
  (no email sent). Refusals about the event (404, 409) don't depend on the
  address.
- **Caps** (`WAITLIST_LIMITS`): 3 confirmation links per address per hour
  (any event, normalised); 30 an hour and 200 per 24 hours platform-wide
  (503 for everyone, checked before anything about the address and taken
  only for a link that's about to be sent). The link is emailed straight
  after the response (`Deps.defer`), so the 202 never waits on SMTP; one
  that can't be sent is dropped (it doesn't use the address's cap) and
  logged, with no address. Guest joins are also capped per visitor, 15 an
  hour and 65 per 24 hours (429 with `Retry-After`), so one visitor can't
  use up everyone's. Members joining with their own verified email
  send nothing and aren't capped.
- **Status and leaving.** `GET …/waitlist/status` (signed in): on the list by
  account, or by exactly their verified email, ignoring case (a guest link
  they confirmed counts); never by the normalised key, which folds `+tags`
  and Gmail dots, so `fan+x@…` can't see or leave `fan@…`'s entry.
  `DELETE …/waitlist` (signed in) leaves, idempotently, whatever the
  event's state. Every notification email has its own leave link,
  `/waitlist/leave#token=…` (a page that POSTs the token,
  `POST /api/waitlist/leave`), also sent as `List-Unsubscribe`; it works
  until the entry is deleted, and answers with the event's title only while
  it's published. Leaving sets `unsubscribed_at`; a queued email
  to someone who has left isn't sent. Joining again puts them at the back.
- **Notification** (`private.notify_waitlist`): run at commit by deferred
  constraint triggers whenever a transaction leaves an event with more
  tickets than before (a full refund in Stripe releasing inventory, an admin
  raising capacity or adding a ticket type on a published event, an event
  published again with tickets left, e.g. after the organiser raised
  capacity on a draft), whichever path did it. It queues
  `waitlist_available` outbox jobs: up to 3 people per ticket left, at most
  100 per event within a 12-hour window, each person at most once per 12
  hours (people told in the window count towards the target, so repeated
  calls, several triggers in one transaction and redelivered webhooks queue
  nothing more), people never told first and then in join order, skipping
  anyone with a paid order for the event (normalised address) and anyone
  whose email is still waiting, and at most 500 a day platform-wide (they
  share the mail quota). An expired or abandoned checkout frees nothing:
  pending orders hold no tickets. Routes that can free tickets (the Stripe
  webhook after a full refund, an admin's event edit, an approval) send the
  queued emails straight after the response (`sendWaitlistEmailsSoon`, up to
  100, 30 seconds; `maxDuration = 60` on those routes); the cron route sends
  the rest and retries failures like ticket emails.
- **The email** ("Tickets are available again", `buildWaitlistAvailableEmail`):
  the event, when and where, a "Buy tickets" link to
  `/events/{slug}#tickets`, that it's first come, first served and nothing is
  held, why they're getting it, and the leave link. Brand Direction One
  colours (black on white, Signal Orange only as the button, with
  black text). The subject (here and on the confirmation email) has control,
  invisible and text-direction characters of the title replaced by a space
  (`subjectLine`, `lib/server/email.ts`: every email's subject goes through
  it, the ticket, free-confirmation and follower emails' too, and
  `mailOptions` applies it again before sending). Rebuilt at send time; skipped (not retried) if the person has
  left, the event is no longer open, or it has sold out again since.
  Transactional (about one event the person asked to hear about), with a
  functional unsubscribe (Spam Act 2003).
- **Privacy.** Waitlist addresses are personal data. Organisers never see
  them: their event analytics show only `waitlistCount` (people on the list
  now). Admins see no waitlist emails at `/admin/emails` (ticket emails
  only). Logs name a job by id only. Retention (`purge_social_data`, daily):
  entries 30 days after the event ends, unconfirmed entries 8 days after
  their last link was requested, entries 30 days after their person left;
  an account's own entries go with the account. Every response is
  `private, no-store`.

**Privacy Policy wording needed before go-live** (owner to approve):

- That when someone joins an event's waitlist, Sheltüh keeps their email
  address (and, if signed in, links it to their account) to email them,
  about that event only, if tickets become available; that guests confirm
  by email first; and that every such email has a link to leave the
  waitlist.
- That the organiser sees only how many people are on the waitlist, never
  who, and that waitlist details are deleted 30 days after the event ends
  (sooner if the person leaves the waitlist or never confirms).
- That joining doesn't reserve a ticket: tickets that come up are first
  come, first served, and not everyone on the waitlist is emailed at once.

### Accepted risks (waitlist)

- **Not everyone is told.** At most 3 people per ticket freed (100 per
  window per event, 500 a day platform-wide) are emailed, so a long list
  hears in turns, and if nobody buys, nobody else is told until more tickets
  free up or the 12-hour window passes and another freeing happens. A ticket
  freed with no further change never re-runs the round on its own (there's
  no periodic sweep).
- **No reservation.** The email is a heads-up; someone not on the list can
  buy the freed ticket first. The email says so.
- **Delay on Hobby.** Emails the after-response run doesn't send within 30
  seconds wait for the cron, which is daily on Vercel's Hobby plan unless
  the Supabase 5-minute runner is set up (every 5 minutes on Pro). A burst
  of 100 is normally sent in that time.
- **Cooldown without an email.** A queued email that's skipped (sold out
  again, or the event closed) still counts as the person's notification for
  the 12-hour window.
- **Mail quota.** Waitlist confirmations (200 a day) and notifications (500
  a day) share the Workspace SMTP quota (about 2,000 a day) with ticket
  emails and free-ticket links (400 a day). Move to a transactional email
  provider before volume approaches it.
- **Timing.** The link is emailed after the response, so no answer waits on
  SMTP. A guest's 202 for an address already on the list, or over its cap,
  can still come back a few milliseconds faster (less database work); as
  for free tickets, telling them apart needs many repeated timing
  measurements. A link that can't be sent is no longer a 503: the guest
  sees the usual 202 and no email arrives.
- **The count.** An organiser sees the exact number on the list, so with a
  tiny list they could correlate a change with someone they know. It's a
  count only, with no identity.
- **Concurrency** is enforced in the database (an advisory lock per event for
  rounds, per address for guest links, the unique `(event, person)` key);
  the race tests run only on a real Postgres (`TEST_DATABASE_URL`).

## Who's Going

A member is shown as going to an event only when all of these hold:

- They're signed in, and Supabase Auth has confirmed their email
  (`Caller.emailVerified`, from `email_confirmed_at`; `requireVerifiedCaller`
  returns 403 otherwise).
- They hold a ticket for the event (`private.member_held_tickets`): a `paid`
  order for the event (free tickets are A$0 paid orders) has a `buyer_email`
  equal, ignoring case, to that verified email, and they haven't sent all of
  its tickets to someone who accepted them; or they accepted a ticket someone
  sent them (by their account; see "Ticket transfers"). Guest checkout has
  no account, so the email is the only link between a bought ticket and a
  member. Giving away the last ticket for an event removes their opt-in.
- They've created a profile (display name plus an 18+ confirmation) that
  isn't suspended.
- They opted in for that event. It's off by default.

Who sees what:

- The public sees only a count (`{count, closed, countHidden}`), and not even
  that below 3 people: `count` is then 0 with `countHidden: true`, so 0, 1
  and 2 look the same. The feed (`GET /events`) carries the same count as an
  item's `goingCount`, only from 3 and only while open (absent otherwise), up
  to the feed's CDN window (about 3 minutes) behind. So do an organiser
  profile's `upcomingEvents`, `GET /me/following/events`, a member profile's
  `upcomingEvents`, `GET /favourites` and trending's `event`, by the same SQL
  (`FEED_GOING_COUNT`, `feedItemOf`). The web's cards show it (`cardGoing`,
  `lib/event-card.ts`), and so do the home's banner, /swipe and Nearby's list
  and map card (`components/ui/EventGoing.tsx`); map pins, search suggestions
  and ticket rows have no going row. The event page's response
  carries `interestedCount`, the ticketless "I'm going" taps (see
  "Interested (going without a ticket)").
- Verified members with a profile that isn't suspended see display names,
  paginated (at most 50 a page), with an opaque per-event `attendeeId`, and,
  only for a member who made their member profile visible, its `profileId`
  and photo thumbnail (`hasAvatar`, `avatarThumbUrl`; see "Member profiles").
  Never an email, user id or ticket type. The list is rate-limited per
  member (30 requests per 10 minutes, then 429).
- Suspended members (`private.social_suspensions`) are left out of every
  count and list, can't see names, and can't create, rename or recreate a
  profile. Deleting their profile doesn't lift the suspension.
- Responses about the caller (`/going/me`, `/going/attendees`,
  `/profiles/me`) are sent `cache-control: private, no-store`, and so is
  every error response from any route (`lib/server/route.ts`).
- Retention: opt-ins are deleted 30 days after the event ends
  (`purge_social_data`, run daily by Supabase Cron).
- Once the event ends, or `whos_going_enabled` is off, it's `closed`: the
  count is 0, the list is empty, and new opt-ins are refused. An external
  event's Who's Going is always closed (its tickets aren't ours, so nobody
  can show they hold one).
- Opting out (`DELETE …/going/me`) and deleting the profile always work,
  whatever state the event is in, and need no verified email.
- A member who turned the account-wide "Show me as going" off is counted but
  on no list, whatever they opted in to ("Member privacy" below).

An external-ticket event has a smaller, separate signal: see "Going on
external events" under "External ticketing". It shares only the threshold.
A fan without a ticket for a Sheltüh-ticketed event has the same kind of
count-only signal: see "Interested (going without a ticket)" below.

### Straight after buying

The order's page offers it too (`components/whos-going/BookedGoing.tsx`,
state in `useBookedGoing.ts`): "Who’s going", straight
after the ticket (beside it from 768), so it's what the share prompt closes
on. The same endpoints and rules as the event page, no others. With a profile
it's one tap; without one, a display name (starting from the order's buyer
name), the 18+ box (never ticked) and the button; signed out, "Sign in to show
you’re going". Nobody is added without pressing the button. Someone already on
the list is told so just after buying, and sees nothing on later visits.

- **Hidden** when it can't work: `going` is `closed`, `/going/me` says neither
  `going` nor `eligible` (another email, not verified, suspended), the event is
  external, ended or unlisted, or any of those lookups fails. The share and the
  ticket never wait for it. The faces are extra: refused or rate-limited, it
  goes without them.
- **Signing in** comes back with `/checkout/success?going=1`; the order id
  stays in the tab (`lib/ticket-transfer-return.ts`, as for sending a ticket),
  never in `next`. The page then drops `going` from the address, so a reload
  starts at the ticket. If they came back with another email than the order's
  (`lib/order-account.ts`, by what the page already shows) and that account
  isn't eligible, it says which email it needs, with Switch account. Only
  then: an ordinary visit, a suspended member or a failed lookup shows nothing.
  In a tab that kept no order (the link opened in a new one), it says to open
  the ticket from its email or My tickets.
- **Its token** is the account's the page shows (`useAccountToken`), and it's
  "on the list" only once the `PUT`'s answer says `going`.
- **A guest needs an account** with the buying email: a profile and an opt-in
  belong to a member, so there's no way to add an order without one.

Tests: `tests/BookedGoing.test.tsx`, `e2e/easier-going-opt-in.spec.ts`.

### The organiser's setting

`events.whos_going_enabled` is no longer admin-only (Dec 2026,
`20261219000200_event_whos_going_setting.sql`). The organiser's "Show Who's
Going" (`PUT /api/events/{id}/whos-going {shown}`,
`lib/server/handlers/whos-going-setting.ts`, `private.set_event_whos_going`)
turns it off, or on again, for their own Sheltüh-ticketed event, at any
status; it's saved at once (not part of the edit form) and returns
`{eventId, shown, locked, updatedAt}` (the change moves `updatedAt`, so the
editor's next `expectedUpdatedAt` is that). `whos_going_locked` is an
admin's switch-off (`docs/supabase-setup.md`): turning it on is then 409
`code: "whos_going_locked"` ("Sheltüh turned this off for this event.
Contact support."); check `events_whos_going_locked_off` means locked is
always off. The migration locked every event an admin had switched off. An
external event is 409 `code: "external"`. Organiser share lock, then the
event (for no key update); asking for the current value is `unchanged`
(nothing written); then the account's allowance (30 an hour) and the
event's (10 a day), taken last; the change is logged `edited` by the
organiser's account (`changes.whosGoing`, old and new booleans). Opt-ins
are kept while it's off, so turning it on restores them.
`EventRecord.whosGoingShown` / `whosGoingLocked` are on the organiser's and
admins' records. `PublicEvent.whosGoingShown` (Dec 2026, additive) is the
same switch on every public event payload, the feed and every other list
and the single event (`toPublicEvent`: `whos_going_enabled`, so false too
while locked); never the lock or why. Always sent; absent (older payloads)
means shown. The web's cards leave their going row ("Who’s going?", a count)
out when it's false, as for ended and external events
(`lib/event-card.ts` `cardHasGoingRow`). The Expo app (`mobile/`) reads the
same payload and doesn't use it yet: its cards can read it the same way.

### Interested (going without a ticket)

Dec 2026: the app's "Are you going too?" sheet had "I'm going" for external
events (`external-going`) and Who's Going for ticket holders (`going`), and
nothing for a fan without a ticket on a Sheltüh-ticketed event. This is the
"Going on external events" design applied to them
(`20261231000000_event_interest.sql`, `lib/server/handlers/interest.ts`,
client in `lib/api/going.ts`).

- **What it is.** A signed-in member with a verified email taps "I'm going"
  (and taps again to undo). Count only: no names, faces, messages, profiles
  or ticket check, and a tap never puts anyone on the Who's Going list or in
  its `count`. No response says who tapped, and the count moves on its own
  (never in step with the names list; see "Counted separately"), but a
  small total can still be narrowed down by someone who knows who might
  have tapped: see "Accepted risks (interested)".
- **When.** The event must be published, Sheltüh-ticketed and not ended.
  Undo always works (an unpublished or ended event too). Not tied to the
  organiser's "Show Who's Going" switch: that hides names, and this has
  none.
- **Counted separately.** A ticket holder may tap it too (the API doesn't
  look up tickets for it). `interestedCount` is every live tap, with no
  exclusion, so a member on Who's Going who also tapped is in both `count`
  and `interestedCount`, and the two must never be added together. (Dec
  2026 security review: it used to leave out members counted on Who's
  Going, so when one of them left Who's Going `count` fell by one and
  `interestedCount` rose by one at the same moment, which named their tap to
  anyone watching the list.) Suspension, Who's Going being switched off and
  leaving Who's Going change `count` only.
- **Never a ranking signal.** `interestedCount` is shown on the event page
  only. It isn't part of trending (`trending.ts`), the feed's `goingCount`
  (`public-events.ts`) or any ordering, and mustn't become one: a tap needs
  no ticket. `INTERESTED_COUNT` in `going.ts` says so.
- **Data.** `private.event_interest` (see the tables above), changed only
  through `set_event_interest` and `unset_event_interest`; the caller's
  state read through `event_interest_state`; the count by `GET
  /events/{id}/going` in its one statement (`INTERESTED_COUNT`, a correlated
  count on the primary key's leading `event_id`). Deleted with the event or the account (on
  delete cascade) and by `purge_social_data` 30 days after the event ends.
- **API.**
  - `GET /events/{id}/going` adds `interestedCount: number | null`: every
    live tap (a person on Who's Going may be in it too), null below
    `GOING_COUNT_THRESHOLD` (3, the same rule as `count` and the feed's
    `goingCount`, applied by `shownCount`), and null for an external or
    ended event. It is independent of `closed`. `GET
    /events/{id}/external-going` never carries it. The response is now
    shared at the CDN, `public, max-age=0, s-maxage=15,
    stale-while-revalidate=45` (`GOING_SUMMARY_CACHE_CONTROL`, the event
    page's and external-going's window): nothing in it depends on the
    caller. So `count` and `interestedCount` can lag by up to about a
    minute, including behind the live Who's Going names list. After the
    viewer's own tap or opt-in the web Who's Going card applies the change
    locally, and for a minute after it `lib/api/going.ts` reads the count
    past the shared copy (`?changed=<when>`, which the server ignores), so
    the next page in the same tab shows it too. A full reload within that
    minute can still show the old count.
  - `GET`, `PUT` and `DELETE /events/{id}/interested/me` return
    `{interested, open}` (`MyEventInterest`), `private, no-store`.
    `interested` is the caller's tap (always false once `open` is false);
    `open` is "Sheltüh-ticketed and not ended".
  - PUT: 401 signed out, 403 unverified email, 404 not published (or a
    malformed id), 409 `code: "external"` (use `external-going`) or `code:
    "ended"`, 429 over 30 an hour. Idempotent: a second PUT is 200 with the
    same body.
  - DELETE: 401 signed out, 404 malformed id, 429; otherwise 200 whatever
    the event's state (unpublished: `{interested: false, open: false}`).
    Idempotent. No verified email needed.
  - GET: 401 signed out, 404 not published.
  - PUT and DELETE share a limit of 30 an hour per member (bucket
    `event_interest`, separate from `external_going`).
- **On the website** (Dec 2026, `components/WhosGoing.tsx`). On a
  Sheltüh-ticketed event, a signed-in member whose verified email holds no
  ticket sees the same "I'm going" toggle as an external event's
  (`components/ExternalGoing.tsx`, sharing its `GoingToggle`), with a "Get
  a ticket" link beside it. Ticket holders keep Who's Going's own "Add
  yourself". Signed out: "Sign in to say you're going" with the same link
  `ExternalGoing` uses; unverified email: the same message to verify
  first. The button shows only while `GET /interested/me` says `open`, so
  an external or ended event, a failed request, or a server before the
  migration shows no button and no error. `interestedCount` is shown from
  three, as "N people said they're going", apart from Who's Going's count.
- **For the app.** On a Sheltüh-ticketed event: a ticket holder uses Who's
  Going (`PUT /going/me`); anyone else uses `PUT /interested/me`. The app
  (`mobile/`) shows the two numbers separately, each only when shown (null
  or hidden below 3): `count` as the ticket holders on Who's Going,
  `interestedCount` as the people who said they're going. Never add them
  (a person can be in both) or show a difference between them.
- **Deploy order.** Migration first. Until it's applied (`eventInterestReady`,
  `lib/server/schema-ready.ts`), interest reads as closed and has no count
  (`interestedCount` null; `GET` and `DELETE /interested/me`
  `{interested: false, open: false}`), and `PUT` answers 503
  `event_interest_unavailable`.
- **Privacy Policy wording needed before go-live** (owner/legal), as for
  external events: tapping "I'm going" records the member's account against
  the event and shows other people only a total, from three, never their
  name. The policy shouldn't promise more than that: a small total can
  still let someone who knows the member guess they tapped (see "Accepted
  risks (interested)"). The tap is deleted when the member undoes it,
  deletes their account, or 30 days after the event ends.

### Accepted risks (interested)

- **The threshold can be pushed over with your own taps.** The under-3 rule
  hides 0, 1 and 2 from the public, but anyone with two verified accounts
  can tap from both: once the total shows, it minus their own two is how
  many others tapped (1, or more). The same holds for Who's Going's
  `count` with tickets, and for external-going. Accepted: it reveals a
  number, never who, and a verified email per account plus the 30-an-hour
  limit make it slow to repeat across events. Don't count on the threshold
  alone to hide a single tap.
- **The count is close to live.** A watcher who polls the count while
  someone they know taps or undoes can link the change to them. The 15
  second CDN window coarsens casual polling, but isn't a control: each edge
  region and any changed query string fetch fresh. Accepted for a count
  with no names; it's why the count is never tied to the names list (see
  "Counted separately").

## Messages

Direct messages between members who met on a Who's Going list
(`lib/server/handlers/messages.ts`, `blocks.ts`, `reports.ts`):

- **First contact** is one request message (1–1000 characters, plain text,
  no links), and only between two members opted in to the same event while
  its Who's Going is open, neither suspended nor blocking the other. The
  client only knows the recipient's per-event `attendeeId`, or their
  `profileId` from a member profile (the server picks the soonest shared open
  event, `request_conversation_by_profile`); the server resolves it. Blocks
  and reports can also be made by `profileId` (see "Member profiles"). One conversation per pair, ever (a second request either way
  is a 409).
- **Accepting** is replying. Until then the sender can't send more (409).
  **Declining** is silent: the conversation disappears for the recipient,
  and the sender keeps seeing their request as waiting, exactly as before.
  After acceptance the conversation carries on whatever happens to the event.
- **Limits** (`take_rate_limit`, per sender): 10 new requests per 24 hours,
  60 messages per hour (requests included), 20 reports per 24 hours, 30
  blocks per 24 hours. Per recipient: 20 requests received per 24 hours (a
  fixed-window counter, against many throwaway accounts each spending their
  own allowance on one person); over it, a request is the same 404 as an
  unavailable member. Refused attempts don't use any allowance.
- **Blocks** are silent. While either blocks the other, their conversation is
  hidden from both (404 everywhere), neither can message the other, and each
  is left out of the other's Who's Going list (the public count is
  unchanged). A block by `attendeeId` works before any conversation exists.
  Only a member the blocker can currently see can be blocked (see
  `create_block`); anything else, including someone already blocked either
  way, is the same 404, so blocking can't be used to test whether two
  per-event `attendeeId`s are the same person, or whether someone blocked
  you. A success is always 201 with the block. The blocks list shows the name
  as it was when blocked.
- **Suspended members** (`private.social_suspensions`) can't send (403), and
  their conversations disappear for everyone else.
- **Reports** keep copies (the message, up to 20 messages of context, the
  display name) that outlive the messages and both accounts. Admins work the
  queue at `/api/admin/reports`; resolving with `suspend` suspends the member.
  A report can only be made while the conversation exists (see "Accepted
  risks").
- **Privacy**: members appear only as display names; conversations, messages
  and blocks only by opaque ids. No user id or email is ever sent. Every
  response is `cache-control: private, no-store`. Messages are plain text,
  to be rendered as text: the API normalises line breaks, trailing spaces and
  blank lines, and rejects control characters, line/paragraph separators and
  every invisible format character (`\p{Cf}`: zero-width spaces, bidi
  controls and marks, soft hyphens, BOM, ...) except the zero-width joiner and
  non-joiner, and the tag characters of emoji flag sequences. Input over
  4000 UTF-16 units is refused before any cleaning runs, every cleaning step
  is linear, and request bodies over 256 KB are refused (413) before parsing.
  First messages can't contain links; they're looked for on a folded copy
  (NFKC, invisible characters removed, other full stops as ".") and catch the
  usual disguises (`example . com`, `example dot com`, `example[.]com`,
  fullwidth letters and dots, a domain split by joiners).
- **Retention**: conversations are deleted 12 months after the last message,
  resolved reports 2 years after resolution (`purge_social_data`). Deleting a
  profile deletes that member's conversations (for both sides) straight away;
  reports keep their copies. The pair record stays (no content), so the pair
  still can't start a new conversation: a request is the same 404 as an
  unavailable member. It goes with either account, or 12 months after the
  first request once no conversation remains.
- Access is read-by-request (the client polls `?after=` and
  `/conversations/unread`); there's no realtime channel.

### Accepted risks (messages)

- **Evidence can vanish before it's reported.** Deleting a profile deletes
  that member's conversations for both sides at once. A member who's sent
  something abusive can delete their profile before the recipient reports
  it, and the recipient then has nothing to report from (reports made
  earlier keep their copies). Not solved for now: holding deleted members'
  conversations for a window (say 30 days) so the other side can still
  report them is a privacy and product decision (what the deleting member
  was told, what the other side still sees), not a code fix. Needs a
  decision before launch.
- **Blocks can be inferred with effort.** Blocked members are left out of
  each other's lists, while the public count still includes them, so a
  member who compares the count with the names they can see (or asks a
  friend what they see) can work out that someone on the list has blocked
  them or been blocked. Accepted: hiding it would mean making counts depend
  on the viewer.
- **`messageId` is global.** It's the `messages` identity, so the gaps
  between a conversation's ids show roughly how many messages the whole
  platform carried in between. Accepted: it's a volume signal, not content,
  and a per-conversation ordinal would mean a counter per conversation on
  every send.

## Member privacy

The app's Privacy screen (Figma F6): three switches for the whole account,
`GET`/`PUT /api/me/privacy` (`lib/server/handlers/member-privacy.ts`,
`supabase/migrations/20261231000400_member_social.sql`). Signed in is enough,
suspended or without a profile too: hiding yourself is never gated, and only
requests that turn something on are rate-limited (60 an hour).

| Switch | Default | Off means |
| --- | --- | --- |
| `showAsGoing` | on | Counted, but named nowhere: not on any Who's Going list, not on their profile's plans, no Been to |
| `showBeenTo` | **off** | Only they see their Been to |
| `openFollows` | on | Each new follower waits for approval |

- **Two choices, both needed.** The per-event opt-in ("Show me as going" on
  an event, the tick at checkout) stays, off until chosen. A member is named
  on an event only with that opt-in **and** `showAsGoing` on. So the default
  shows nobody who hadn't chosen it, turning it off hides every event at
  once, and turning it on adds them to none. An opt-in made while it's off
  is kept and counted; `GET`/`PUT /events/{id}/going/me` say so with
  `goingHidden: true` (absent otherwise). A client's checkout tick should
  start from `showAsGoing`.
- **`showBeenTo` is off by default** though the Figma draws it on: members
  were told (Privacy Policy, "Who's Going") that nothing is shown once an
  event has ended. It also needs `showAsGoing` (Figma U2: both tabs go).
  Before the app offers the switch, the policy needs a line on Been to and
  on followers (owner, legal).
- **Where it's enforced.** On the server, in every read that names someone as
  going, from one definition (`hidesGoing` in `lib/server/member-social.ts`,
  `private.member_hides_going` in the database):
  - `GET /events/{id}/going/attendees` leaves them out for everyone,
    themselves included (the list is what others see). The public count
    keeps them, so the list can be shorter than the count;
  - `GET /profiles/{profileId}`: `goingHidden: true`, no `upcomingEvents` (their
    own view still has them), no `beenToCount`; Been to is the 404;
  - messaging: `canMessage` is false; `POST /conversations` by an attendeeId kept
    from before is the unknown-id 404, and by profile the same 403 as a member
    going to nothing. A hidden member can't start one either (409
    `going_hidden`), since it would say they're going. A block or a
    suspension is checked before any of this. Existing conversations go
    on, but `event` ("Going to …") is left out for the other member;
  - `POST /blocks` by a kept attendeeId is the unknown-id 404. Reports by
    attendeeId still work (safety). **Accepted risk:** a report by an attendeeId
    kept from before they hid is filed if they're still going and is a 404
    if they left, so someone who saw them on the list can tell the two apart. It
    names nobody new, needs that id, and leaves a real report under the
    reporter's own name each time (rate-limited); refusing it would let a
    member escape a report by hiding.

  A new read that names people as going must use it too.
- **Deploy order.** Migration first. Until it's applied, the reads above work
  as before and the new routes answer 503 `member_social_unavailable`
  (`memberSocialReady`). Once members have used it, don't roll the app back
  past it: the previous app doesn't read the switch and would name them
  again.

## Following members

Members follow members (Figma F1, F4, U1; `lib/server/handlers/member-follows.ts`,
same migration). Following organisers is separate ("Following organisers").

- **What a follow gives.** A place in two lists and a count. It shows the
  follower nothing they couldn't see before, and sends nothing: no email or
  push, so the app reads `followRequestCount` from `GET /me/social`.
- **Who can.** A verified member, not suspended, whose own profile is
  visible (409 `no_profile` or `profile_hidden` otherwise): whoever is
  followed can then see, block and report them. They can follow any profile
  they can open; anything else is that profile's 404. At most 1,000 follows
  and requests (409 `follow_limit`) and 60 new ones an hour.
- **Approval.** With `openFollows` off a follow is `requested` until the
  member approves it. Existing followers stay. Turning it on again doesn't
  approve waiting requests; asking again then follows at once. At most
  200 requests wait for one member at a time; past that a new one is a 429
  `requests_full` until they answer some. No Retry-After: no wait lifts it.
  Someone they declined gets the same answer as anyone else, so a full queue
  doesn't tell them. `DELETE /me/follow-requests` declines everything waiting
  at once (also requests from members hidden or suspended just now, which the
  list leaves out). **Accepted risk:** 200 fake accounts can fill a member's
  queue; declining all clears it, and those accounts can't ask again for 30
  days. Older requests are never dropped to make room.
- **Declining is silent.** The follower goes on seeing `requested`. For 30
  days after a decline, taking the request back and asking again doesn't
  ask the member again, nor does blocking and unblocking, or either member
  deleting and recreating their profile. Removing a follower is silent too.
- **Blocks and suspensions.** A block, either way, ends follows and requests
  both ways, and unblocking doesn't restore them. Suspended members, and ones
  whose profile is hidden, drop out of every list and count while they are.
- **Who sees what.** Lists are the member's own only (names, usernames,
  photos). Anyone who can open the profile sees the number of followers,
  never who, and not how many the member follows.

## Been to

The past events a member went to (Figma F3, G2, G3, U1;
`lib/server/handlers/been-to.ts`, `private.member_been_to`): published, ended,
and **a ticket they hold was scanned at the door**, the Figma's rule. Saying
"going", or holding a ticket nobody scanned, isn't enough. Tickets match by
confirmed email or an accepted transfer; a ticket sent on or refunded doesn't
count. A scan's time is cleared 25 months after the event
(retention), so the event then drops out.

- `GET /me/been-to`: their own, always, with when they were scanned in.
- `GET /profiles/{profileId}/been-to`: for members who can open the profile,
  while `showBeenTo` and `showAsGoing` are both on; the profile's 404
  otherwise. Only events **tied to the account**: a scanned ticket from an
  order it made signed in (web or app, free or paid; `private.order_accounts`;
  the web sends the token with every signed-in checkout but never waits more
  than half a second for a paid one's, `lib/checkout-token.ts`) or from a
  transfer it accepted. A ticket that only matches their email isn't shown,
  since anyone can buy one with someone else's address. So tickets bought as
  a guest, and every order from before the migration, stay on the member's
  own list only, and `beenToCount` can be smaller for others. Public event details only, and not events whose Who's Going was
  switched off. `showBeenTo` covers all their events, also ones they never
  joined on Who's Going, so the switch's wording must say so.

## Member profiles

Clickable Who's Going names (owner request, 21 Oct 2026;
`lib/server/handlers/member-profiles.ts`, `profiles.ts`, `lib/server/avatar.ts`,
`supabase/migrations/20261024000100_member_profiles.sql`).

- **Opt-in.** A member profile is off by default (`profile_visible`). Turned
  on (`PATCH /profiles/me {profileVisible: true}`), other members who may see
  it get the display name, an optional bio (1–200 characters, cleaned like an
  organiser's bio: no control, invisible or text-direction characters, line
  breaks normalised; links allowed) and Instagram handle (the organiser
  handle rule; the server builds the URL), the photo, and the open events the
  member has opted in to (published, Who's Going on, not ended; at most 24).
  Never an email, user id or attendeeId. Members who haven't opted in stay
  plain text on Who's Going lists (no `profileId`).
- **The profile id** is `profiles.public_id`: random, stable for the
  profile's life, not the user id and not a per-event attendeeId. It links a
  visible member's opt-ins across events, which is what a profile is for;
  hidden members keep only per-event attendeeIds. Deleting and recreating the
  profile gives a new id (and starts hidden, without bio, handle or photo).
- **Who may see one** (`private.member_profile_visible`, the same gate as
  Who's Going names): a signed-in member with a verified email and a
  profile, not suspended; the profile's member not suspended; neither blocks
  the other; and the profile visible (or their own). Anything else is the
  same 404, unknown ids included, so existence never leaks. Rate-limited like
  the attendee list (30 views per 10 minutes, then 429). Responses are
  `private, no-store`.
- **Message, Block, Report.** `canMessage` mirrors the messaging rules (a
  shared open event both are opted in to, and never a conversation between
  them); `conversationId` when a visible one exists. `POST /conversations
  {profileId, body}`, `POST /blocks {profileId}` and `POST /reports
  {profileId, reason, details?}` work as their attendeeId forms. A profile
  report is only for a profile the reporter can see now, or a member they've
  blocked (anything else is the unknown-id 404, so a report can't probe for a
  hidden profile); one open report per reporter and member (another is a 200
  with the open one, and is added to it; see "Event reports"). It copies the display name, bio,
  handle and photo into the report (kept like message copies, 2 years after
  resolution; the photo once per distinct image, `private.report_photos`).
- **Photos.** `PUT /profiles/me/avatar` takes the raw bytes: JPEG, PNG or WebP
  sniffed from the bytes (the declared type is ignored; SVG, GIF, HEIC and
  anything else are a 400), at most 5 MB, read as a stream and cut off past
  it (413). A header-only read then confirms libvips itself chose its JPEG,
  PNG or WebP loader, so a polyglot (an image signature followed by SVG, say)
  can't reach another decoder. sharp decodes it once (first frame only, at most 24 megapixels,
  refused from the header, so a small file can't claim a huge canvas),
  applies the EXIF orientation, crops to a 512 px square of raw sRGB pixels,
  and writes from those a 512 px WebP and a 96 px thumbnail with **no
  metadata at all** (no EXIF, GPS, camera, ICC or XMP). The upload itself is
  never stored. 20 uploads a day (429). At most 2 photos are decoded at once
  per server instance, 8 more wait, and past that it's a 503
  (`AVATAR_ENCODE_CONCURRENCY`).
  sharp is the version Next ships (declared in package.json), on Next's
  server-external list, so Vercel's file tracing includes its native binary.
- **Serving photos.** `GET /profiles/{profileId}/avatar[?size=thumb]` needs
  the bearer token (never public, so the browser fetches it and shows a blob
  URL), the same gate as the profile (404 otherwise), and admins (any
  profile, for moderation). Members are rate-limited (600 fetches per 10
  minutes, 304s included, then 429; `AVATAR_VIEW_RATE_LIMIT`). `private,
  no-cache` with an ETag: the browser may keep it, but every use is
  re-checked (a 304 only after the gate passes; a matching `If-None-Match`
  for a profile hidden or blocked since is the 404), so a block or a hidden
  profile applies at once. `Cross-Origin-Resource-Policy:
  same-origin`. URLs carry a version (`?v=`), and no photo shows initials.
- **Moderation.** Admins see `targetType`, the copies and `reportedProfileId`
  on reports, read any profile (`GET /admin/profiles/{profileId}`, with its
  moderation log and username) and remove a photo, bio, handle or username
  with a reason (`POST /admin/profiles/{profileId}/remove-content`; a
  username is held 30 days and restarts the member's clock), logged in
  `private.profile_moderation_log` (fields, admin, reason; never the
  content). Every admin read of a member's profile or photo, or a report's
  photo copy, is logged (`console.info`: the admin's account id and the
  opaque profile or report id, never the member's name, content or account
  id). Suspension (resolving a report with `suspend`) hides the profile
  and photo from everyone; a suspended member can't change their profile or
  upload a photo, and can always delete them.
- **Retention.** The photo, bio, handle, cover, interests and links are
  deleted with the profile
  (`DELETE /profiles/me`, or the account) and the photo alone with
  `DELETE /profiles/me/avatar`. Report copies follow the reports' retention;
  the moderation log goes 2 years after each entry or with the account.

**Privacy Policy wording needed before go-live** (owner to approve):

- That a member can choose to make a profile (display name, optional short
  bio, Instagram username and photo, and the upcoming events they've said
  they're going to) visible to other signed-in members with a verified email
  and a profile; that it's off unless they turn it on, and they can turn it
  off, change it or delete it at any time.
- That uploaded photos are re-encoded and all embedded information (camera
  details, location/GPS, date) is removed before storage, and that photos are
  only shown to signed-in members who can see the profile, never publicly.
- That blocking hides profiles both ways; that reports keep a copy of the
  reported profile content for moderation (deleted 2 years after the report
  is resolved); and that Sheltüh staff may remove a photo, bio or handle and
  keep a record of the removal (not the content) for up to 2 years.

### Accepted risks (member profiles)

- **Bios can carry links.** As organiser bios do (owner decision: "like the
  organiser bio"). Members only see them on profiles they opened; reports and
  admin removal are the control. Revisit if spam appears.
- **A visible member can be followed across events.** That's the point of a
  profile, and it's opt-in; hidden members stay per-event.
- **Images are decoded on the server.** Bounded: 5 MB, 24 megapixels, first
  frame, three sniffed formats, one decode per upload, 2 at once per
  instance, 20 a day per member, verified members only. A libvips
  vulnerability would still be reachable; keep sharp updated. A photo over
  24 megapixels (some phones' full-resolution mode) has to be downsized
  first.
- **Event photos are decoded on the server too.** Organiser logos follow
  the member photo's bounds (2 MB, 20 a day per account; see "Organiser
  profiles"). Event photos: 2 MB, 24 megapixels, first frame, three sniffed
  formats, in the same 2 slots per instance; up to two full-resolution
  encodes per upload (its own format, then WebP if that's over 2 MB), each
  stopped after 10 seconds; 50 uploads a day per organiser account (bucket
  `event_image_uploads`), approved organisers only, while the event is a
  draft or rejected. An admin's uploads aren't limited. The same libvips
  exposure applies; 50 uploads can still keep one instance's slots busy for
  a while, so a burst from one account can make others' uploads wait or
  get a 503.
- **A hidden profile can't be reported.** A member who hides their profile
  after someone saw it can't be reported by profile any more (unless the
  reporter blocked them); reports by conversation or attendee still work.
- **A screenshot outlives a block.** Nothing can stop a member keeping a copy
  of a photo they once saw.

### Covers, links and interests

The app's Edit profile (Figma F1, F2) and person page (U1);
`supabase/migrations/20261231000500_profile_extras_event_reports.sql`,
`lib/server/handlers/profile-covers.ts`, `lib/server/member-cover.ts`,
`lib/server/profile-extras.ts`, `lib/member-profile-extras.ts` (the list and
limits, shared). Everyone starts with none, and they're shown to exactly
whoever may see the profile: the same gate, in the same statement.

- **Cover.** `PUT /profiles/me/cover` takes raw bytes as the photo does
  (JPEG, PNG or WebP by their bytes, first frame, 24 megapixels, the shared
  decode slots), at most 4 MB (413), 20 a day (429, bucket
  `profile_cover_uploads`). It's centre-cropped to fill the banner's 390:192
  and stored as a 1560 × 768 and a 780 × 384 WebP with no metadata; the
  upload itself never is. Crop on the phone first to choose the framing.
  `GET /profiles/{profileId}/cover[?size=small]` is served as the photo is:
  bearer token, the profile's gate re-checked on every use (304s included),
  `avatar_views` shared, admins logged. `DELETE` is allowed while suspended.
- **Interests.** Up to 5 ids of `MEMBER_INTERESTS`. A list, not free text, so
  there's nothing to moderate. Not used for recommendations or shown to hosts.
- **Links.** Spotify is stored as a path (`artist/…`, `show/…`, `user/…`) by
  the organisers' rule: only open.spotify.com is accepted, and the server
  builds the URL. Up to 3 others follow the external ticket link's rule
  (`checkExternalTicketUrl`, repeated by the database): https only, a public
  site's own name, no credentials, port, IP address, or link shortener or
  link-in-bio page. The label is the URL's own host (a lookalike letter shows
  as `xn--…`), never the member's words. The server never fetches a link.
- **`PATCH /profiles/me`** writes them with the other fields in one
  statement: `interests` and `links` replace what's there.
- **Moderation.** A profile report copies the cover and links; admins remove
  either with a reason (`fields: ["cover", "links"]`), logged like the rest.
- **Deploy order.** Migration first. Without it everything else works, the
  new fields are absent, and writing them answers 503
  `profile_extras_unavailable`.
- **Accepted risk.** A link's site can change after it was added, or redirect.
  Reports and removal are the control; clients open links outside the app.

**Privacy Policy wording needed** (owner to approve): that a profile can also
carry a cover photo, interests and links, on the photo's terms.

### Event reports

The ticket's "Report this event" (Figma H9, H10). `POST /reports {eventId,
reason, details?}` with the reasons in `EVENT_REPORT_REASONS`
(`did_not_happen`, `not_as_described`, `safety`, `scam`, `offensive`,
`other`), into the same table, limit (20 a day over every kind) and admin queue
as member reports (`private.file_event_report`).

- **Who.** Signed in is enough. A published event, or one they have a ticket
  or a refunded order for (so one taken off the site can still be
  reported); anything else is the unknown id's 404. Not the host's own (400).
  One open report per person and event: another is a 200 with that one.
- **Reporting again.** A new reason or details on a report that's still open
  is kept beside what they first said (`private.user_report_additions`) and
  shown with it in the queue, and counts towards the 20 a day: past that it's
  the 429, never a thank-you for something not kept. The same again (a double
  tap, a retry) adds nothing and costs nothing. Profile reports work the same.
  An admin can't close a report over something they haven't seen: the queue
  sends how many additions it's showing, and if there are more the report
  stays open, is loaded again and says something was added
  (`private.resolve_report_seen`).
- **Never the host.** No organiser route reads reports. The admin queue
  doesn't say who reported it either; the reporter's account id is kept in the
  table (for the one-open rule) until they delete their account.
- **Resolving.** `dismiss`, or `action` once it's dealt with: a record only.
  Unpublishing, refunds and the rest are done with the event's own controls.
  Nobody is suspended.
- **Retention** as other reports: 2 years after resolution. The title is
  copied, so a report outlives its event.

## Event chat

One group chat per event for its ticket holders and its host, slice 1:
text only, no photos, no push (`lib/server/handlers/event-chat.ts`,
`lib/server/event-chat.ts`, `lib/event-chat-rules.ts`,
`lib/event-chat-flag.ts`, `supabase/migrations/20270107000000_event_chat.sql`).
Behind `NEXT_PUBLIC_EVENT_CHAT=1` (off by default): with it off, the state,
join, read, send and switch routes answer 503 `event_chat_off`; leaving,
deleting your own message, hiding, timeouts, reports, blocks and the admin
routes don't depend on it. Before the migration every route (and reports and
blocks by `chatMessageId` / `chatMemberId`) answers 503
`event_chat_unavailable`.

The owner's choices are named constants in `lib/event-chat-rules.ts`
(shared with the app), each with its default from the plan:

- **When.** It opens `EVENT_CHAT_OPENS_BEFORE_START_HOURS` (24) before the
  start; posting closes `EVENT_CHAT_POSTING_CLOSES_AFTER_END_HOURS` (24)
  after the end; it can be joined and read until `EVENT_MEDIA_KEEP_DAYS`
  (90) after the end, when `purge_event_media` deletes it.
- **Switch.** Off until the host turns it on (`EVENT_CHAT_ON_BY_DEFAULT`);
  `PUT /events/{id}/chat/settings`. An admin can lock it (off, and the host
  can't turn it on: 409 `chat_locked`). Events whose tickets are sold
  elsewhere have none.
- **Who.** A verified email, a member profile (and so its 18+ tick) and a
  ticket held for the event (`EVENT_CHAT_TICKET_REQUIRED`: a paid order under
  the verified email, or an accepted transfer; given away or refunded is no
  ticket), accepting the rules (`EVENT_CHAT_RULES`) to join. The host (the
  event's organiser's account, approved) joins without either and posts as
  the organiser's name. An event Sheltüh runs for an organiser without an
  account has no host: everyone in it needs a profile and a ticket, and
  admins moderate it. Admins read through the admin route, not as members.
  A member whose ticket goes (refunded, given away) can't post, and the next
  time they read the chat (`GET …/chat` or a poll) they're taken out of it,
  as a leave: the poll is a 404, the state `joinBlocked: "no_ticket"`.
- **Links** only from the host (`EVENT_CHAT_MEMBER_LINKS_ALLOWED`), found as
  first messages' are. `EVENT_CHAT_BLOCKED_WORDS` (empty until the owner
  fills it) refuses whole words, lookalikes folded.
- **Limits** per member: 10 messages a minute, 120 an hour, 30 joins an hour,
  600 reads per 10 minutes; per event 60 messages a minute (429 `busy`),
  which the host and admins skip (and don't use), so a busy chat can't
  drown out an announcement. The host's hides, shows and timeouts: 120 an
  hour together (`EVENT_CHAT_MODERATION_LIMIT`; admins unlimited). Refused
  sends use nothing; a retried send (the same `clientId`) is the first
  message back at 200.
- **Reports**: `POST /reports {chatMessageId, reason, details?}` with the
  member reasons, from someone who is or was in the chat. 3 different members
  (`EVENT_CHAT_AUTO_HIDE_REPORTERS`) hide it until an admin looks, counting
  only those still in the chat, in it since before the message was sent,
  not suspended and still holding a ticket, so accounts that join (or leave
  with a refund) to pile on hide nothing. Never the host's own messages:
  their reports stay open in the queue for an admin. The queue shows "Event
  chat message" with up to 5 messages either side by name. The author can't
  delete a message an admin or reports hid (`DELETE` leaves it, still 204)
  until an admin shows it again, so the evidence isn't destroyed under
  review; one the host hid they can.
- **Blocks**: `POST /blocks {chatMemberId}`. Blocks hide each one's messages
  from the other, both ways, here as everywhere, except in the host's own
  view of their event's chat: the host sees every member, so nobody can hide
  from its moderation by blocking them. Blocking the host by `chatMemberId`
  is refused (400 `cannot_block_host`). A suspended member's messages are
  hidden and they can't read (403).

**Ordering.** Each message gets the chat's next `seq` under the chat row's
lock, held to commit, so numbers have no gaps and are visible in order. A
poll (`GET …/messages?after=n&since=t`) is one statement: the read allowance,
the membership, the page and the removals since `t` (less
`EVENT_CHAT_REMOVALS_OVERLAP_SECONDS`, so a clock edge drops nothing); its
`nextAfter` is the chat's `last_seq` in that snapshot. Hidden and deleted
messages come back as ids in `removedSince` for 2 days: a `since` older than
that (or over 5 minutes ahead) is 400 `since_out_of_range`, and more than
500 (`EVENT_CHAT_REMOVALS_CAP`) is `reload: true` with none listed; either
way the client loads the newest page again. Clients poll at
`eventChatPollInterval` (3 s while busy, 8 s, 15 s idle; paused in the
background).

**Clients.** The website and the app share one feed, `lib/event-chat-feed.ts`
(no React; `mobile/shared-modules.json`): it polls one request at a time,
follows `hasMore`, drops removals (keeping on the host's screen what they hid
there), loads the newest page again on `reload: true` or
`since_out_of_range`, waits out a 429's Retry-After (a busy room's sends then
go by themselves), queues sends while offline or signed out, and treats a 404
as "read the state again". The server doesn't echo a send's `clientId`, so
when a poll brings back one of your messages before its send has answered,
the feed matches it to the unsent bubble by exact text, saved after the
bubble was made (its `seq` past the newest the screen had then), and drops
the bubble; the send's answer then merges by id. Identical words sent at the
same moment from another device can take that bubble's place (accepted). The
https-only linking of the host's text is `lib/text-links.ts`, also shared.

**Privacy.** Members appear as display names and a per-chat `chatMemberId`;
no user id, profile id or email. Every response is `private, no-store`. Only
the host and admins see hidden messages (marked). Every admin read is logged
(`event_chat_moderation_log` `admin_read`, and the server log) by ids, never
content. The member count shows only to members and the host, and only from
3 (`EVENT_CHAT_MEMBER_COUNT_THRESHOLD`). Deleting an account deletes its
messages; deleting a profile ends its memberships (and messages) except in
events they host; reports keep their copies.

### Accepted risks (event chat)

- **Blocks and the host.** In their own event's chat the host sees every
  member's messages whoever blocked whom, so a member can't hide from the
  chat's moderation; a member can't block the host by `chatMemberId`
  (`cannot_block_host`). Elsewhere blocks work as always, so a block made
  from a profile or a conversation (either way) still hides the host's
  messages, announcements included, from that member: their choice, or the
  host's. The host who blocked a member can time them out or hide their
  messages; admins see everything.
- **A timeout can be shed by deleting the profile.** The member row (and its
  `muted_until`) goes with the profile; a new profile can join again. The
  join allowance and a ticket are still needed, and the host can time them
  out again.
- **Polling, not realtime.** Up to the poll interval of delay; acceptable for
  slice 1 and cheap on the database (one indexed statement per poll).

## Member photos

Up to 6 photos on a member profile, beside the profile photo (owner
decisions, 12 Nov 2026; `lib/server/handlers/profile-photos.ts`,
`lib/server/avatar.ts` `encodeMemberPhoto`, `lib/member-photo-rules.ts`,
`lib/member-photos-flag.ts`,
`supabase/migrations/20261125000000_profile_photos.sql`). Members are
attendees with a Who's Going profile (18+, verified email), not organisers.

- **Off until the owner turns it on.** `NEXT_PUBLIC_MEMBER_PHOTOS=1`
  (`.env.example`) lets members upload; anything else (the default) and
  `POST /profiles/me/photos` is a 503, enforced by the server (after
  sign-in, before anything is read or used). Describing, deleting and seeing
  photos don't depend on it, so switching it off strands nothing. To go on
  only after the Terms and Privacy wording below is approved, and the open
  questions (a rule on photos of children; Online Safety Act advice) are
  settled.
- **Who sees them: exactly the profile photo's audience.** Every fetch
  re-runs `private.member_profile_visible` (verified-email viewer with a
  profile, neither suspended, no block either way, profile visible or their
  own), so a block, suspension or hidden profile applies at once; admins see
  any (moderation), each read logged by the admin's id and the opaque photo
  and profile ids. `GET /profiles/{profileId}` lists `photos` only past that
  check (the same statement); `GET /profiles/me` and
  `GET /admin/profiles/{profileId}` always list them. No public or signed
  URLs: like the profile photo, the browser fetches the bytes with the
  bearer token (`fetchAvatar` accepts these URLs) and shows a blob URL.
  Fetches share the profile photo's limit (`avatar_views`, 600 per 10
  minutes, 304s included). `private, no-cache`; the ETag is the photo id (a
  photo's bytes never change: a new photo is a new id); a 304 only once the
  gate has passed. Anything the caller may not see is the same 404, another
  member's photo id under this profile included.
- **Storage.** Postgres `bytea` in `private.profile_photos`, like profile
  photos (no Supabase Storage). Each photo is re-encoded on the server and
  the upload itself is never stored: the same decoder rules as profile
  photos (JPEG, PNG or WebP sniffed from the bytes, libvips' own loader
  confirmed from the header, first frame, at most 24 megapixels, EXIF
  orientation applied), any transparency flattened onto white, fitted inside
  1080 px (never enlarged) as raw sRGB pixels, then a WebP of at most 512 KB
  (the bound of a report's photo copy, `report_photos`) and a 320 px square
  thumbnail of at most 64 KB, each stepping its quality down (82 → 25; a
  noise-like image past that is scaled down a fifth at a time) until it
  fits. No metadata at all (no EXIF, GPS, camera, ICC or XMP). Uploads are
  read as a stream and cut off past 4 MB (under Vercel's 4.5 MB request
  limit); the browser is expected to downsize first (`prepareEventImage`,
  lib/image.ts: at most 1600 px, under 2 MB). Decoding shares the profile
  photos' and logos' slots (`AVATAR_ENCODE_CONCURRENCY`: 2 at once per
  instance, 8 waiting, then 503).
- **Adding one** (`POST /profiles/me/photos`, raw bytes), in this order so
  cheap refusals use nothing: verified email; the flag; one read of the
  caller's profile, suspension and photo count (403 suspended, 404 no
  profile, 409 `photos_full` at 6, before the allowance, the body or the
  decoder); the day's allowance (20 uploads per 24 hours, bucket
  `profile_photo_uploads`, 429); the capped body read (413) and sniff (400);
  the encode; then `private.add_profile_photo`, which re-checks the profile,
  suspension and count under the profile's lock. The same image again (a
  retried upload; the encoder is deterministic and the database keys each
  photo by its SHA-256) is a 200 with the photo already there, and nothing
  added. The cap is also a database rule (trigger `profile_photos_cap`).
- **Descriptions.** Optional, 1–100 characters, plain text on one line (runs
  of whitespace, line breaks included, become one space), no links, no
  control, invisible or text-direction characters (the bio's cleaning):
  `PATCH /profiles/me/photos/{photoId} {description}`; null or "" removes
  it. Used as the photo's alt text and caption.
- **Deleting.** `DELETE /profiles/me/photos/{photoId}`: signed in is enough
  (a suspended or unverified member can always remove their own), 204
  idempotent. Photos are deleted with the profile (`DELETE /profiles/me`)
  and with the account (cascade).
- **Not built yet** (later PRs): report copies of member photos and admin
  removal of one photo (PR 2: the flag must stay off until it has merged);
  the account and profile UI. No automated scanning (owner decision):
  reports and admin removal are the control.
- **Known follow-ups** (not built): a kill switch for serving (the flag only
  stops uploads); a platform-wide daily upload cap (today only per member);
  a separate, lower limit for full-size fetches (they share `avatar_views`
  with thumbnails and profile photos); `GET /profiles/me/photos/{photoId}`
  so a suspended member can still see their own photos (APP 12 access); and
  PR 4's moderation view must show the full image, not the thumbnail (thumbs
  are centre crops and can hide what was reported).

**Terms and Privacy Policy wording needed before the flag goes on** (owner
to approve): that a member may add up to 6 photos to their profile, seen
only by the members who can see the profile (never publicly), re-encoded
with all embedded information (camera details, location/GPS, date) removed;
that descriptions are shown with them; that they're deleted with the photo,
the profile or the account; what photos aren't allowed (and the rule on
photos of children, still open).

### Accepted risks (member photos)

- **No automated scanning** (owner decision). Harmful images are found by
  reports and removed by admins; until PR 2 ships report copies and admin
  removal of a single photo, the flag stays off.
- **A suspended member can't see their own photos.** The serving route runs
  the profile gate, which hides a suspended member's profile from everyone,
  themselves included (unlike the profile photo, which has `GET
  /profiles/me/avatar`). They can still list (`GET /profiles/me`) and
  delete them.
- **A retry at the 6th photo is a 409.** The count is checked before the
  upload is decoded (so a full set uses no allowance), so a retried upload
  of the photo that made 6 is `photos_full`, not the 200 a retry gets below
  6. The photo is there: `GET /profiles/me` shows it.
- **Images are decoded on the server.** As for profile photos: bounded (4
  MB, 24 megapixels, first frame, three sniffed formats, one decode per
  upload, shared slots, 20 a day, verified members only), and a libvips
  vulnerability would still be reachable; keep sharp updated.
- **A screenshot outlives a block.** As for profile photos.

## Usernames

An optional `@username` a member sets in settings (owner decisions, 19 Nov
2026; `lib/username.ts`, `lib/server/username-input.ts`,
`lib/server/handlers/usernames.ts`,
`supabase/migrations/20261201000100_member_usernames.sql`). Called
`username` in code and "Username" in the UI (the `*_handle` columns are
organisers' and members' socials).

- **Rules** (`parseUsername`, shared by the API and the settings form): 3–20
  of a–z 0–9 `_` `.`; starts and ends with a letter, digit or `_`; no `..`;
  at least one letter; at most 4 digits; no claim words (`CLAIM_WORDS` and
  `makesAClaim`, `lib/lookalikes.ts`, shared with organisers' own words) as
  words, nor a claim or staff word (`STAFF_WORDS`: admin, administrator,
  moderator, support, official, helpdesk, security, staff, verified,
  sheltuh) run together at either end ("verifiedmia", "adminsupport",
  "support.team"; inside a longer word is fine: "badminton", and so,
  accepted, is the odd innocent prefix: "staffordshire" is refused); no
  "sheltuh" or "sheltueh" anywhere in the key; none of `RESERVED_USERNAMES`
  (every top-level page and API segment, and Sheltüh's own roles and
  mailboxes). The reserved and claim checks also try the name with leading
  and trailing digits, dots and underscores dropped ("2admin", "support_1",
  "verified1"), and these brand checks (not uniqueness) read 5/3/4/7 as
  s/e/a/t (`brandKey`: "5upport", "shel7uh"; and whole claim words too,
  "mia_v3rified_au", folded on the username path only, so organisers' own
  words keep their rule). The API also refuses anything
  that reads as a web address (`containsLink`, plus any part after a dot
  that's a TLD from `lib/contact-detail.ts`'s list or .ee/.gy: "mia.com",
  "www.mia", "is.gd", "mia.co.uk"). Input is normalised first: NFKC,
  trimmed, one leading `@` dropped, lower case ("@Latte" is `latte`). The
  database's floor is `member_username_ok` (the structural part, and the
  Sheltüh brand check), checked by a trigger on any name new to the row.
- **One name per lookalike key.** `member_username_key`: `.` and `_` dropped,
  then i/1 → l, 0 → o, rn → m (the ASCII part of `skeleton()`;
  `usernameKey` in `lib/username.ts` is the same, pinned by
  `tests/server/usernames.test.ts`). "1atte", "lat.te", "la_tte" and
  "latte" are one name. Live names and holds share the table's primary key,
  so the key decides every race.
- **Optional, from settings only.** Suggestions (`suggestUsername`) come from
  the display name only, never the email: accents dropped, every run of
  anything else one `_` ("Mia T." → `mia_t`, "Zoë" → `zoe`; nothing for an
  emoji-only name).
- **Changes.** At most one per 30 days, counted from the latest claim. The
  exception is a typo window: within 24 hours of a member's first ever claim
  they may change it any number of times. A re-spelling of the same key
  ("lat.te" for "latte") is a change. Clearing (`DELETE /me/username`)
  never resets the clock; an admin removal restarts it and closes the typo
  window, so the member waits 30 days for another. `GET /me` sends
  `usernameChangeableAt` while a change has to wait; a refused change is a
  429 `username_change_too_soon` with `changeableAt` and Retry-After.
- **Holds.** Every released name (changed, cleared, removed by an admin, or
  its account deleted: the FK's `on delete set null`) is held for 30 days
  from everyone, its previous owner included, typo-window changes included.
  A held name gets exactly the same 409 `username_taken` and the same
  `available: false` as a live one. A live name never passes straight to
  another account (the hold trigger refuses it).
- **Who sees it.** The member (`GET /me`), and, exactly where their
  `profileId` is sent: their member profile for those allowed to open it
  (`member_profile_visible`: verified, with a profile, neither suspended,
  no block either way, the profile visible) and their entry on Who's Going
  lists (only when the profile is visible; blocked and suspended members
  aren't listed at all). Never for a hidden profile: a stable username would
  link a hidden member across events, which the per-event `attendeeId`
  exists to prevent. Admins see it with the profile. It's never in a URL,
  no endpoint looks a member up by username, and none resolves one.
- **Lookups.** `PUT /me/username` and `POST /me/username/check` share one
  allowance per member, taken before the lookup (30 per 10 minutes, 100 per
  24 hours; 429). `PUT` also takes one of its own (`username_changes`, 10
  per 24 hours; 429) before the claim, which bounds how many names one
  account can put on hold from its typo window. The check is a POST so the name stays out of URLs and
  access logs; the API never logs a name.
- **Races** (`claim_member_username`). Locks in one order: the account
  (`auth.users`, key share, so a deletion, which locks it first and then
  cascades, waits rather than deadlocks), the profile (admin removal only:
  the account is locked before it), the member's clock row (one member's
  saves run one at a time), then the name rows in key order (two members
  swapping names: both `taken`, no deadlock). `purge_social_data` deletes
  clock rows before name rows for the same reason. Locking `auth.users`
  rows needs the UPDATE privilege on it for the app's database role
  (`docs/DEPLOYMENT.md`, migration 59). The new name is inserted with `on
  conflict (username_key) do update … where` it's an expired hold, so
  concurrent claims of one name (or its lookalikes) leave exactly one
  winner; a failed claim's release of the old name rolls back with it.
- **Suspension.** A suspended member can't claim (403) or check (403), and
  can always clear. Their username, like their profile, is shown nowhere
  while suspended.
- **Moderation.** A profile report copies the username with the rest
  (`user_reports.reported_username`), so a quick change afterwards doesn't
  lose the evidence; the report screen shows that copy and the member's
  current username. Admins remove a username like a bio
  (`POST /admin/profiles/{profileId}/remove-content {fields: ["username"]}`):
  held, logged in `profile_moderation_log` (never the name), clock
  restarted. A member without a profile has no admin route: see
  `docs/supabase-setup.md`, "Release a username".
- **Retention.** The username lives as long as the account (deleting the
  Who's Going profile leaves it); deleting the account turns it into a
  30-day hold and deletes the clock. `purge_social_data` deletes holds once
  they've run out, and clock rows that never completed a claim. A completed
  claim's clock row (two timestamps) is kept for the account's life, so the
  typo window is only ever the first claim's.

**Privacy Policy wording needed before go-live** (owner to approve): that a
member can choose a username, shown to other signed-in members on their
member profile and next to their name on Who's Going while their profile is
visible; that a changed, cleared or removed username, and the username of a
deleted account, is kept for 30 days (held so nobody else can take it at
once); that a report about a member's profile keeps a copy of their username
with the rest of the reported content; and that Sheltüh staff may remove a
username and keep a record of the removal (not the name) for up to 2 years.

### Accepted risks (usernames)

- **Squatting.** One verified account holds one name at a time, but the
  typo window lets an account, once in its life, release (and so hold for
  30 days) up to 18 names. Every save takes one of 10 `username_changes` a
  day, a save refused as taken included, and that day's window starts at the
  first save, which can be before the first claim; so the typo window can
  span two windows: 8 changes, then 10 more after the reset. Without an early
  refusal the cap is 9. After that it's one change per 30 days, so one more
  hold a month.
  Many verified accounts can still claim many names. Reserved, claim and
  staff words cover Sheltüh's own; anything else is first come, with admin
  removal (and freeing a hold early, `docs/supabase-setup.md`) as the
  control.
- **Enumeration, limited.** Whether a name is taken can be probed (that's
  what the check is for): 30 per 10 minutes and 100 a day per verified
  member, and the answer never says whose it is or whether it's held.
- **Lookalikes beyond the key.** The uniqueness key folds only i/1/l, 0/o,
  rn/m, dots and underscores; "vv" for "w", or "m4ya" for "maya", are
  different names (the 5/3/4/7 folds apply to the brand, claim and reserved
  checks only).

## Favourites

A signed-in member's private list (`lib/server/handlers/favourites.ts`).
No verified email is needed: nothing here involves anyone else.

- Only a published event can be favourited (404 otherwise). Unpublishing
  keeps the row but hides it from the list and the ids; publishing again
  brings it back. Past events stay listed.
- At most 500 visible favourites per account (409, which on this route means
  only that). Favourites of unpublished events are hidden and don't count:
  the member can't see them to remove them. If hidden ones are published
  again, an account can briefly hold more than 500; `GET /favourites/ids`
  returns the newest 500, and further adds are refused until it's back
  under. `PUT` and `DELETE` are idempotent. `DELETE` always
  removes an existing favourite, whatever state its event is in; without
  one, it's a 404 unless the event is published, so it can't be used to
  probe for unpublished events.
- Nobody else sees favourites, and there's no public count. Every response
  is `private, no-store`. Deleting the account or the event deletes them.
- Favourites are **counted only as an aggregate input to the trending
  score** (owner decision, 21 Oct 2026): how many favourites an event gained
  each day goes into its score with views, opt-ins and orders, and only the
  final score is kept. No per-event or per-person favourite count is stored,
  shown or exported, to the public, organisers or admins (see "Trending").

## Organiser analytics

Stages A (page views and sales) and B (tracking links), in
`lib/server/handlers/analytics.ts`, `event-views.ts` and `tracking-links.ts`.

**Admin access.** `GET /api/admin/events/{id}/analytics` (and `.csv`) return
any event's report, unchanged (`requireAdmin`, 404 for an unknown event,
`private, no-store`). The page is `/admin/events/{id}/analytics`
(`EventAnalytics scope="admin"`): read-only, so no tracking-link management
(the tracking-link API stays organiser-only; admins see each link's numbers).

**Privacy first.** Page views are aggregate daily counters
(`event_view_counts`): event, Melbourne day, a source bucket and, for
tracking links, the code. No cookie, IP address, user id, email, user agent
or referrer URL is stored, so there are no unique-visitor counts. The browser
buckets the referrer itself and sends only `{source, code}`.

**Counting a view** (`POST /api/events/{id}/view`, public): 204 whether or
not it was counted, 404 only for an event that isn't published. Not counted:
obvious bots, link previews, HTTP libraries and prefetches (user agent and
`Sec-Purpose`/`Purpose` headers, checked and never stored), anything but a
JSON body (`Content-Type: application/json`, so a cross-site form post or
`navigator.sendBeacon`'s `text/plain` never counts), a `Sec-Fetch-Site`
other than `same-origin` when the browser sends one (the app's own beacon is
a same-origin `fetch` with `keepalive`, `lib/api/analytics.ts`), bodies over
1 KB, and anything past the event's cap of 300 views a minute
(`take_event_rate_limit`, keyed on the event, not on anyone). A day on which
the cap was reached is flagged `viewsUnreliable` in reports (on the day, the
range's totals, and in the overview the event and the organiser's totals),
with no conversion rate for the range or its tracking links, and the CSV
names those days. The cap bounds
how fast anyone can inflate an event's views; it doesn't stop a determined
faker below it (accepted: numbers are indicative, and nothing is paid on
them). Sources: `direct`, `search`, `instagram`, `facebook`, `x`, `tiktok`,
`email`, `eventbrite`, `other`, and `tracking` (set by the server, only for
one of the event's codes).

**Ticket-link clicks** (external events, `POST /api/events/{id}/outbound`,
public): the "Buy tickets" link's click beacon, counted exactly like a
view (same bot, prefetch, `Content-Type` and `Sec-Fetch-Site` rules; 204
whether counted or not, 404 only for an event that isn't a published external
one) into `event_outbound_clicks`, with its own cap of 300 a minute per event
(`OUTBOUND_RATE_LIMIT`). The body is never read: a declared `Content-Length`
over 1 KB isn't counted. A capped day is flagged (`unreliable`). The event
report has `outboundClicks` (`{total, unreliable, byDay[{date, clicks,
unreliable}], previous?}`; null for a Sheltüh-ticketed event) and
`event.ticketingMode`; the overview has each external event's
`outboundClicks` (`{total, unreliable, previous?}`) and `ticketingMode`, and
the organiser-wide `outboundClicks` (null with no external event). The CSVs
add a "Ticket link clicks" section for external events only. Sales of
external events happen elsewhere: their sales figures are zero.

**Tracking links**: up to 20 per event, each a server-made code shared as
`/events/{slug}?ref={code}`. A view or checkout carrying the code is counted
under it. Deleting a link keeps its numbers (shown without a label); the URL
still opens the event, but nothing more is counted under it. An event's QR code
uses one of the 20, labelled "QR code" (see "Event QR codes"). They're at the
end of the event's Insights page; the event's More menu links straight there
(`…/analytics#links`), for a draft too, whose Insights tab is off.

**Sales** come from `paid` orders only (free orders are A$0 paid orders;
pending, failed, refunded and refund-pending ones are left out), counted on
the Melbourne day the order was placed. Money is integer cents from the
orders' own snapshots: gross is `total_cents` less `support_cents` (what
buyers paid for the event: Support Sheltüh is the platform's), fees is
`application_fee_cents` (the platform's booking fee, whoever paid it), net
is gross − fees (what Stripe pays the organiser; Stripe's processing fee is
the platform's). Only the per-ticket-type split is re-derived, with
`lib/fees.ts`, and then reconciled to the snapshots so the rows always add
up to the totals, even if the fee rules change. Conversion is orders ÷ views
(null with no views, or when part of the range is before views were counted).

**Access**: approved organisers, own events only. Another organiser's event
is a 404; admins get nothing extra (no organiser of their own is a 403).
Every response, CSVs included, is `private, no-store`.

**Ranges**: inclusive Melbourne dates, at most 731 days (400 otherwise).
Defaults: an event's whole life (from its creation, capped), or the last 30
days for the overview. `compare=prevPeriod` adds the period of the same
length just before.

**CSV exports** contain no buyer data (the buyer's name and email are only in the Orders view and its own export, see "Organiser orders"). Every cell is quoted; text starting
with `= + - @`, a tab or a carriage return (after any leading whitespace) gets
a leading `'` so spreadsheets don't run it as a formula; money is decimal
dollars; the file starts with a UTF-8 BOM for Excel.

**Followers**: the overview's `followerCount` is the exact number of members
following the organiser now (the public profile only shows it from 10).

**Attendance**: the event report's `attendance` compares tickets checked in
at the door with tickets sold (tickets of `paid` orders, all-time rather than
for the range, per ticket type). It's null until a ticket is sold. A ticket
whose order is refunded after it was checked in drops out of both counts.

**Retention**: view counters and cap markers are deleted after 25 months (`purge_analytics`),
and reports never claim views from before then were counted. Check-in times
and the check-in log go 25 months after the event ends (so attendance then
reads 0). Orders (and so their `tracking_code`) are kept as financial records.

### Accepted risks (analytics)

- **A flood can still cost an event its view counts.** The per-event cap is
  shared by everyone viewing that event, so a client sending more than 300
  views a minute uses it up and real views in that minute aren't counted.
  This is now visible (the day is flagged `viewsUnreliable` and has no
  conversion rate) but not prevented: preventing it would mean telling
  visitors apart (IP addresses or cookies), which the no-identifier design
  rules out. Nothing is paid on view numbers. Revisit if organisers rely on
  them commercially (e.g. promoted listings priced on views).
- `Sec-Fetch-Site` and `Content-Type` stop other websites making visitors'
  browsers count views. They don't stop a script outside a browser, which
  can send any headers: the cap bounds that.

**Later stages (not built):**

- Attendee registrations with geography: needs a privacy review; at most a
  suburb or postcode, from Stripe Checkout.
- Unique visitors: deliberately impossible under the no-cookie, no-IP model.
- Orders by referrer source: orders only carry a tracking code, not the
  view's source bucket.

Booking fee: 6% of face value + A$0.50 per paid ticket (`lib/fees.ts`,
which the API and the UI both use; see "Booking fee"). It's either
buyer-paid or absorbed by the organiser, set per ticket type. Either way the
platform keeps it. The Fees figure sums each order's recorded
`application_fee_cents`, so a range spanning a fee change mixes both rates.

## Pro plan

(`supabase/migrations/20261229000000_host_plans.sql`,
`lib/server/host-plan.ts`, `lib/server/pro-billing.ts`,
`lib/server/handlers/host-plan.ts`, `lib/server/handlers/insights.ts`,
`lib/api/pro.ts`.) A host is on Free unless an admin gave them Pro or they
pay for it. Nothing that was free depends on the plan: Pro only adds reports.
The ticket fee is the same on every plan (`lib/fees.ts`).

**The check.** `getHostPlan` reads the two private tables; `requirePro`
throws 402 with `code: "pro_required"`. A host has Pro while:

- free access is running (up to the end of its last day in Melbourne), or
- the copy of their subscription says `active` or `trialing` (a cancelled
  one stays `active` in Stripe until the day it was paid to), and it isn't
  more than 3 days past its renewal, or 1 day past a cancelled one's last
  day: later than that Stripe's event was lost, and it reads as `ended`, or
- it says `past_due`, for `PRO_GRACE_DAYS` (14) from when we first saw it.

Any other status, one we don't know included, is Free. Pro is offered
(`billing.available`) to any approved host who doesn't have it, whatever the
copy says: checkout asks Stripe before refusing. Suspended hosts get
none of the reports (`requireApprovedOrganiser`) but keep the plan and portal
routes, so they can cancel. Suspending doesn't cancel a subscription.

**Free access** (`POST /admin/organisers/{id}/pro` and `…/pro/end`): a last
day (today to two years on) and a reason, both on the organiser's log as
"Free Pro access". Only for approved organisers; ending works at any status.
Giving it, and suspending a host, closes the checkout pages they have open.

**Limits.** An account can load 60 of these reports a minute, and 120 of the
free analytics (`REPORT_LIMITS`, `lib/server/report-limit.ts`): 429 with
`Retry-After`, taken after every other refusal. One report runs two queries at
a time, so it never holds the whole pool.

**The reports** (`GET /organisers/me/events/{id}/insights` and
`…/insights/compare`) are counts and times, never a buyer. Sales are defined
as in "Organiser analytics": `paid` orders by when they were placed, tickets
in people, money less partial refunds.

- *Sales pace*: running totals by days before the event, in its own time
  zone, beside the host's 5 newest earlier events that are over, still
  published and sold here. `atThisPoint` compares at exactly the same
  distance, in time that passes; it's null for an event that wasn't live yet
  that far ahead. `usual` needs 3 earlier events of 30 or more tickets that
  were.
- *When tickets sell*: by hour and weekday in the event's zone. `enough` from
  100 orders.
- *Arrivals*: check-ins by quarter hour, with `door` (`lib/door-scans.ts`)
  saying whether tickets were scanned at all. `enough` from 50 scanned.
  Check-in times go 25 months after the event.
- *Ticket releases*: when each type first went on sale, its first and last
  sale, and when it first sold out. A type that was waiting when the event
  went live opened when the one above sold out, or when it was stopped waiting
  (the logged edits: a lock change or an admin's), whichever came first. What
  wasn't recorded is `unknown` or null, never guessed: the order of types
  changed, a change wasn't logged, or the event was taken down and published
  again with no sale before. `sold_out_at` more than 25 hours after the last
  order is the back-fill's time, not the sell-out's, unless a logged edit cut
  the quantity at that moment.
- *Side by side*: each event's whole life, through the same `totals()` as its
  own analytics. No conversion rate unless views were counted all along.

Below the minimums (`INSIGHT_MINIMUMS`) the counts are still sent, and the
screen should draw no conclusion from them.

**The screens** (`components/analytics/pro/`, `components/pro/`,
`components/admin/OrganiserProAccess.tsx`; the sums and wording:
`lib/insights.ts`). They read the plan through `useHostPlan`
(`lib/auth/useHostPlan.ts`), one shared answer per account. Until it says the
host has Pro, can buy it or has a subscription to manage, every page is
exactly as it was, loading and failures included, and no report is asked
for: `tests/ProHidden.test.tsx` compares the markup, and anything new about
Pro should be added to it.

- The four reports are at the bottom of an event's own analytics; side by
  side is `/dashboard/analytics/compare`, linked from the overview. An
  admin's view of someone's analytics has neither.
- `/dashboard/pro` is the host's plan. With nothing to show it's the "not
  here" page. Back from paying it asks for up to half a minute whether
  Stripe has told us, and never offers Pro again meanwhile. A host who isn't
  approved gets a link to it in place of their dashboard if they've ever
  subscribed.
- While Pro is on sale, a host without it sees one line where the reports
  would be, in the event report and the overview. Nowhere else.

**Billing is off** unless `PRO_BILLING=1` and `STRIPE_PRO_PRICE_ID` are both
set (`proBillingFromEnv`). Off, `plan/checkout` is a 404 `billing_off`. It's a
subscription on the platform's own account, bought on Stripe's Checkout page
and managed on Stripe's customer portal; no connected account is involved.
Before each checkout the Stripe price must be active, A$, monthly and
exactly `PRO_PRICE_CENTS` (`lib/plans.ts`, what `/pricing` shows), or nothing
is sold. The customer is recorded before the checkout opens, existing
subscriptions are read from Stripe first, and an open page is reused, so a
host isn't sold two. If it happens anyway the admins are emailed. A page
stays open an hour at most, and one at another price is closed. Opening the
customer portal reads the subscription again too.

**The webhook** (the same endpoint). `customer.subscription.created`,
`.updated` and `.deleted` only say it's time to look: `syncHostPlan` reads the
customer's subscriptions from Stripe and saves the one that counts, so events
may repeat or arrive in any order. Overlapping reads are numbered
(`sync_started`), and an older one never overwrites a newer (`sync_applied`).
If Stripe can't be read it answers 500 and the event comes again. A customer
deleted in Stripe has no subscription, and the next checkout makes a new one.
This runs
whether or not billing is on. Subscription checkouts (`mode: "subscription"`)
are never looked up as orders; a refund or payment intent that no order has
is ignored, as before; a dispute of a Pro payment is emailed as one, not as
an order that can't be found.

**Order of release.** Before the migration every host is on Free, the reports
are 402, giving free access is 503 `pro_unavailable`, and nothing can be
sold (`hostPlansMissing`). An app without this code never reads the tables.
Turning billing on: `docs/DEPLOYMENT.md`, "Selling Pro".

### Accepted limits (Pro plan)

- Access follows the last state read from Stripe; there's no timed check. If
  its events stop arriving, a host whose subscription ended early (refunded
  and cancelled at once, say) keeps Pro until 3 days past the renewal they
  had paid to, and one whose subscription renewed loses it then, until they
  open checkout or the billing page or the next event comes. The admins are
  emailed (once a day at most) when that host next opens the plan page or a
  report.
- Suspending a host doesn't cancel their subscription.
- A renewal's receipt and failed payment emails are Stripe's own (Dashboard
  settings). The app sends none.
- Free access and a subscription can overlap if the free access is given
  second; it doesn't pause what they pay.

## Event QR codes

A published event's poster code: `/dashboard/events/{id}/qr`
(`components/dashboard/EventQrCode.tsx`), reached from the Events tab's
card menu ("QR code", after "View public page": `organiserEventActions` in
`lib/organiser-events.ts`) and the event's own page (a "QR code" button
beside Analytics, published only). Approved organisers, own events only
(`AnalyticsGate`, `getMyEvent`: anyone else's is the API's 404, shown as
"Event not found"). In demo mode the gate says accounts aren't configured
and nothing calls the API.

- **What it opens.** The event's "QR code" tracking link
  (`ensureQrTrackingLink` in `lib/api/analytics.ts`): the existing one
  (label compared ignoring case, as the API does), else a new one. Any 409
  reads the list again first (another tab may have made it, taking the
  label or the 20th place) and uses the QR link if it's there; otherwise a
  label 409 is an error and a cap 409 means the code opens the plain
  `/events/{slug}` on `NEXT_PUBLIC_SITE_URL` (or the page's origin), with a
  notice that it isn't tracked. It's only ever called for a published event,
  so a draft never gets a link. That check is the page's only: the
  tracking-link API makes a link for any of the organiser's own events
  (accepted: it's their event, and a draft's link counts nothing until the
  page is public). The load (`components/dashboard/useEventQr.ts`) uses
  `useAccountToken` and is shared only per account and event, so one
  account never sees another's after a switch. Deleting the "QR code" link stops the
  printed code counting (it still opens the event), and the next visit
  makes a new link, so a different code: the page warns about this.
  Analytics counts the page views a code brings, not scans.
- **The symbol** (`lib/link-qr.ts`): plain, no centre ü (owner decision, 26
  Nov 2026; the ü stays a ticket's mark, `docs/design/ticket-email.md`
  §12 Q4). Byte mode at level Q, raised to H where the size allows, capped
  at version 10 (a longer URL gets no code). A tracked URL is version 6 for a
  typical slug and version 9 for the longest (87 characters). Only http(s)
  URLs are encoded. `tests/link-qr-decode.test.tsx` decodes every rendering
  with ZXing.
- **Downloads**, all made in the browser (no route, no server code, no
  migration: the browser can't save a Bearer-protected file through a link,
  and `public/sw.js` caches image URLs for a week): an SVG (`linkQrSvg`: the
  white plate with the 4-module quiet zone and one black path, nothing
  else: no text or metadata) and a PNG about 2000 px square
  (`lib/link-qr-png.ts`, whole-pixel modules on a canvas), both saved with
  `saveBlob` as `sheltuh-{slug}-qr.svg|png`.
- **The printable sign** (`/dashboard/events/{id}/qr/sign`,
  `components/dashboard/EventQrSignPage.tsx` and `EventQrSign.tsx`, words in
  `lib/qr-sign.ts`): an HTML page printed by the browser ("Print or save as
  PDF"), A4 or A5 portrait. The title (the event page's display face), the
  date and time in the event's own zone as the event page says them
  (`formatEventPageWhen`, `formatTimeZoneLabel`), the venue and suburb, the
  code as vector SVG (its black area up to about 118mm on A4, 83mm on A5),
  "Scan for tickets" (paid Sheltüh tickets) or "Scan to see the event" (free,
  or ticketed elsewhere), the short address, and the wordmark at the foot.
  The page repeats the details as text above the preview, for proofreading
  on a phone.
  Black on white in every theme. Sized in container units (`.qr-sign` in
  `app/globals.css`), so the preview is the printed page; printing shows the
  sheet alone (`[data-print-sheet]`: everything else is `display: none`) at
  the paper's size with no margin (`SIGN_PAGE_CSS`, a constant). The title
  and venue are React text, never markup. A browser that ignores `@page
  size` prints on whatever paper its dialog has chosen.
- **Slugs are permanent**, which is what keeps printed codes working: a slug
  is chosen once, on create (`withUniqueSlug` in
  `lib/server/handlers/events.ts`), and no edit (the organiser's or an
  admin's) writes it; `tests/server/admin-authoring.test.ts` checks an
  admin's retitle keeps it. Changing that would need redirects from old
  slugs first.

## Organiser orders

The organiser sees the name and email of the people who bought tickets to
their event, for 12 months after it ends. Owner decision, 5 Nov 2026 ("names
and emails"; before it, organisers saw aggregates only). The buyer is told at
checkout and the privacy policy says so (`app/privacy`, to be approved by the
owner). `supabase/migrations/20261122000000_order_buyer_details.sql`,
`lib/server/handlers/event-orders.ts`, `lib/server/orders-report.ts`,
`lib/server/order-input.ts` (`parseBuyerName`), `lib/api/types.ts`
(`EventOrders`, `EventOrderRow`, `EventOrderHolder`, `CheckoutBuyerDetails`).
The same goes for the people tickets were sent to ("Tickets sent on", below;
the owner's decision for ticket transfers: the organiser sees the new holder's
name and email under the buyers' rules).

- **What is collected.** The checkout asks for "Your name" (`buyerName`, every
  checkout, paid or free, general admission or seated) and shows the notice
  "Your name and email are shared with the organiser of this event."
  beside it. The API takes the name as optional for one release (older clients
  omit it: those orders are listed with no details); the UI requires it. The
  email is the one the buyer typed (free orders, and an optional prefill for
  paid ones) or, for a guest's paid order, the one Stripe's form collected,
  with a second notice above that form (`/checkout/pay`). A name is stored with
  `details_notice_at`, which the database sets: proof the notice was shown.
  Orders made before this release have neither, and are never shared (no
  backfill).
- **Who sees it.** `GET /organisers/me/events/{eventId}/orders`,
  `POST …/orders/search` and `…/orders.csv`, through `requireEventOperator` (`handlers/organiser-guard.ts`,
  shared with check-in): the event's approved owner organiser, or an admin
  for a platform-managed organiser's event (the admin screen is
  `/admin/events/{eventId}/orders`, the organiser's view with `scope="admin"`,
  linked from the admin edit page for a published, Sheltüh-ticketed,
  platform-managed event; for any other event it says only the organiser can
  see the buyers); anyone
  else's event, a missing one or a malformed id is 404, a user with no
  approved organiser (a suspended one included) 403, signed out 401. Every
  response is `private, no-store`. Nothing about a buyer is logged.
- **The buyer themselves.** Their own ticket page (`GET
  /orders/by-session/{id}` and every answer that's its order:
  `ticketPageOrder`) carries `buyerName`, for the holder line on their
  tickets, only for a paid order and a request that controls it
  (`orderControl`: the paying browser's `x-order-access` token unless support
  has changed the order's email, or a signed-in account whose verified email
  is the order's), with two exceptions. Once support has changed the order's
  email (any `changed_by = 'admin'` entry in `private.order_email_changes`)
  no one gets it, the new address's account included: the order may now be
  someone else's, who mustn't see the original buyer's name (a buyer's own
  change keeps it). And the paying browser loses it once the event has ended
  (the same test as `withOrderEmail`: the token outlives the event on a
  device that may not stay the buyer's); the buyer's account keeps it, signed
  in on that browser too (`accountControl`).
  Read with the order's other facts in one primary-key query (`withBuyerName`
  through `orderFacts`, handed to `orderControl`, so control is only worked
  out for an order that may show a name, and the row is read once), never
  through `CUSTOMER_ORDER_SELECT`, so the order's link alone, the wallet
  passes (`lookupCustomerOrder`) and a recipient's views (`TicketOffer`,
  `ReceivedTicket`) never have it. Once the withdrawal runbook clears the
  name, no one sees it.
- **Which orders.** Paid ones (a free order is a paid A$0 order), and refunded
  ones that had tickets issued. Pending, failed and oversold orders, orders
  refunded before any ticket was issued, and a guest's unconfirmed bookings are
  not listed. Newest first (`created_at`, `id`), `limit` 20 (at most 50) and a
  cursor like every list; `total` counts the orders matching `q`.
- **Which details.** An order's name and email are returned only if it has
  `details_notice_at` **and** `now() < events.ends_at + 12 months`
  (`detailsVisibleUntil`, computed in UTC by the database); otherwise both are
  null, and the row stays (reference, time, tickets, amounts, status). The
  search can't find what is hidden: a hidden name or email never matches `q`.
  The short reference (`#A1B2C3D4`, `orderReference`) is the only order id: the
  `ord_…` id is the buyer's credential (it opens their tickets), so it is
  never selected into the response, the CSV or a log, and tests check that
  neither contains it.
- **Row.** `reference`, `placedAt`, `status` (`paid` or `refunded`; a part
  refund stays `paid` with `refundedCents` above 0), `buyerName`,
  `buyerEmail`, `tickets` (`{ticketTypeName, quantity}` from the order's priced
  snapshot), `paidCents` (what the buyer paid less Support Sheltüh, which is
  the platform's; 0 for a free order), `refundedCents` and `holders` (below).
- **Tickets sent on** (`holders`, `EventOrderHolder`; "Ticket transfers"):
  one entry per ticket of the order that someone accepted, for its *current*
  holding (`status = 'accepted'` and not `superseded_at`), in ticket number
  order: `ticketNumber` (the ticket's place in its order by type then code,
  the number on the buyer's ticket page and email), `ticketTypeName`,
  `holderName` (the name they confirmed), `holderEmail` (the verified email of
  the account that accepted: `accepted_email`, never the address the sender
  typed) and `transferredAt`. Name and email are shown only when the holder
  was shown the organiser notice at accept (`holder_notice_at`, which the
  database stamps), support hasn't withdrawn them (`holder_details_withdrawn_at`,
  `docs/supabase-setup.md`), and within the same 12 months as the buyer's;
  otherwise both are null and the entry stays (so the order still says a
  ticket was sent). The holder's own notice is what counts: on an order made
  before buyer names the buyer stays hidden and the holder is shown. Pending,
  declined, cancelled and expired offers are never shown, nor anything the
  sender typed, nor a ticket code (the original or the holder's). Refunded
  orders keep their holders (a refund voids them: the organiser and support
  see who had them). Read per listed order through `ticket_transfers_order_idx`
  (the ticket's number by `tickets_order_idx`); no new index. The page shows
  them under the order's tickets as plain lines ("1 ticket sent to Sam Lee ·
  sam@… · Sent Thu 5 Nov"; hidden ones "1 ticket sent to someone else
  (details not shared) · Sent Thu 5 Nov"; the dots are hidden from screen
  readers, which hear commas), an interim line until the dashboard redesign draws its own
  "Transferred" pattern; `holders` is the shape it builds on. Check-in stays
  name-free.
- **Search.** `POST …/orders/search` with the JSON body `{q, cursor, limit}`
  (at most 2 KB): the text searched for is a buyer's name or email, so it is
  never in a URL (request logs, browser history); `GET …/orders?q=` is a 400.
  `q` (control characters removed, trimmed, at most 100
  characters) matches the shown name or email, case- and accent-insensitively
  (the same fold as the admin searches: NFKD, combining marks removed, lower
  case), a shown holder's name or email (the same fold; a hidden holder is
  never found by what is hidden), or the short reference (with or without `#`). `%`, `_` and `\` match
  literally. It scans one event's orders through `orders_event_idx` (no index
  can serve a substring of a folded expression); an event's orders are bounded
  by its sales.
- **Limits and audit.** Reads (list, search, and the start of an export): 240
  per 10 minutes per account (`take_rate_limit` bucket `event_orders`), then
  429 `code: "rate_limited"`. Exports: 10 an hour per account
  (`order_exports`, inside `record_order_export`). A **daily budget of 25,000
  rows of buyer details per account per event per UTC day**, shared by the
  list, the search and the export (`EVENT_ORDERS_LIMITS.dailyRows`; sized so
  one full 20,000-row export fits with 5,000 rows of paging to spare): each
  page adds the rows it returns plus the holders it shows (hidden ones don't
  count; a search at least 1, even with an empty page, since its `total`
  says how many orders match), each export its orders plus their shown
  holders, to
  `private.order_detail_views` in one atomic upsert
  (`take_order_detail_budget`) before anything is returned. Past it: 429
  `code: "daily_limit"` and nothing served. If the count can't be recorded the
  request is a 500 and serves nothing (fail closed, as for the export log). So
  reading names page by page leaves the same kind of record as exporting them
  (who, which event, which day, how many rows; no buyer data), and can't get
  round the export's limits.
- **The CSV** (`orders.csv`): every listed order (no search), newest
  first: Reference, Placed (in the event's zone), Name, Email, Tickets, Paid
  (A$), Refunded (A$), Status, Transferred to (the order's holders in one
  cell, "Sam Lee <sam@…> · GA; (hidden) <hidden> · VIP"; still one line per
  order; the page's note beside "Export CSV" says "Includes people tickets
  were sent to." once sending is on), Promo code (the one the order used). Built with `toCsv` (every cell quoted; text
  starting with `= + - @`, a tab or a carriage return gets a leading `'`, so a
  buyer's "=HYPERLINK(…)" or an email starting with `+` is plain text; a BOM for
  Excel). The order of work: a cheap `count(*)` of the listed orders and of
  their shown holders (no details read); more than 20,000 orders is a 409
  before anything else (nothing logged or counted); then `record_order_export`
  takes the rate limit and the daily budget and writes the audit row
  (`private.order_detail_exports`: who, which event, how many rows of
  details, orders and shown holders together, when; no buyer data); only then
  are the rows read (at most as many orders, and shown holders, as were
  logged: a holder accepted between the count and the read is in the file
  without a name or email) and the file returned: an export that can't be logged is a
  500, not a file, and a refused one a 429 (`rate_limited` or `daily_limit`). The analytics CSVs stay aggregate-only, and
  check-in stays name-free.
- **After the organiser has them.** The notice tells buyers organisers may use
  their details only for the event (the page says so beside "Export CSV");
  what an organiser does with a file is theirs to answer for (the organiser
  agreement, still to be drafted, and the Spam Act: no marketing email
  without consent). Sheltüh cannot recall an exported file.
- **Withdrawing someone.** Deleting an account withdraws its confirmed
  email's details automatically (see "Account deletion"). Otherwise the
  person asks support, and an admin runs the one procedure for their address
  in `docs/supabase-setup.md` ("Withdrawing someone's details"):
  `private.withdraw_buyer_details`, which clears the name on every order
  bought with it (the order then reads like a pre-release one) and stamps
  every ticket accepted with it (`holder_details_withdrawn_at`, once; the
  entry stays without details), so a buyer who is also a holder elsewhere is
  hidden everywhere. `tests/server/event-orders.test.ts` runs the runbook's
  call and checks the list, the search and the CSV. This doesn't recall files
  already exported.
- **Accepted limits.** The name stays in `orders` after the 12 months (only
  hidden from the API; there is no purge yet, so the privacy policy's
  retention wording should match). An organiser's account that is compromised
  exposes its events' buyers (and holders): exports are rate-limited and
  logged, not prevented. An export with more than 5,000 shown holders on top
  of 20,000 orders passes the day's 25,000 rows and is refused (429
  `daily_limit`): far beyond any event's size today. A buyer's name is checked for links, "@" and invisible
  characters but not for rude words.

## Organiser dashboard summaries

The organiser dashboard's Overview and Events tab read two summaries of the
caller's own events (`lib/server/handlers/organiser-summary.ts`, routes
`app/api/organisers/me/overview/route.ts` and
`app/api/organisers/me/events/summary/route.ts`, client
`lib/api/organiser-summary.ts`, types `OrganiserOverview`,
`OrganiserEventSummaryPage` and friends in `lib/api/types.ts`). No migration:
they read existing tables through existing indexes.

The pages: the Overview is the dashboard's home, `/dashboard`
(`components/dashboard/overview/*`), and the events list is the Events tab,
`/dashboard/events`; the nav (`lib/organiser-nav.ts`) lists both. Both show
only what the summaries say: no stand-in numbers, and what they can't say
(Latte's unexplained "3", who follows) is left out. The Events tab's cards
keep what the old list said (Sheltüh's note, the next step, the paid-draft
payouts line); an event's other places (Orders, Analytics, Check-in) are on
its Manage page, which the card opens. `?filter=` in the address opens a
filter. Design: `docs/design/organiser-dashboard.md`.

- **Access.** `requireCaller`, then the caller's own approved organiser
  (`requireApprovedOrganiser`): signed out 401; a member, an applicant, a
  suspended organiser or an admin with no organiser of their own 403. The
  routes take no organiser or event id, so another organiser's events can't
  be named; the queries filter on the caller's `organiser_id` (and the gross
  query on both the event ids and the organiser). Every response, errors
  included, is `private, no-store`.
- **Rate limit.** The two reads share 60 a minute per account
  (`take_rate_limit` bucket `organiser_summary`, `ORGANISER_SUMMARY_LIMIT`),
  taken after the organiser check and before any summary query: room for a
  dashboard that refreshes and pages, while bounding how often one account
  makes the database walk all its events. Past it: 429 `code: "rate_limited"`
  with `Retry-After` 60.
- **No buyer data.** Counts and money only: no names, emails, order ids or
  references (tests check the JSON). Followers are a count of members who
  followed in the week and still follow, never who (as "Following
  organisers": organisers see counts only; showing who is owner question 34).
- **Stage** (`OrganiserEventStage`, derived in SQL, never stored): `live`
  (published, not ended; any external event), `sold_out` (published, not
  ended, Sheltüh-ticketed, every ticket type's `quantity_sold >=
  quantity_available`; a tier waiting for the one above isn't sold out, as
  the public `soldOut`), `ended` (published, `ends_at` passed), `in_review`
  (`pending_review`), `changes_needed` (`rejected`), `unpublished` (a draft
  with an `approved` log entry: live once, then taken down, as the
  dashboard's `ticketingLocked` reads it) and `draft`. Filters: `live` =
  live + sold out, `drafts` = draft + unpublished + in review + changes
  needed, `past` = ended; each event is in `all` and exactly one other.
  `rejectionReason` only on `changes_needed` and `unpublished`.
- **Numbers per event.** `ticketsSold` and `capacity` are the ticket types'
  own counters (`quantity_sold`, `quantity_available`, in people), the same
  numbers as `EventRecord.ticketsSold`; a full refund gives tickets back.
  `grossCents` is the analytics gross over the event's whole life: every
  `paid` order's `total_cents − support_cents` (refunded, refund-pending,
  pending and failed orders left out), and `netCents` that less the orders'
  `application_fee_cents` (the organiser's expected share before refunds and
  disputes, as analytics' net), in one
  grouped read for the page's events (`orders_event_paid_created_idx`). Which
  of the two the cards show is owner question 39 (built: gross, as drawn and
  as the analytics pages label it). Like analytics, neither subtracts a
  partial refund (`amount_refunded_cents` on a still-`paid` order) or flags a
  disputed payment: owner question 45. `free`: Sheltüh-ticketed with ticket
  types all priced 0, or external with `externalFree`. External events have
  no Sheltüh sales: 0 tickets, capacity and gross.
- **Attendance** (Events tab only, Sheltüh-ticketed events only:
  `attendance?: { tickets, checkedIn, transfers }`, `ATTENDANCE_SQL`, one
  read for the page's events alongside the gross one). `tickets`: ticket
  codes of `paid` orders (a group ticket is one code, unlike `ticketsSold`,
  which counts people); `checkedIn`: those with `checked_in_at` set (the
  check-in screen's own rule, `ticketTypeCounts`); `transfers`: accepted
  `private.ticket_transfers` on paid orders. Counts only. Absent on external
  events and on the Overview. Indexes: `tickets_event_type_idx`,
  `ticket_transfers_event_idx` (tests/server/organiser-summary.test.ts "query
  plans").
- **The Overview.** `thisWeek` is the last 7 Melbourne days (today
  included): `ticketsSold`, `views` and `viewsUnreliable` from the analytics
  overview's own period query (`organiserPeriod`, so they equal
  `GET …/analytics/overview?from=today−6&to=today`), `viewsComplete` (false
  while part of the week is before view counting began) and `newFollowers`
  (`organiser_follows.created_at` in those days, `organiser_follows_organiser_idx`).
  `highlight` (the banner): the soonest `live` Sheltüh-ticketed event that
  hasn't started, has tickets left and has sold at least one; null otherwise.
  `upcoming`: the first two live or sold-out events of any ticketing.
  `draftsCount`: the `drafts` filter's count. `performance`: up to 10 live or
  sold-out Sheltüh-ticketed events, soonest first, with lifetime gross and
  tickets sold this week against the 7 days before (`deltaPct` rounded; null
  when the week before sold nothing). The Overview page no longer shows
  `performance` (Latte's FINAL Overview, Figma 807:11407, has no Performance
  column); the API still returns it until the contract is trimmed. The Overview returns rows for at most
  the 100 soonest live events: that caps what is returned, not the work (the
  stage of every one of the organiser's events is still derived to sort and
  filter, and the counts read them all).
- **The Events tab.** Not-ended events soonest first, then ended ones most
  recent first (the analytics overview's order); `limit` 20 (at most 50) and
  a cursor like every list; `counts` (per filter and per stage) on every page.
- **Cost.** Overview: ten reads in parallel (the analytics period query's
  three for each week, the views start date, the follower count, the live
  events and the grouped counts), then one gross read; Events: a page read
  and a grouped count in parallel, then one gross read. No read per event,
  but the events read and the counts cover every one of the organiser's
  events, so the cost grows with how many events the organiser has (the rate
  limit bounds how often). The events read goes through
  `events_organiser_created_idx` with per-event lookups by primary key (ticket
  types, photo) and `event_moderation_log_event_idx`;
  `tests/server/organiser-summary.test.ts` checks the plans with sequential
  scans discouraged.

## Dates of the same event

The same event on several dates, or in several cities, is one card in every
list, and its page offers the other dates. It's worked out from the events
themselves: no table, no step for the organiser (`lib/auto-event-groups.ts`
is the rule, `lib/server/event-groups.ts` applies it). Each date stays its own
event, with its own page, address, tickets, orders and payouts.

**The rule**: published events by the same organiser whose titles are the
same, ignoring case, spaces and trailing punctuation, or are the same once a
place at the end is left off, if it's that event's own: its suburb, its
state's capital, or its state ("Fashion Thrift Society Perth" in WA with
"Fashion Thrift Society Canberra" in the ACT). Never different organisers,
never a similar title: "Night 1" and "Night 2" stay apart. "Taste of Sydney"
keeps its place: what's left wouldn't be a name.

**The API**: `PublicEvent.group` `{id, moreDates, title?, cities?}` on the
feed, trending, an organiser profile's upcoming events and followed
organisers' events; the single event also has `dates`, soonest first.
`moreDates` counts the other dates that are published and haven't ended, so a
draft is never revealed. `title` is the shared name, only when the dates'
titles differ, there's another date to come, and what's left is a name ("We
Love Perth" keeps its full title on the card, though its dates still share
one). `cities` is there only when every date is in a different
state, when the number is certain. An event with no other date has no `group`.
**Lists stay one item per event** (the phone app and paging rely on it): a
client that shows one card per `group.id` folds what it has loaded. The group
always comes from all the organiser's dates, in one more query for the page
(`events_organiser_created_idx`), never from the page itself, so `id` and the
counts are the same on every page and filter. Same CDN windows as before.
**Grouping is optional**: if that query fails or takes over 2 seconds
(`EVENT_GROUPS_TIMEOUT_MS`, which cancels it), the events are still answered,
without `group`, and the error is logged and reported to error tracking.
Favourites and member profiles don't carry `group`. In lists, an event
whose other dates all ended in the last `RECENT_EVENT_DAYS` has `moreDates` 0,
so /events, which lists those too, still shows one card.

**On the web**: `lib/event-group.ts` `onePerGroup` folds a list after its own
filters and sorting, so the card is the first date that matched. A sold-out
date gives way to the group's next one with tickets, but never to one in
another distance band or, with a saved state, another state. It folds /events,
/search, the home, /swipe, /community, Nearby's list, an organiser's upcoming
events, the event page's rows and the search suggestions. The map has one pin
per place (`onePerPlace`). Saved events, past events and link addresses are
still by date. The card says "5 dates" or "2 cities"
(`datesLabel`). The event page shows the date on screen as one card, which
opens the others under it as links (`components/events/EventDates.tsx`, a
native disclosure); it starts open when that date is sold out or has ended.
The feed's "Load more" reads past pages that hold only other dates of what's
shown (at most 10 a press). The demo's sample events are all one-offs, so
nothing groups there.

**In the phone app**: the same helpers (`mobile/shared-modules.json`), folded
in `mobile/src/fan/useEventFeed.ts` for the map's feed and Search, in
`search-groups.ts` for suggestions and in `HostSections.tsx` for a host's
upcoming events. Sorted by distance, a sold-out date gives way only within its
state. The map pins `onePerPlace`; a tapped pin's date leads the feed as the
event's one card. Saved, tickets, past events and "Been to" stay by date. The
feed reads past pages that hold only other dates (at most 4 a load, then Load
more). `EventDates.tsx` is the event screen's "Choose a date"; each date opens
its own screen, with no ticket choice carried over.

## Trending

The home page's Trending section (`lib/server/handlers/trending.ts`,
`supabase/migrations/20261023000000_trending.sql` and
`20261023000200_trending_distinct.sql`, `lib/api/trending.ts`).
Computed in the database into a snapshot, which the public endpoint serves.

**Sheltüh-ticketed first** (owner decision, December 2026). On the home page,
events ticketed through Sheltüh (not `external`) lead the carousel, both as
Popular right now and as its Coming up fallback; everything else keeps its
order (`sheltuhFirst`, `lib/home-sections.ts`). With a saved state, every one
of ours in that state leads, but at most two from elsewhere, so the carousel
still shows events near the visitor. The snapshot and the API order are
unchanged.

**Score** `S = R · P · B`, defined only in SQL (`private.trending_*`):

- **Daily utility**, per Melbourne day:
  `u = 6·ln(1+V) + 8F + 15G + 25Op + 10Of`. V: page views (`event_view_counts`,
  all sources), capped at 300 a day, and 0 on a day the view cap was reached
  (`event_view_cap_days`: a flood day counts no views at all). F: favourites
  added that day. G: Who's Going opt-ins that day, not counting suspended
  members. Op: `paid` orders with a price; Of: `paid` A$0 (free) orders.
  F, G, Op and Of are each capped at 50 a day. Pending, failed and refunded
  orders don't count.
- **People.** Each favourite, opt-in and order belongs to a person: a
  normalised email address (`private.email_key`: lower case, trimmed, no
  `+tag`, Gmail dots and googlemail.com folded) where there is one (the
  account's email for favourites and opt-ins, the buyer email for orders),
  else the account's user id. So a member's favourite and their guest
  checkout are one person. An order without a buyer email adds to the score
  but to nobody's count.
- **The organiser's own activity is left out**: favourites and opt-ins by
  the owner account, and anything by a person whose normalised email is the
  owner account's or the organiser's contact email (so `owner+promo@` and an
  account registered with the contact email don't count either). Activity
  from other accounts the organiser controls can't be told apart (see
  "Accepted risks").
- **Decay**: `R_raw = Σ u · 0.5^(age/3)` over the last 14 Melbourne days
  (age 0 is today, 13 the oldest): a 3-day half-life.
- **Shrinkage**: `R = (n·R_raw + 2·median) / (n + 2)`, where n is the
  number of distinct people who engaged (below) and the median is over the
  eligible events' `R_raw`. An event few people engaged with is pulled
  towards the typical score, so 3 lucky favourites don't top the list.
- **Start proximity** P: 1 when the event starts within 7 days (or has
  started), falling linearly to 0.3 at 60 days.
- **Admin boost** B: 0.5 to 2, default 1.

**Eligible**: published; organiser approved; not ended; starts within 60
days; its latest approval at least 6 hours old (time for a second look, and
a re-approved event waits again; an organiser's own publish is an approval
too, so a self-published event waits 6 hours: see "Publishing events"); not excluded by an admin; and at least 3
**different people** who engaged in the window (favourite, opt-in, or a
paid order, free ones included), after the exclusions (manager decision,
21 Oct 2026). One person favouriting, opting in and buying tickets is still
one person, so nobody can make an event trend alone. Views aren't
engagement (anyone can send them without an account). At most 2 events per
organiser (their best two), then the top 24. Ties (equal score): sooner
start, then id. Days are Melbourne days (`at time zone
'Australia/Melbourne'`), so the window's midnight follows daylight saving.
External events are eligible like any other (they gain only views and
favourites).

**Refresh**: Vercel Cron's email outbox run (`GET /api/cron/email-outbox`, after its drain; `GET /api/cron/trending` still works when called, but the payouts job took its `vercel.json` slot) (`CRON_SECRET`, through
`lib/server/cron-auth.ts`) calls `private.refresh_trending()`. The project is
on Vercel Pro and `vercel.json` runs the email run every 5 minutes, so the
snapshot is refreshed every 5 minutes. The read-time checks below keep the
public list correct whatever the snapshot's age.

**Public read** (`GET /api/events/trending`): the snapshot in rank order,
re-checked at read time (published, not ended, organiser approved, not
excluded), so an unpublished, ended, taken-down or excluded event drops out
straight away. With fewer than 3 left, `items` is `[]` (the home hides the
section). Each item is `{event, label, goingCount?}`, `event` in the feed's
public shape (its own `goingCount` from 3 included), and the label is:

- `going`, with `goingCount`, when Who's Going is open (enabled, not ended,
  Sheltüh-ticketed: never an external event) and at least 5 members are
  going (`TRENDING_GOING_THRESHOLD`; suspended members aren't counted, as
  on the event page);
- else `just-announced` when the event was first approved within 72 hours;
- else `popular`.

It never carries a score, rank number, view count or favourite count. It's
not personalised, so the CDN caches it (`public, max-age=0, s-maxage=300,
stale-while-revalidate=600`); error responses stay `private, no-store`.

**Curation** (`PUT /api/admin/events/{id}/curation {boost, excluded,
reason}`, admin, any status): `set_event_curation` stores it in
`private.event_curation` and logs `curated` with the admin, the reason and
the old and new values. A boost applies at the next refresh; an exclusion
hides the event from the public list at once. `curated` entries are
editorial: they're left out of the event's `moderationLog` (which the
organiser sees), and admins read them, newest 20, from
`GET /api/admin/events/{id}/curation`.

**Privacy.** Favourites are an aggregate input only (owner decision, 21 Oct
2026): the refresh counts them per event and day, inside the database,
and keeps only the final score. No favourite count, per event or per
person, is stored, shown or exported, to anyone (the snapshot holds rank,
event, score and time; admins see no breakdown). The public label shows a
going count only at 5 or more, above the event page's own threshold of 3.

**Privacy Policy wording needed before go-live** (owner to approve):

- That the events a member saves (favourites), whether they've said they're
  going (Who's Going), and ticket orders are used, combined and counted
  together with other members' activity, to rank events in a "Trending"
  list; that this ranking never shows who did what or how many people saved
  an event; and that page views are counted without cookies or any
  identifier.
- That organisers' own activity on their events is excluded, and that
  Sheltüh staff can boost or remove events from Trending at their
  discretion (editorial curation), so the list isn't purely algorithmic.

### Accepted risks (trending)

- **Gaming with fake accounts.** Favourites need only a signed-in account
  (no verified email), and views need nothing. A ring of accounts can lift
  an event. Bounded, not prevented: views are logarithmic and capped at 300
  a day (and a flood day counts none), each other signal is capped at 50 a
  day, the score decays in days, shrinkage damps small numbers, at most 2
  events per organiser rank, and admins can exclude an event at once.
  Orders cost money (or a confirmed free booking under the free-ticket
  caps). Counting distinct people makes one account (or one address, with
  its `+tag` and Gmail-dot variants) count once, but three throwaway
  accounts or addresses on different domains are still three people. The
  owner exclusion only covers the organiser's own account and contact
  email (normalised).
- **Staleness.** On Hobby, scores change once a day; read-time checks still
  drop events that end, are unpublished, are taken down or are excluded,
  and labels (going count, just announced) are worked out at read time.
- **CDN window.** A change can take up to 5 minutes (plus the
  stale-while-revalidate window) to show to visitors.
- **Concurrency** of two refreshes is serialised by an advisory lock; the
  tests run refreshes sequentially (PGlite has one connection), so run the
  suite on a real Postgres before go-live.

## Check-in

Door check-in for an organiser's own events, and by admins for
platform-managed organisers' events (`lib/server/handlers/check-ins.ts`,
`supabase/migrations/20261021000000_ticket_check_in.sql`,
`20261021130000_check_in_followups.sql` and
`20261023000100_review_hardening.sql`, `lib/ticket-code.ts`), with the door
scanner at `/dashboard/[eventId]/check-in` (`components/check-in/*`,
`lib/check-in/*`; design in `docs/design/check-in.md`).

- **The scanner page.** The camera decodes QR codes with the browser's own
  `BarcodeDetector` where it reads QR (Chrome on Android), otherwise with the
  `barcode-detector` ponyfill (ZXing-C++ as WebAssembly), loaded only on this
  page from our own copy under `public/vendor/zxing-wasm/<version>/` (no
  third-party request at the door; cached as immutable, `next.config.ts`).
  Codes can also be typed (`lib/check-in/manual-code.ts`). One request at a
  time, an 8-second timeout, and a result panel per scan: Let in, Don't let
  in, or Not verified (`lib/check-in/door-copy.ts`). An answer the client
  doesn't recognise fails closed (Not verified). A scan that wasn't verified
  keeps its request id for a minute, so scanning that code again replays the
  server's original answer. While live, the camera and the reader are
  watched for stopping without an error (`lib/check-in/camera-watch.ts`): the
  scanner restarts itself once, then says it stopped and offers Resume
  camera, rather than looking live. A reader that keeps answering but never
  finds a code can't be told from an empty frame; the door's notice that few
  tickets are checked in (`lib/check-in/low-scans.ts`) is the backstop. The
  panel for `already_checked_in` offers "Undo check-in" for the ticket's current admission (the result's `checkInId`),
  as well as Undo on undoable rows in Recent scans.
- **The app's door** (`mobile/src/door/`, the native app plan) uses the
  same endpoints and the same rules: `scan-machine.ts` is a port of the
  web's `useDoorScan` (holds, returns, same-code filter, request ids kept
  for a minute through the shared `lib/check-in/unresolved-scans.ts`, fail
  closed), with the web's words from `lib/check-in/door-words.ts`. Its
  Offline door (staff override, off by default) queues let-ins on the phone
  and replays them oldest first, one at a time, yielding to live scans:
  `admitted` is synced; a refusal or an unknown outcome needs review; 404
  and 409 couldn't sync; 401 pauses until someone signs in again; 429 waits
  for Retry-After; no answer or a 5xx backs off. No backend change: see the
  accepted limits below.
- **The code is the ticket.** A ticket code is 8 characters from a 32-letter
  alphabet without 0/O/1/I, split 4-4 (`7KQM-2HXD`): 40 random bits, one
  `crypto.getRandomValues` byte per character (32 divides 256, so
  `byte % 32` has no bias), unique as `tickets`' primary key (a clash is
  retried with fresh codes). The QR
  carries `SH1:` plus the code. Check-in accepts either form, in any case,
  with surrounding whitespace (`parseTicketCode`); anything else is an
  `invalid` scan, not an error. No separate token: the only way to test a
  code is check-in, which needs the organiser's login (or an admin's, for a
  platform-managed organiser's event), only ever covers that organiser's
  events, and is rate-limited.
- **External events** have no Sheltüh tickets: a scan, an undo and the
  summary are a 409 for the owning organiser, or an admin for a
  platform-managed organiser's event (anyone else still gets 404).
  A scan isn't preceded by a read of the event: the `ticket_check_ins_guard`
  trigger refuses the log row, so the whole call rolls back (nothing logged,
  no allowance used) and the API answers 409. An undo reads the event only
  after `undo_check_in` found nothing (it has taken one allowance hit by
  then).
- **Who.** The approved organiser who owns the event (`requireApprovedOrganiser`;
  ownership is checked again inside `check_in_ticket`), and admins for events
  of platform-managed organisers (no owner account; owner decision, 21 Oct
  2026), whatever that organiser's status. Anyone
  else's event is a 404, an admin's included (an organiser's event, or one
  that doesn't exist); a non-admin without an approved organiser a 403;
  signed out a 401. An admin who also owns an organiser checks in for its
  events as usual. For an admin, the API reads the event first and passes
  the platform-managed organiser to `check_in_ticket` / `undo_check_in`, so
  the same atomic step, idempotency, per-account rate limit (the admin's)
  and log apply, with the admin as the acting account. The database enforces
  the split whatever the API does: `ticket_check_ins_guard` refuses a
  check-in row for a platform-managed organiser's event unless its actor is
  an admin (`auth.users.raw_app_meta_data ->> 'role'`, the `app_metadata`
  the API reads), and one by an admin who isn't the owner for an organiser's
  event (`ticket_check_ins_actor_allowed`; the API answers 404, nothing
  logged or counted). The door page lets an admin straight through to the
  console; the API decides. A per-event staff table (scanner or supervisor)
  is the planned way to add door staff.
- **Outcomes** (`POST …/check-ins {code, requestId}`, always 200):
  `admitted` (the ticket is now checked in; carries the `checkInId` to undo),
  `already_checked_in` (with the first check-in time, and the `checkInId` of
  the ticket's current admission so the door can undo it from there; absent
  when there's none on record; re-entry is refused),
  `not_admissible` (its order isn't `paid`, e.g. refunded in Stripe: the
  ticket is void), `other_event` (one of the organiser's other events, named),
  `transferred` (the ticket was sent to someone who accepted it and this
  isn't its live code: nothing marked; see "Ticket transfers") and `invalid`
  (malformed, unknown, or another organiser's ticket). A recipient's issued
  code is looked up as its ticket. Every outcome but `invalid` also returns
  the ticket type, "ticket n of N" in the ticket email's order (ticket type
  id, then code) and the scanned code's last four characters (also kept on
  the log row, `scanned_last4`, for the recent list and undo).
- **Errors mean "couldn't verify".** 400 (`code` not a string, `requestId` not
  a uuid), 404, 409 (a request id reused for another code), 413 (body over
  1 KB), 429 or a network failure: nothing was marked, and the scanner must
  say verification is unavailable, never that someone is in.
- **Retries are safe.** The client sends a fresh uuid per scan and reuses it
  for that scan's retries. A request id already logged for the event returns
  the original result unchanged, with no new row: a retry after a lost
  response says `admitted`, not `already_checked_in`. A replayed
  `already_checked_in` carries the admission it saw only while that's still
  the ticket's current one. The submitted code must resolve to the logged
  one (the organiser's ticket, or nothing for an `invalid` row), else 409
  with nothing logged: a retry always resends its own code, so a different
  one is a client bug or tampering, and replaying would describe another
  ticket.
- **Atomic and race-free.** One transaction: event (key share), the caller's
  rate-limit row, an advisory lock on (event, request id), the order (share),
  the ticket (update). Two scans of one ticket at once: exactly one is
  admitted. `fulfil_order` and `record_payment_refund` lock the order first
  and never lock tickets, so a refund and a check-in can't deadlock: whichever
  commits first wins, and a refund that wins makes the scan `not_admissible`.
- **Check-in ids are random.** `checkInId` (an admission's, a log entry's,
  an undo's) is the log row's `public_id`, a uuid. The log's sequential key
  never leaves the database: consecutive ids would show an organiser how
  many check-ins the whole platform logged in between. Undo looks an
  admission up by (event, public id); anything that isn't a uuid, an old
  numeric id included, is a 404 without a query.
- **Undo** (`POST …/check-ins/{checkInId}/undo {reason}`): reverses an
  admission, with a required reason (3–200 characters counted in code
  points, `MIN_UNDO_REASON_LENGTH` / `MAX_UNDO_REASON_LENGTH` in
  `lib/api/types.ts`, shared by the API and the dialog; cleaned like a
  message). Returns `undone`, `not_checked_in` (undone already) or
  `superseded` (admitted again since); 404 if it isn't an admission of this
  event. Logged with the reason.
- **Rate limit**: 600 check-ins and undos per account per 5 minutes
  (`take_rate_limit`, bucket `check_in`; `CHECK_IN_LIMIT`), then 429 with
  nothing logged. Retries count.
- **Summary** (`GET …/check-ins`): checked in and sold (tickets of `paid`
  orders) per ticket type with capacity, and the newest 20 log entries
  (result, time, ticket type, last four characters of the code, an undo's
  reason, whether an admission can still be undone, and, for a seated
  ticket of this event, its seat: `seat {section, row, seat, kind}`, absent
  otherwise, including for `other_event` entries and once a refund has
  freed the seat).
- **Privacy.** A scan shows no buyer identity: no name, email or order id,
  anywhere in check-in (the organiser's Orders view, a separate feature, is
  where buyers' names are, and check-in does not read it). The log stores the event, ticket code (never the
  text of an invalid scan), acting account, result, an undo's reason and the
  time, and responses show only codes' last four characters. Every response
  is `private, no-store`. Deleted 25 months after the event ends
  (`purge_analytics`).

### Accepted limits (check-in)

- **One shared organiser login.** Everyone on the door signs in as the
  organiser (or, for a platform-managed organiser's event, as an admin), so
  the log can't tell door staff sharing a login apart, and they share one
  rate limit (600 per 5 minutes, roughly 2 a second sustained; enough for a
  few doors, not for a large venue's opening rush). Per-event staff accounts
  are the planned fix.
- **No offline mode on the web.** Every scan needs the server; without a
  connection the web's scanner can only say verification is unavailable.
- **The app's Offline door trades certainty for a moving queue.** With the
  per-phone "Offline door" switch on (off by default) and Sheltüh
  unreachable (no answer, the 8-second timeout, or a 5xx), staff may let
  someone in to be checked later. It's never shown as "Let in": that only
  ever comes from the server. Limits:
  - **Two offline phones can both let in one copied ticket.** Each phone
    only knows what it scanned itself (its guard refuses a code it already
    admitted, let in or had refused), and the app never downloads the
    event's codes or hashes. The second let-in is flagged when it syncs:
    the server answers `already_checked_in` and the phone lists it under
    Needs review (last four characters, ticket type, the answer, when it
    was let in).
  - **The counters leave out unsynced let-ins.** The counts are the
    server's; the phone says how many of its own let-ins are still
    waiting ("Plus 3 let in offline on this phone").
  - **The log shows the sync time**, not the time staff let them in: the
    replay is an ordinary check-in with the original scan's request id.
  - **Replays share the account's rate limit** (600 per 5 minutes) with
    every live scan on every phone on that login. Each phone paces its
    replays (at most one a second, and 300 in any 5 minutes), pauses them
    for the Retry-After of any 429 it sees, live or replayed, and keeps
    that wait across a restart. Several phones replaying at once after an
    outage can still use up the allowance between them, so live scans
    there may get "Too many scans" (Not verified) until it frees up.
  - **The guard only remembers while the switch is on.** Codes are
    recorded for the guard only while "Offline door" is on, so a code
    scanned before it was turned on isn't refused offline.
  - **A fabricated QR in the ticket format is accepted offline** if staff
    let it in: the phone can only check the format. Its sync answers
    `invalid` and it's listed under Needs review.
  - **When an event's 2,000 rows are full, the oldest settled ones go**
    (synced let-ins, reviewed ones, and the guard's record of the server's
    answers), so the guard can forget the oldest codes it saw at a very
    large event.
  - **Unsynced let-ins exist only on that phone.** Signing out on
    purpose, from the door or from the app's Me tab (the same account and
    session; both warn with the number first), or another account signing
    in deletes them, and Sheltüh never checks them. A session that simply
    expires keeps them, encrypted, for the same account.
  - **At most 2,000 per event per phone** are kept; when every one of
    them is still waiting to sync or needs review, the phone refuses new
    offline let-ins rather than drop any.
  - Storage: SQLite in the app's sandbox, each row AES-GCM encrypted with
    a key in the keychain (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`), bound to
    the account, event and kind; a stored code is cut to its last four
    characters 24 hours after it settles (`mobile/src/door/offline/`).
    Not encrypted, because SQLite queries them: the account's user id,
    event ids, each row's kind, state and times, and the on/off settings.
    `secure_delete` is on and a wipe VACUUMs. A wipe deletes the key
    first; if the rest fails, a keychain marker makes the next sign-in
    finish it, whoever signs in.
  - NetInfo checks reachability with a HEAD of the API's own origin
    (there's no health route), not Google's `generate_204`.
- **A screenshot of a QR admits whoever arrives first.** The code is a
  bearer credential: a copied ticket gets in once, and the real holder then
  sees `already_checked_in` (with the time, so staff can judge). Undo
  (offered right on that refusal panel) plus a manual decision is the remedy.
- **Only paid orders admit.** A refunded order's tickets are refused; a
  partial refund leaves them valid (see "Refunds made in Stripe"); a
  disputed order stays `paid` and admits.
- **Timing.** An unknown code and another organiser's ticket return the
  same bytes, but the second does one more lookup's work; telling them
  apart by response time would need many precise measurements against a
  rate-limited endpoint, by an organiser.
- **A retried undo** whose response was lost says `not_checked_in` rather
  than `undone` (undo has no request id): the ticket's state is the same.

## External ticketing

Events whose tickets are sold on another site, which Sheltüh lists and links
to (`lib/ticketing.ts`, `lib/server/event-input.ts`,
`supabase/migrations/20261022000000_external_ticketing.sql`).

- **Modes.** `ticketing_mode` is `sheltuh` (tickets sold here; the default,
  and what a request without the field gets) or `external`. An external
  event has a ticket link (`external_ticket_url`), an optional "free entry"
  flag (`external_free`), and no ticket types, orders, booking fee, Who's
  Going or check-in. The database enforces it: check constraints tie the
  mode to the link and flag, and triggers refuse a ticket type or an order
  for an external event, and switching to external while ticket types
  exist. Checkout is a 409 before anything else (and an order racing an
  admin's switch is refused by the trigger, which share-locks the event row:
  also a 409). Who's Going reads as closed and `set_going` refuses it (a
  separate count-only signal exists: "Going on external events").
  Check-in, undo and the check-in summary are a 409 for the owner.
- **The link's rules** (`checkExternalTicketUrl`, and the
  `events_external_ticket_url_valid` trigger over the stored form, run when a
  link is inserted or changed): typed with
  `https://`; at most 2048 characters; no username or password; no IP
  address (any IPv4 form the parser accepts, or IPv6; the database also
  refuses any host whose last label is all digits or starts with `0x`, the
  forms a parser reads as IPv4, such as `0x7f.1`); no port, not even
  `:443`; a plain DNS host (letters, digits and hyphens, at least two
  labels, no trailing dot); not localhost or another non-public name
  (`.local`, `.internal`, `.localdomain`, `home.arpa`, `.lan`, `.test`,
  `.invalid`, `.example`, `.onion`); not a link shortener or link-in-bio
  redirector (`bit.ly`, `tinyurl.com`, `t.co`, `goo.gl`, `ow.ly`, `buff.ly`,
  `rebrand.ly`, `is.gd`, `cutt.ly`, `shorturl.at`, `lnkd.in`, `j.mp`,
  `linktr.ee`, `lnk.to`, `ffm.to`, `smarturl.it` and others, with their
  subdomains: `LINK_SHORTENER_HOSTS`); none of `URL_DISALLOWED` (whitespace, control and invisible
  characters, backslashes). It's stored as the URL parser writes it: host
  lower case, an international name in punycode (so a lookalike shows as
  `xn--…` to the reviewing admin), non-ASCII percent-encoded; the database
  accepts only printable ASCII. The server never fetches the link, so a
  host that resolves to a private address is no SSRF risk.
- **Tightening the rules later.** The database checks a link only when it's
  written (a trigger, not a check constraint, which Postgres re-evaluates on
  every update of the row), so an event holding a link that a later rule
  refuses can still be unpublished, taken down or edited otherwise. Such a
  migration should list those events (`20261023000100_review_hardening.sql`
  stops, naming them). Runbook: replace the link with
  `PATCH /admin/events/{id}/ticketing`, or unpublish the event
  (`docs/supabase-setup.md`, "A ticket link refused after a rule change").
- **Provider name.** `externalProvider` is a known ticketing site's name
  (`KNOWN_TICKETING_HOSTS`: Humanitix, Eventbrite, TryBooking, Moshtix,
  Oztix, Ticketek, Ticketmaster, DICE, Resident Advisor, Luma, Peatix; host
  or subdomain) or null, which the UI shows as "the organiser's site", never
  the bare host (owner decision). Punycode hosts are always null.
- **Pricing.** Sheltüh sets no price for an external event. The organiser (or
  an admin) may enter an optional **"price from"**, `external_price_from_cents`
  (`20261114000000_external_price.sql`; API `externalPriceFromCents`): whole
  AUD cents, 1 to 1,000,000 (A$0.01 to A$10,000), only on a paid external
  event (the check constraint `events_external_price_from`; "free" stays
  `external_free`, so there is no 0 price). `parseTicketing` rejects it with
  `fieldErrors.externalPriceFromCents` for a Sheltüh-ticketed or free event,
  or out of range; `create_event_draft`, `edit_event_draft` and
  `admin_edit_event` store it only for a paid external event, so switching to
  Sheltüh ticketing or marking the event free clears it. An edit that sends
  `ticketingMode` is the whole state (a missing or null price clears it); one
  that leaves it out keeps the stored price. The organiser can change it on a
  draft even after approval (only the mode and link freeze); an admin's change
  goes through `admin_set_event_ticketing` (new seven-argument form; the old
  one delegates to it) and is logged in `ticketing_changed`
  `details.externalPriceFromCents`. It is public (`toPublicEvent`) on external
  events only. The UI shows it as "From A$89" (`externalPriceFromLabel`,
  `lib/pricing.ts`): on the card (with "Tickets on {provider}"), in the event
  page's ticket panel with the line "Price set by the organiser." and in the
  phone buy bar. It is the organiser's number, so it never says "incl. booking
  fee" and nothing here reads it for money. For the feed's filters, `external_free` counts as free (`is_free` follows it) and
  an external event is never `paid` (a price from doesn't change that). The browser-side "under A$X" filters
  (`lib/scene-map-filters.ts`: Nearby's and the home's "Under A$25") see no ticket types,
  so no external event matches them, free ones included (price unknown;
  revisit in F1/F3 if free external events should count as "under").
- **Review, then frozen.** The admin review queue (`GET /admin/events`)
  shows the link, the provider name and `ticketingLocked`. An organiser's
  publish of an event whose link isn't on a known ticketing site
  (`ticketProviderName` null) always goes to that queue first; a link on a
  known site goes live with the event and is checked after the fact (see
  "Publishing events"). Once an event has
  been approved (an `approved` moderation log entry), the organiser can no
  longer change its mode or link, even after it's unpublished
  (`edit_event_draft` → `ticketing_frozen`, 409 with fieldErrors);
  everything else, `externalFree` included, stays editable on a draft and is
  reviewed again on resubmission. An edit that leaves `ticketingMode` out
  keeps the stored ticketing (mode, and link, free flag and price unless sent), so
  an older client never converts an external event or trips the freeze; it
  can't send ticket types for one (400). Switching mode is always explicit.
  Only an admin can change them:
  `PATCH /admin/events/{id}/ticketing`, any status, logged as
  `ticketing_changed` with the admin, the reason, and in `details` the old
  and new value of each changed field. The log keeps **full links**, not
  just hosts: they're public event data, not personal data, and an audit of
  a swapped link needs the exact address. The organiser sees their own
  event's log; the public never does.
- **Outbound clicks**: see "Organiser analytics".

### Going on external events

Owner decision (Nov 2026): Who's Going stays off for an external event
(Sheltüh can't verify tickets sold elsewhere), but it gets a count-only
signal. Not for Sheltüh-ticketed events, which keep the real Who's Going.

- **What it is.** A signed-in member with a verified email taps "I'm going"
  (and taps again to undo). The page shows "12 going" once at least
  `GOING_COUNT_THRESHOLD` (3) have, the same privacy rule as Who's Going;
  below it only the button shows. The tapper always sees their own state
  ("Going ✓" / "I'm going"). No names, faces, messages, profiles or ticket
  check, so nothing identifies who tapped.
- **When.** The event must be published, external and not ended. An ended
  event shows nothing (no read-only count). Undo always works.
- **Data.** `private.external_event_going` (see the tables above), changed
  only through `set_external_going` and `unset_external_going`; counts read
  through `external_going_state`.
- **API** (`lib/server/handlers/external-going.ts`; client in
  `lib/api/going.ts`): `GET /events/{id}/external-going` is public and
  cached like the event page (`PUBLIC_EVENT_CACHE_CONTROL`), `{count, closed,
  countHidden}` (`closed` for a Sheltüh-ticketed or ended event; 404 unless
  published). The feed (`GET /events`) carries the same count as an item's
  `goingCount`, from 3 and until the event ends. `GET`, `PUT` and `DELETE /events/{id}/external-going/me`
  return `{going, open}`, `private, no-store`. PUT needs a verified email
  (403), refuses a Sheltüh-ticketed or ended event (409) and an unpublished
  one (404). PUT and DELETE share a limit of 30 an hour per member (429,
  bucket `external_going`).
- **UI.** `components/ExternalGoing.tsx` sits where Who's Going sits on a
  Sheltüh event (tickets, About, "Who's going", Location, Refunds). Signed
  out, "I'm going" links to sign-in with `next` back to the event. The demo
  shows a sample count and a disabled button. The web's event cards have the
  same going row as every other event's (owner, 25 Dec 2026): the feed's
  `goingCount` from three, else "Who's going?" (`cardRowGoing`), never faces.
- **Privacy Policy wording needed before go-live** (owner/legal to add; the
  legal pages are not edited here): that tapping "I'm going" on an event
  whose tickets are sold elsewhere records the member's account against
  that event, shows other people only a total (from three), never who, and
  is deleted when the member undoes it, deletes their account, or 30 days
  after the event ends.

### Accepted risks (external ticketing)

- **The page behind an approved link can change.** The freeze stops the
  link being edited on Sheltüh, not what the other site serves, and an open
  redirect on an allowed domain could still forward buyers elsewhere.
  Shorteners are refused for that reason; other redirectors aren't
  detected. Admins should check the link at review (or, for a known
  ticketing site, after the organiser published it); a bad one is fixed with
  the admin PATCH, or the event unpublished.
- **The shortener list is only a speed bump.** Any domain an organiser
  controls (their own site, a page on a link-in-bio service not on the list)
  can be re-pointed after approval just as a shortener can, and new
  shorteners appear all the time. Admin review, and unpublishing when a link
  goes bad, are the real control.
- **Any public site is allowed.** Not just the known ticketing sites:
  organisers often sell on their own site. Phishing is mitigated by admin
  review (always before such an event goes live: see "Publishing events"),
  punycode display and the freeze, not prevented. The UI should open
  the link with `rel="noopener"` (and say where it goes: "Buy tickets (opens
  in a new tab)").
- **`externalFree` is the organiser's word.** It isn't verified, and it puts
  the event under `pricing=free`. Checked at review, or after the fact for
  an organiser's own publish; editable afterwards on a draft, which is
  reviewed again before it's republished (a republish after an admin's
  unpublish always goes to review).
- **Click counts are indicative**, like views: no uniques, inflatable below
  the 300-a-minute cap, and a flood above it loses that minute's real clicks
  (the day is flagged). Nothing is paid on them.
- **An admin switching an external event back to Sheltüh ticketing** leaves
  it published with no ticket types (listed, neither free nor paid, not on
  sale). The organiser can add ticket types only after an unpublish.
  Switching the other way is refused while the event has any order.
- **Switching back to Sheltüh ticketing hides the event's click history in
  its own report.** The per-event report's `outboundClicks` is null for a
  Sheltüh-ticketed event, so clicks counted while it was external aren't
  shown there any more (they're kept, and still count in the overview's
  organiser-wide totals until the 25-month purge).
- **Concurrency is enforced in the database** (row locks in
  `edit_event_draft` and `admin_set_event_ticketing`, the share lock in the
  orders trigger), but the tests exercise the race only sequentially (a
  stale read, then the switch, then the order); run the suite on a real
  Postgres before go-live.

## Photo focus

An organiser (or an admin) can say where the subject of an event's photo is,
so cropped renderings (map pins, cards, rails, the event page's strip) keep
it in view instead of cropping to the middle, and whether the home page's
featured banner crops the photo or shows it whole.

- **Data.** `event_images.focus_x` / `focus_y` (smallint, percent from the
  left / top, 0..100; both null or both set). On the image row, not on
  `events`: the photo is written by its own routes, not the draft write
  functions (none of which changes), and replacing the photo without a focus
  resets it while deleting it drops it. Every change bumps the event's
  `updated_at` (`event_images_touch_event`); a focus-only change leaves the
  photo's own version (`?v=`) alone, so its bytes stay cached.
- **Writes.** `PUT /events/{id}/image?fx=&fy=` (and the admin's) sets the
  photo and its focus together (no params: no focus, the crop centres; one
  without the other, or a value that isn't an integer 0..100, is a 400 with
  `fieldErrors.imageFocus`). `PATCH /events/{id}/image` with
  `{"focus": {"x", "y"} | null}` changes only the focus of the saved photo
  (the organiser: own draft or rejected event, as the photo; 409 while it's
  pending or published, or when there is no photo; the admin's
  `PATCH /admin/events/{id}/image`: any status, 404 unknown event, 409 no
  photo, logged `edited`, nothing logged when unchanged). The organiser's
  writes lock the event row before the image row, as every photo writer does.
- **Banner fit.** `event_images.banner_fit` (`20261129000000_event_banner_fit.sql`):
  `crop` (the default) is the banner's default behaviour (EventArt `fit="poster"`):
  an ordinary photo fills the 5:2 banner, cropped around the focus, but a
  portrait poster (at least 1.2 times as tall as it is wide) in a banner that
  isn't portrait is still shown whole on the blurred backdrop; `whole` shows
  every photo whole on the blurred backdrop: at the top of the slide below
  640px (a phone's tall 4:5 slide, so the photo sits clear of the words below
  it; the editor's phone preview does the same), centred from 640px. It's a
  choice about the banner, not about one photo's content, so replacing the
  photo keeps it (neither upload names the column) while deleting the photo
  drops it (a new photo starts at `crop`). The same `PATCH …/image` sets it:
  the body is `{"focus"?: {"x", "y"} | null, "bannerFit"?: "crop" | "whole"}`
  (`parseImageDisplayBody`), at least one key; an absent key keeps the stored
  value, and both change in one statement. Neither key, or a bad focus, is
  400 `fieldErrors.imageFocus` (as the focus-only body always was); a bad fit,
  `fieldErrors.bannerFit`. The same status rule as the focus (owner
  decision): the organiser only on a draft or rejected event (409 once
  pending or published), an admin on any status
  (`private.admin_set_event_image_display`, logged `edited` with
  `changes.bannerFit` `{old, new}`, nothing when unchanged). Like a focus
  change, it bumps the event's `updated_at` and leaves the photo's `?v=` alone.
  Client: `setEventImageDisplay` / `adminSetEventImageDisplay` (`lib/api`).
- **Reads.** `imageFocus: {x, y}` is on the event (absent without one), and
  `bannerFit: "whole"` only when whole (absent means `crop`, and always
  without a photo), including the public shape (list, slug, trending): neither
  says anything private. **Apply the migration before deploying the app**:
  every event read selects `banner_fit`.
- **Rendering.** `components/EventArt.tsx` takes `imageFocus` and sets
  `object-position: x% y%` on the cover image (and on the blurred backdrop
  of a contained image, whose foreground stays whole); every caller that
  shows an event's photo passes the event's. The editor's Photo card
  (`components/dashboard/EventFocusControl.tsx`) places the marker by
  pointer or keyboard (arrow keys move 5%, Home centres) with live pin and
  card previews; the focus is saved with the photo.
  **Inside a Leaflet marker** the focus only works because
  `components/map/MapStyles.tsx` makes the photo fill its box again:
  `leaflet.css` gives every `img` in the marker pane `width: auto`, which has
  more specificity than a utility class such as `w-full`, so a 3:2 photo in a
  pin or cluster kept its own proportions, overflowed to the right and was cut
  off at the left edge (the style attribute still said `object-position: 15%
  70%`, but there was no spare room in the box to move). Any new marker content
  with a photo goes in `.scene-marker`. `e2e/map-image-focus.spec.ts` checks
  the box the photo actually fills, as well as its `object-position`.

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

**In the app** (`mobile/src/fan/checkout/YoureGoing.tsx`, App v8 E5) the same
two moments follow every booking, with the same times; with a screen reader
on, "You’re in." waits for Continue. Share to story opens Instagram's story
composer with the card placed (Meta's "Sharing to Stories", the app's own
module `mobile/modules/instagram-stories`, `EXPO_PUBLIC_META_APP_ID`: setup in
`mobile/README.md`, "Sharing to Instagram stories"), else the phone's share
sheet: always in Expo Go. What reaches Instagram is the public card and the
Meta app's ID, nothing about the buyer. An event that isn't listed
(`eventListed` false) has nothing to share: its photo and View tickets. A buyer
"Show me as going" couldn't show, for want of a profile, can add themselves
there.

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

## Admin authoring

Admins create events themselves, for any organiser
(`lib/server/handlers/admin-authoring.ts`,
`supabase/migrations/20261022000100_admin_event_authoring.sql`; UI at
`/admin/events/new` and `/admin/events/[eventId]/edit`, the organiser's
`EventEditor` with `mode="admin"`).

- **Platform-managed organisers** (`POST /admin/organisers`): no owner
  account, approved straight away with the admin as reviewer. The fields and
  rules are an organiser application's (same parser); the contact email
  should be a Sheltüh alias (`docs/supabase-setup.md`). Their profile is public
  like any approved organiser's. Nobody can edit them through the API yet.
- **What they can't do.** No paid Sheltüh tickets: only free ones, or
  external ticketing. Enforced by the database whatever the code does: a
  ticket type with a price (`ticket_types_platform_free_only`), an order with
  a price (`orders_platform_free_only`), a Stripe account or payouts
  (`organisers_platform_no_payouts`), moving an event with paid ticket types
  to such an organiser or removing an organiser's owner while it has some
  (`events_platform_free_only`, `organisers_platform_free_only`). The API
  refuses first: 400 with `fieldErrors.ticketTypes` on admin create and edit,
  and checkout is a 409 for a paid line. Check-in is by admins only, there
  being no owner to sign in (see "Check-in"); the admin editor
  (`AdminEditEvent`) links such an event, when Sheltüh-ticketed, to its door
  check-in, `/dashboard/{eventId}/check-in`. Paid ticket types stored before
  the migration (dev seed data) are left, but checkout refuses them and they
  can't be saved again with a price; `npm run seed-dev-data` now skips the
  paid sample events.
- **Creating** (`POST /admin/events`): the organiser's event body and rules
  (`parseEventInput`, external ticketing included), plus `organiserId` (any
  approved organiser) and optional `publish`. Logged `created` by the admin;
  `publish: true` also publishes it in the same transaction through
  `transition_event` (`approved`, so its ticketing is then frozen for the
  organiser, as after a review). An organiser's own events list shows events
  an admin created for them, and they can edit them while they're drafts.
- **Editing** (`PATCH /admin/events/{id}`): the whole event, any status
  (published events change live), with `ticketingMode` required (as on
  `PATCH …/ticketing`) and `expectedUpdatedAt`, the `updatedAt` the admin
  loaded. Optimistic concurrency: the event row is locked and its
  `updated_at` compared to the millisecond; a different version (another
  admin, the organiser, a ticketing change) is a 409 with
  `fieldErrors.expectedUpdatedAt`, and nothing is saved. The editor then says
  so and offers to reload (discarding what was typed). Ticketing changes go
  through `admin_set_event_ticketing` (logged `ticketing_changed`, same
  `has_orders` rule; `PATCH …/ticketing` is unchanged and still works); a
  change of mode or link on an event approved before needs a `reason`
  (400 otherwise), like that endpoint. Every other changed field goes in one
  `edited` entry (`changes`: old and new values; dates as ISO instants with
  an offset, ticket types as the whole list before and after), with the
  optional `reason`. Removing a sold ticket type or cutting it below what's
  sold is a 409, as for organisers. `publish: true` publishes a draft,
  pending or rejected event in the same step (409 if the organiser isn't
  approved); unpublishing stays `POST …/unpublish`. The event's organiser
  can't be changed. Saving nothing new is a 200 with nothing logged.
- **Photos** (`PUT` / `DELETE /admin/events/{id}/image`): the organiser
  upload's rules (2 MB, JPEG/PNG/WebP sniffed from the bytes), any status,
  logged `edited` with `changes.image`. Any photo change (the organiser's
  too) bumps the event's `updatedAt` in the same transaction, so a PATCH made
  from a version loaded before it is stale (409): an admin can't publish a
  photo they haven't seen. The photo routes answer with the event, and the
  editor takes its next `expectedUpdatedAt` from that answer.
- **Extra event photos** (`POST /admin/events/{id}/photos?description=`,
  `DELETE …/photos/{photoId}`; `lib/server/handlers/event-extra-photos.ts`):
  an event has one main photo; admins can add up to 6 more, any event, any
  status, by the main photo's upload rules (errors under
  `fieldErrors.extraPhotos`), 409 past 6. The same image again adds nothing,
  so a retried upload is safe; with a different description it's a 409
  rather than quietly keeping the saved one. Logged `edited` with `changes.extraPhotos`,
  and a new version of the event, like any photo change. `extraPhotos` is on
  single-event reads only (the event page's `GET /events/slug/{slug}` and the
  admin's), never in lists. `GET /events/{id}/photos/{photoId}`
  (`handlers/event-extra-photo-view.ts`, apart from the admin code) serves one
  under the main photo's access rule and cache. The admin editor sends them
  one at a time after the event and its main photo are saved. If a photo or
  clip request then gets no answer (or a 5xx), the event may have a version
  the editor hasn't seen, so the next save reads it again first: with the same
  details it goes on from the photos (saving the details only if they were
  edited here), and with different ones it's refused as stale. The event page
  shows them under "More photos", leaving out any that don't load. No reordering, and organisers can't add
  their own yet. **Before the migration** no event has any: the event page,
  the lists, the admin editor and its saves answer as before, and only adding
  one is refused (503). `lib/server/event-extra-photos.ts` runs the read again
  without the photos, only for an undefined-table or -function error that the
  catalogue confirms; the answer isn't remembered, so the first read after
  the migration finds the table.
- **Photo focus and banner fit** (`PATCH /admin/events/{id}/image`,
  `PUT …/image?fx=&fy=`): see "Photo focus"; logged `edited` with
  `changes.imageFocus` (`{x, y}` or null, each side) and/or
  `changes.bannerFit` (`crop` / `whole`). On a published event only an admin
  can change either.
- **Audit.** `created`, `edited` and `ticketing_changed` entries carry the
  admin's user id, which admin routes show; the event's organiser sees the
  entries in their event's `moderationLog` with `by: "Sheltüh team"` instead
  (an admin's account id isn't theirs to know; the public never sees the
  log). `curated` entries (trending
  curation, see "Trending") are the exception: only admins see them.
- **Responses** are `AdminEventRecord`: an `EventRecord` plus
  `organiserPlatformManaged` and `curation: { boost, excluded }` (the
  event's trending curation from `private.event_curation`, by a primary-key
  join; boost 1 and not excluded when an admin never curated it), and, for
  a published event, `publishedAt` and `publishedBy` (its latest approval:
  `"organiser"` for the organiser's own publish, `"sheltuh"` for an admin's;
  see "Publishing events").
- **Venue location.** The event body's optional `location`, as the
  organiser's (see "Venue location"): a new Google place is checked with
  Google, a change is logged as `changes.location`. An admin's create,
  approval or publish doesn't need one.

### Accepted limits (admin authoring)

- **Millisecond versions.** `updatedAt` is sent to the millisecond, so two
  saves whose transactions start within the same millisecond, the second
  made from the first's version, can't be told apart. Not a practical risk
  for human edits.
- **Photo writes aren't checked against a version.** A photo change makes
  any edit from an earlier version stale, but the photo upload itself takes
  no `expectedUpdatedAt`: two photo changes at once, last write wins (each
  logged for admins).
- **Admin edits to a published event aren't reviewed again.** The admin is
  the reviewer; the `edited` entry is the record.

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
  uploads one: platform-managed organisers have no cover (owner decision).
- **Categories** (profile chips; `lib/api/organiser-tags.ts`,
  `lib/server/handlers/organiser-tags.ts`,
  `supabase/migrations/20261128000100_organiser_tags.sql`). Not the reviewed
  `categories` (6 event categories, fashion since `20261219000000_event_category_fashion.sql`, chosen in the application and fixed at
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
- **Public profile** (`GET /organisers/{id}/profile`): only approved
  organisers. Only `organiserId`, `displayName`, `description`,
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

## Formatted text

An event's description and an organiser's bio can have **bold**, *italic*
and underlined words (owner request, Dec 2026). They're stored as plain
text with Markdown-style markers, exactly as typed: no HTML, no migration,
no change to the API's shapes. The syntax is part of the description and
bio contract (`lib/formatted-text.ts`, pure, used in the browser and on the
server):

- `*x*` italic, `**x**` bold, `***x***` both (four or more stars are
  literal); `__x__` underline (exactly two underscores; one or three or more
  are literal). Nothing else: `~`, `#`, links, lists and backslash escapes
  are all text.
- Per line: a span never crosses a line break (`\n`, a lone `\r` or `\r\n`).
- An opening marker is followed by a non-space and not preceded by a letter,
  digit or combining mark; a closing one mirrors that. So nothing formats
  inside a word (`M*A*S*H`, `2*3*4`, `snake__case`, `5* hotel`, `* bullet`
  stay as typed). A closer pairs with the nearest open marker of its kind;
  markers opened after that one, and unpaired ones, are literal. One pass,
  linear in the text, never throws (`tests/formatted-text.test.ts` checks
  100,000-character adversarial inputs).
- **Rendering**: `components/ui/FormattedText.tsx` turns the runs into React
  elements (`<strong>`, `<em>`, and a `<span>` for underline) and text nodes:
  never `dangerouslySetInnerHTML`, so typed markup stays text (a source scan
  in `tests/FormattedText.test.tsx`). Text with nothing formatted is the
  original string. Used on the event page's About this event, the organiser
  profile's bio and the admin event and organiser queues (admins see what
  the public sees). The underline is a double line in the text's colour
  (`decoration-double underline-offset-2`); every link on Sheltüh is a
  single line (`underline-offset-4` or `-2`, thicker on hover) and nothing
  else uses the double line (`tests/FormattedText.test.tsx` checks), so
  underlined words don't read as links. Italic is the browser's
  synthesised slant (Instrument Sans has no italic file); bold is the variable
  font's 700.
- **Plain text everywhere else** (`plainText`, before any excerpt is
  measured): link previews (`eventShareDescription`, `organiserMetadata`),
  calendar entries (`firstSentence`: the .ics, Google and Outlook links, and
  so the ticket and reminder emails' calendar links), the Organiser card's
  `organiserBio` (`bioExcerpt`) and the demo's Host card. Edit and
  moderation logs keep the raw text, markers included. **Accepted**: search
  (`components/EventBrowser.tsx`) matches the raw text, markers included (the
  words are all still there; a phrase typed across a marker, `four bands`
  against `four **bands**`, doesn't match).
- **Limits** count the stored text, markers included (4000 for a
  description, 2000 for a bio), as the database does.
- **Editing**: `components/dashboard/FormattingToolbar.tsx`, a group "Format
  text" of three 44px buttons (B, I, U; names Bold, Italic, Underline;
  tooltips with the shortcut) above the textarea, on the event editor's
  Description (organiser and admin) and the dashboard's Bio. Shortcuts:
  Ctrl+B, I, U, or ⌘ on Apple devices (one or the other, never both; the
  hint, tooltips and `aria-keyshortcuts` say which), in the textarea and on
  the buttons, matched by the key typed or, on non-Latin layouts, by its
  place (`KeyB`…). Each press is said in a polite live region ("Bold on",
  "Bold off").
  `toggleFormat` works on what the text shows, not on its markers: each
  line the selection touches is read with the parser (so literal and in-word
  stars and underscores stay text), the selection is trimmed and widened to
  whole words, and if every visible character selected (spaces aside)
  already has the kind it's turned off, otherwise on for all of it, so a word
  in a bold phrase comes out of it (`**big** red **dog**`). The line is then
  written again, trying each order of the three kinds (and bold with italic
  as one run of stars, which splits a bold span where italic begins:
  `***Time Out*** **says**`); only a version the parser reads back exactly
  as intended is used, the shortest. When none is (a literal star or
  underscore right beside the selection, as in `5*` or `snake_case`, would
  join the new markers) nothing changes and the live region says why. A
  caret formats the word it's on or touching and otherwise does nothing (no
  stray `****`). The change goes in with
  `document.execCommand("insertText")`, as the smallest replacement, where
  the browser has it, so the browser's own undo takes it back; otherwise the
  value is set directly. The buttons don't take focus on press (the
  selection stays). The bio form puts its error straight under the field,
  then the hint and count, then a "Show preview" button (closed by default)
  once something is formatted; the event editor's live preview is the event
  page itself. The organiser application and admin-created organiser forms
  have no toolbar, but what they save is shown formatted the same way.

### Text direction in event text

Text-direction (bidi) controls change the order text is shown in without
being seen, so a title or description could read differently from what it is
("Trojan Source"). `lib/text-direction.ts` (pure) defines them once: U+061C,
U+200E, U+200F, U+202A–U+202E and U+2066–U+2069. Not the zero-width joiners
U+200C / U+200D (emoji sequences and several scripts need them), nor U+200B
(a word break in Thai, Khmer, Lao and Burmese) or U+FEFF: neither reorders
text.

- **Saving**: `parseEventInput` removes them from the title, description,
  venue name and address, suburb, and each ticket type's name and description
  (`requireTicketTypes`) before the other checks, so every event write
  (organiser create and edit, admin create and edit) saves text without them.
  Removed, not refused: event text is often pasted from elsewhere, and none of
  these fields refused anything before. A field of nothing else is blank (the
  usual required error); lengths count the text without them. Organiser names
  and bios, custom tags, clip descriptions, "Before you go" and the line on
  the ticket keep their own, stricter rule: control, invisible and
  text-direction characters are refused (400).
- **Reading**: `mapEvent` and `toPublicOrganiserProfile`
  (`lib/server/records.ts`) remove them too (event text, ticket types, the
  organiser's name and bio, the Host card's excerpt), so a row saved before
  this shows safely in every API response built from `EVENT_SELECT` (public
  list and page, organiser profile, favourites, trending, the organiser's and
  admin's views, follower emails). The stored row isn't changed until it's
  next saved, and the moderation log keeps what was saved. **Not covered** for
  such older rows: reads that select event text themselves, such as the
  calendar file (`handlers/event-calendar.ts`), share metadata
  (`share-metadata.ts`), the story card (`story-card-data.ts`), the wallet
  pass and an order's `event_title` snapshot; email subjects (and the
  reminder's title and venue) are cleaned anyway (`subjectLine`).

## Following organisers

Members follow organisers (owner request, 21 Oct 2026;
`lib/server/handlers/follows.ts`, `lib/server/follower-email.ts`,
`supabase/migrations/20261024000200_organiser_follows.sql`, `lib/api/follows.ts`).

- **Following** (`POST /organisers/{id}/follow {notifyNewEvents?}`):
  signed-in members with a verified email, approved organisers only (404),
  not their own (400). `notifyNewEvents` must be a boolean if sent (null or
  anything else is a 400); a new follow's emails are off unless it's `true`.
  Idempotent (201 new, 200 again; sending `notifyNewEvents` again changes
  it, leaving it out keeps the choice). At most 500 follows per account (409)
  and 60 new follows an hour (429). `DELETE` unfollows (204, idempotent,
  whatever the organiser's state). Keyed on the account, like favourites.
- **Who sees what.** Nobody sees who follows whom. The public profile shows
  `followerCount` only from 10 (`FOLLOWER_COUNT_THRESHOLD`; null below, as
  Who's Going hides small counts); the organiser's analytics overview shows
  the exact `followerCount`.
- **The home's "From organisers you follow"**: `GET /me/following/events` (published, upcoming events of
  followed approved organisers, soonest first, paginated, public event
  shape); `GET /me/following` lists the organisers (taken-down ones drop out;
  the follow is kept), and `GET /me/following/ids` just their ids (`{organiserIds}`,
  newest follow first, at most 500; what `GET /favourites/ids` is for hearts,
  for Follow buttons).
- **New-event emails.** Off unless the member ticks them: beside Follow on
  the event page, or in the "Following" panel once they follow on the
  organiser's profile (where Follow itself never asks for them). Sent only
  to an account whose email Supabase Auth has confirmed
  (`email_confirmed_at`: checked when queueing and again when sending). When an event is
  published for the first time (an approval, an organiser's own publish, an
  admin's create or edit, any path: a deferred constraint trigger,
  `notify_followers`), each follower
  with emails on gets one `organiser_new_events` outbox job, at most one per
  organiser per 24 hours: a follower with an email already waiting gets the
  new event in it, and one emailed in the last 24 hours gets the next 24
  hours after it. The email ("New from {organiser}", Brand Direction One) is
  built when it's sent, listing every event announced since their last that's
  still published and upcoming (at most 6, then "and N more"); none left, it's
  skipped. Publishing an event again (after an unpublish) emails nobody.
  At most 500 queued a day platform-wide (shared SMTP quota). Sent straight
  after the publishing response (`sendPublishEmailsSoon`, sharing the 30-second
  budget with the waitlist's; after an organiser's own publish,
  `sendSelfPublishEmailsSoon`, sharing it with the admins' `event_published`
  email) and by the outbox cron.
- **Unsubscribing.** Every email has its own link,
  `/following/unsubscribe#token=…` (a page that POSTs the fragment's token on a
  button press, `POST /follows/unsubscribe`), also sent as `List-Unsubscribe`.
  It turns that organiser's emails off and keeps the follow. Only the token's
  SHA-256 hash is stored; links work for 90 days (Spam Act 2003: at least 30),
  or until unfollowing.
- **Retention.** Follows go with the account or the organiser; tokens with the
  follow or after 90 days; queued emails with the follow.

**Privacy Policy wording needed before go-live** (owner to approve):

- That members can follow organisers; that organisers see only how many
  people follow them (the public sees the number from 10), never who.
- That followers who choose to are emailed when an organiser they follow
  publishes new events (at most one email a day per organiser), and every
  email has a link to stop them.

### Accepted risks (follows)

- **Counts can be inflated** with verified throwaway accounts (60 an hour
  each). It's a display number only; nothing is paid on it.
- **Not everyone is told** past 500 emails a day platform-wide; the rest see
  the event in their home's "From organisers you follow". A skipped email (event unpublished first)
  still counts as that day's email.
- **One-click unsubscribe (RFC 8058)** isn't offered (the link is a page);
  Gmail and Yahoo require it only from 5,000 messages a day.
- **Concurrency** (the cap, two publishes at once) is enforced in the
  database (advisory locks per account and per organiser, the unique active
  job per follow); run the suite on a real Postgres before go-live.

## Admin review emails

Admins get an email when something is waiting for their review, and when
an approved organiser's event went live without one
(`supabase/migrations/20261107000000_admin_review_emails.sql`,
`20261111000000_event_publish_now.sql`,
`lib/server/admin-review-email.ts`, `lib/server/email-outbox.ts`):

- **When.** An organiser's event goes to review (draft or rejected →
  `pending_review`: a submit, a publish sent to review, a resubmission):
  "Event submitted for review" (or "Event resubmitted for review" after a
  rejection or an unpublish), with the title, the
  organiser's name, when it starts (in the event's zone) and a link to
  `/admin/events?status=pending_review`. Someone applies to be an organiser,
  or resubmits a rejected application (→ `pending`): "Organiser application
  to review", with the name and a link to `/admin/organisers`. Subjects and
  inbox previews are fixed text: the organiser's title and name appear only
  in the body, under "As submitted by the organiser:", so they can't be used
  to phish admins from our own signed address. Nothing else: no
  description, contact details, venue address or buyer data; no remote
  images (the only image is the inline wordmark), no tracking. An approved organiser's event goes live on their own publish
  (`event_published`, queued by `private.publish_event`; see "Publishing
  events"): "Event published by an organiser", "It went live without review.
  Check it, and unpublish it if it shouldn't be on Sheltüh.", the same
  fields plus where its tickets are ("on Sheltüh", or "sold on {host}" for
  an external link: the host as the browser shows it, never the organiser's
  wording), and a link to the "Recently published" view
  (`/admin/events?status=published&view=recent`). An organiser link
  that makes (or approves) an organiser queues `organiser_joined`
  ("Organiser joined with a link", the name and a link to
  `/admin/organisers?status=approved`; see "Organiser links"). A host's
  account deletion request queues `account_deletion_request` ("Host asked
  to delete their account": the organiser's name, when they asked and the
  date they were told, the request's number, and a link to
  `/admin/organisers?status=approved`; never the account's email or id;
  at most one a day per account and 20 a day in all; see "Account
  deletion", "Host requests"). Saving a draft, an
  approved organiser's profile edit, and
  anything an admin creates (admin-authored events are published directly,
  platform-managed organisers are approved, and so is an organiser created by
  an accepted invite, see "Account invites") send nothing.
- **Reliable.** Deferred constraint triggers on `events` and `organisers`
  queue an `event_review` / `organiser_review` outbox job in the same
  transaction as the status change, whichever path made it, and only if it
  commits; `publish_event` queues `event_published` in its own transaction.
  The submit, publish, apply and resubmit routes then send it straight after
  the response (`Deps.defer`); the outbox cron retries it like any other job.
  As for every kind, the job holds no address or content: both are read when
  it's sent.
- **Recipients.** `ADMIN_NOTIFY_EMAILS` (optional, server-only,
  comma-separated plain addresses, at most 20; invalid entries are ignored
  and counted in one log line, never named) when it has any valid address;
  otherwise every admin account (`app_metadata.role = 'admin'`) with a
  confirmed email that isn't banned or deleted, read from `auth.users` at
  send time. `ADMIN_NOTIFY_EMAILS` should be an inbox only admins read, and
  offboarding an admin includes taking their address out of it. One email per
  recipient. `private.email_job_recipients` records (by the address's
  SHA-256, never the address) who already has a job's email, so a retry after
  a partial failure only reaches the ones it missed. All of a job's sends
  share one 2-minute lease, so before each send the worker stops (to retry
  later) once less than a minute of it is left: a slow SMTP server can't
  outlive the lease and have another worker send it again. With no recipient at
  all, the job is skipped (recorded `failed`) and the server logs it once,
  without addresses.
- **Throttle.** At most one review email waiting per event and per
  application (unique partial indexes; another submission while one waits
  adds nothing); the next one no sooner than an hour after the last was sent
  (queued for then, not dropped: on the Hobby plan's daily cron it may wait
  for the next run); at most 10 a day per account (the organiser's owner or
  the applicant; `review_emails` in `private.rate_limits`, taken first, so a
  refusal there takes no platform slot) and at most 100 a day platform-wide
  (`admin_review_emails_daily`). `event_published` emails follow the same
  rules in buckets of their own (`published_emails`,
  `admin_published_emails_daily`), so publishes never use up the review
  emails an event sent to review by the caps needs, and share the
  one-waiting-per-event index with `event_review`. Beyond either nothing is
  queued, and the queue, the "Recently published" view and the admin home's
  counts still show everything. The
  per-account limit stops one organiser creating and submitting draft after
  draft from using up the platform's day. An organiser
  can only resubmit after an admin rejects, so a submit/reject loop is paced
  by the admins anyway.
- **Stale.** A job still waiting when its event or application leaves review
  (an admin got there first) is deleted in that transaction; one a worker is
  already sending checks the status and sends nothing if it has been
  reviewed. Likewise a waiting `event_published` job is deleted when its
  event leaves `published` (trigger `events_published_email_drop`: an admin
  unpublished it first, or a takedown), and one being sent is skipped.
- **Deploy order.** The worker leases with `private.lease_outbox_jobs`
  (from the migration above). If the code deploys before the migration is
  applied, it falls back to `private.claim_email_outbox` on
  `undefined_function`, so the other kinds keep sending and review jobs wait
  (`docs/DEPLOYMENT.md`).
- **Leasing `event_published`.** Since `20261111000000_event_publish_now.sql`,
  `lease_outbox_jobs` without a kind leaves `event_published` jobs alone, as
  it does ops alerts, and `claim_email_outbox` never takes them. This app's
  drain (`drainEmailOutbox`, the cron's and the routes') asks for them by
  kind, last: ops alerts, then every other kind, then `event_published`. So
  during the deploy window the previous release's cron can't lease one and
  fail it as an unknown job; it waits for this release. `organiser_joined`
  (`20261111000500_organiser_invite_links.sql`) works the same way, drained
  after `event_published`.
- **Not in `/admin/emails`.** That list and the home page's failed and
  retrying counts are ticket emails only (jobs with an order); review emails
  are internal and never resent by hand.

## Onboarding emails

Three account emails, built in
`lib/server/onboarding-email.ts`: a **member welcome** (once the account's email
is confirmed), an **organiser welcome** (when an organiser is created: the
"application received" wording while it's pending, the "you're approved"
wording once approved) and an organiser's **next steps** (one hour after
approval). Each is sent at most once per account, ever.

- **Queueing** (`20261111000700_onboarding_emails.sql`). Member welcomes are
  queued by the cron route, which calls `private.queue_member_welcomes(50)`
  before it drains (a confirmed account is a state in Supabase Auth, not an
  event we see): confirmed, not banned or deleted, with an address, no
  `member_welcome` record, oldest first, at most 300 a day platform-wide.
  Organiser emails are queued by deferred constraint triggers on
  `public.organisers` (like the review emails', so they fire only if the
  transaction commits): an insert with an owner (an application, an invite or
  an organiser link) queues `organiser_welcome` now, and `organiser_next_steps`
  an hour later when it is inserted approved; an update of `status` to
  `approved` queues `organiser_next_steps` an hour later. The trigger catches
  its own errors (a warning with the organiser id and SQLSTATE), so it never
  fails the organiser's change. An organiser with no owner is never emailed.
- **Once ever.** `private.onboarding_emails (user_id, kind)` is unique and the
  outbox job hangs off it (`email_outbox.onboarding_id`, unique): a
  resubmitted application, a second approval, a rejected-then-reinstated
  organiser, repeated or concurrent cron runs and a purge of sent jobs can't
  produce a second one. It is keyed on its own column, not `organiser_id` or
  `event_id`, whose unique indexes the review emails share and whose
  `drop_review_email` trigger deletes jobs by.
- **Backfill.** The migration inserts records (no jobs) for every account with
  a confirmed email and every organiser with an owner (and `organiser_next_steps`
  for approved ones), so deploying sends nothing about existing accounts.
- **Sending** (`deliverOnboardingEmail`, `lib/server/email-outbox.ts`). Decided
  at send time: the account must still be confirmed, not banned or deleted,
  with a plain address, else the job is skipped (recorded as failed, never
  retried, not logged as an error). An organiser's welcome is skipped if the
  organiser was rejected meanwhile, and picks its variant from the status then
  (approved before the welcome went out: the approved wording only); the next
  steps ("Before you publish") are skipped unless the organiser is still
  approved, and once they've published an event. The recipient is always the account's own address from Supabase Auth, never the organiser's
  public `contact_email`. Logs carry the job id only. After a response that
  queued one (apply, invite accept, admin approval, organiser link join) the
  app drains due `onboarding` jobs (`sendOnboardingEmailsSoon`); the next steps
  and member welcomes go out with the cron route. The organiser emails also
  share a platform allowance of 200 a day (see the limits below).
- **Draining.** `lease_outbox_jobs` without a kind leases only an allowlist of
  the original kinds, so an `onboarding` job is leased only when asked for by
  name; the app's drain asks last, after tickets, waitlist, follower and admin
  emails, so a burst of welcomes never delays a ticket. During a deploy window
  the cron tolerates `undefined_function` from `queue_member_welcomes` (it
  warns once and carries on). Any other error from it (a timeout, an account
  deleted while it ran) is logged as a fixed message with the SQLSTATE only
  and the run goes on to drain the outbox: a failure to queue welcomes never
  stops a ticket email.
- **Spam Act 2003 (Cth).** These are account emails: they confirm something the
  recipient just did (created an account, applied to be an organiser, was
  approved) and tell them how to use the service. They carry no promotion and
  no offer, so they aren't commercial electronic messages needing consent and
  an unsubscribe link; the footer says why they were sent
  (`emailFooterText`). Anything promotional added later (a re-engagement
  nudge, a newsletter) must not go through this path without consent and an
  unsubscribe.

### Accepted limits (onboarding emails)

- The member candidate query is a scan of `auth.users` against the records'
  unique index once per cron run (Supabase's table can't be indexed by us): fine
  at MVP size; watch it as accounts grow into the hundreds of thousands.
- A person who is both a member and an organiser gets both welcomes (a member
  welcome when they confirm, an organiser welcome when they apply).
- Two platform caps, both from `take_platform_rate_limit`: member welcomes are
  limited when they're queued (300 a day, bucket `onboarding_emails_daily`;
  past it the rest wait, oldest first, for the next window), and organiser
  emails (welcome and next steps) when they're sent (200 a day, bucket
  `onboarding_organiser_emails_daily`, taken just before the send). A job over
  the organiser cap isn't dropped: it's put back an hour without using one of
  its six attempts, and tries again. Each attempt that reaches the send takes a
  hit, so a send that fails and is retried takes two.
- An organiser welcome queued for an account whose email isn't confirmed when it
  is sent is skipped, not held (applying doesn't itself require a verified email; with Supabase's "Confirm email" setting on, as `docs/supabase-setup.md` asks, an account can't sign in before confirming).
- A job being sent when the process dies is sent again (at-least-once, as
  elsewhere), so a very rare second copy is possible.

## Sale emails

An email to an event's host when tickets to it sell
(`20261227000000_host_sale_emails.sql` and `20261227000100_host_sales.sql`,
`lib/server/host-sales.ts`, `lib/server/host-sale-email.ts`,
`deliverHostSaleEmail` in `lib/server/email-outbox.ts`): the event, what sold
by ticket type, the host's share, tickets sold so far out of the total, and a
link to the event's Orders tab. It never names a buyer or an order.

- **Recording a sale.** Trigger `orders_host_sale` writes one row to
  `private.host_sales` in the transaction that makes an order `paid`, so it
  covers the webhook, free bookings, guest confirmations and any path added
  later. That row is all a payment does: no email, no outbox write, no lock
  beyond the order's own, and an error is caught, so an order always
  completes. Orders paid before the migration have no row and are never
  emailed.
- **When it goes.** After the response, once the order's own ticket email has
  gone (`sendOrderEmailsSoon`, that event's email only), and by the outbox
  cron. `private.queue_host_sale_emails` queues at most one live job per
  event: due at once if the event has had no sale email in the last
  **30 minutes** (**3 hours** for an event whose tickets are all free),
  otherwise when those are up. Every sale made meanwhile joins it, so a
  sell-out is one email for the first order and one for the rest. A sale more
  than **48 hours** old is never emailed.
- **Limits** (`HOST_SALE_LIMITS`, `HOST_SALE_EMAILS_DAILY`). Per event,
  **10 in any 24 hours**; the tenth says so, and the next covers everything
  since. Per host, **30 in 24 hours**, of which up to 20 about free bookings
  only (the same numbers bound what's queued for a host at once), and hosts
  take turns in the queue. For
  the platform, **200 a day**, of which up to 100 about free bookings only:
  all email shares one mailbox, and buyers' tickets come first. Over the
  host's or the platform's, a job waits an hour without using an attempt, and
  sales made meanwhile join it. An email known not to have been delivered
  gives its place back (`returnSaleAllowance`). The admins get one ops
  alert a day when the platform's runs out (`raiseOpsNotice`,
  `lib/server/ops-notice.ts`: a log line, a Sentry issue when it's on, and an
  email to `OPS_ALERT_EMAIL`).
- **After every buyer's email.** A run leases `host_sale` jobs last, after
  tickets, reminders and organisers' messages, at most 20 a run.
  `lease_outbox_jobs` without a kind never takes one.
- **At most once per sale.** Other outbox emails may very rarely arrive twice;
  a second "you sold 2 tickets" would read as a second sale, so this one errs
  the other way. `start_host_sale_email` marks the sales just before the mail
  server is called. If nothing was delivered (it refused, or the connection
  failed before the message was handed over: `messageNeverSent`,
  `lib/server/email.ts`), the mark is cleared and the job retries as usual;
  after the last attempt its sales go in the event's next email. If the
  message was handed over and the answer never came, or the worker died, it
  may have been delivered, so it isn't sent again; the Orders tab has every
  sale.
- **Refunds.** Read again at send time and once more just before the mail
  server is called: an order refunded in full by then isn't reported, and an
  email with nothing left isn't sent. A later refund isn't emailed. A partial
  refund doesn't change the amount: the email says it's before any refunds.
- **The amount** is the host's share, after fees: ticket sales less the
  booking fees the host absorbs, as the dashboard counts it, never Support
  Sheltüh. The email shows the ticket prices, any fees the host covers, and
  says it is after fees. Free orders say "Free". A group ticket counts as the
  people it admits.
- **Who.** The organiser account's own confirmed address from Supabase Auth,
  as the welcome emails use, never the public `contact_email`; only while the
  organiser is `approved`. An organiser with no account gets none.
- **The switch.** On by default; Settings, "Notifications", "Sale emails"
  (`components/dashboard/SaleEmailsCard.tsx`,
  `/dashboard/profile#sale-emails`), linked from every sale email's footer.
  Off forgets the sales not reported yet, and sales made while it's off are
  never reported later.
- **Spam Act 2003 (Cth).** A service message: facts about the host's own
  sales, with no offer or promotion, so it needs no consent or unsubscribe
  link; the switch is there anyway. Nothing promotional may be added to it.
- **Deploy order.** The app and the migrations in either order. Without them,
  or with only the first, there are no sale emails, the switch isn't shown
  and everything else is unchanged (one warning in the log). Run the two files
  one after the other, each on its own and off-peak: neither locks both
  `public.orders` and the outbox, so they can't deadlock with a payment or a
  send. Each waits at most 5 seconds for a lock and changes nothing if it
  times out, so it can be run again. The first adds its kind to the outbox's
  checks around the rules already there; a later migration that retypes
  `email_outbox_kind_check` or `email_outbox_kind_key` must keep `host_sale`.
- **Rolling back the app.** Delete the pending jobs, which the earlier release
  never sends and which would show as overdue: `delete from
  private.email_outbox where kind = 'host_sale' and status = 'pending';`.
  Sales recorded meanwhile are only emailed if the app is back within 48
  hours of them.

## Sales tracker

`/admin/sales` (`components/admin/sales/`, `lib/sales.ts`): who the team is
talking to about selling tickets, hosting events in their venue, sponsoring or
funding. Four views, kept in the address: Today (the day's targets and one
queue, most urgent first), Pipeline (a board for each track), List (search and
filters) and Numbers. Every admin sees the same people.

- **Tables** (`20261229000200_sales_crm.sql`): `private.sales_people`,
  `private.sales_log` (what happened, by hand) and `private.sales_targets`.
  RLS on, no grants; read and written only by `/api/admin/sales*`
  (`lib/server/handlers/sales.ts`), which `requireAdmin` guards.
- **What's next** is worked out, not stored (`stepFor`): a date someone set or
  a reply first, then a follow-up on day 4 and day 11, then stop. A day's
  target counts people first contacted that day in Melbourne, once each. An
  email scheduled for a day is that date with the words "Send email"
  (`EMAIL_STEP`): on the day it's the step to write it, never before, and
  sending it clears the date as any contact does. The server refuses one for
  someone closed, marked do not contact or without an email.
- **It sends no email.** "Open in Gmail" opens Gmail's own window with the
  text filled in, in whichever account is signed in there; a follow-up or an
  answer is copied, and Gmail opens on the emails with that person. The admin
  then says it was sent, unless Gmail is linked (below).
- **Spam Act:** writing to anyone needs where their address was
  found and a line saying how to stop; someone marked do not contact can't be
  written to, or logged as contacted (409).
- **The pipeline** (`20261229000500_sales_pipeline.sql`; design:
  `docs/design/sales-crm.md`). Four tracks (`host`, `venue`, `sponsor`,
  `funding`), each with its own columns (`TRACK_COLUMNS`, `lib/sales.ts`). A
  column is one of the five stages or, inside `talking`, a `step`: send
  `placeOf(column)` to move someone there. The rules for what's next
  (`stepFor`), today's queue, the board and the numbers are pure functions in
  the same file; a host's value is worked out from `lib/fees.ts`, never stored.
- **Where someone is around their own event**
  (`20261230000200_sales_event_cycle.sql`; `eventCycle`, `lib/sales.ts`) is
  worked out, not stored: an event within 6 days is "Event this week", within
  21 "Event soon", up to 14 days after "Just had an event", further off "Event
  later", else "No date known". It goes by the day an admin typed
  (`sales_people.event_on`, with `event_name` and `event_link`) and, for someone
  linked to an approved organiser, the day their next live event starts and the
  day their last published one ended, whichever is nearer; one coming up counts
  before one just been. Today puts replies first, then anyone with an event
  coming up (soonest first), then one just been, then the longest overdue
  (`eventOrder`, `todayQueue`); new people the same way. An event in that
  window is also a step by itself when nothing else is due (`eventStep`:
  "Pitch now" or "Follow up", due today, never late), until we've been in touch
  since it came within 21 days or since it was; not while a reminder is set, and
  never for anyone won, closed or marked do not contact. The List filters by it
  (`?event=`). Without that migration everyone is read with no event and only
  saving one answers 503, so the code may go live first.
- **A trigger** (`private.sales_people_rules`) runs on every write, whoever
  makes it. It clears a step the column has no place for and the closing
  details of someone open, gives a new person to whoever added them and an
  unowned one to whoever first contacts them, and records each change of track,
  stage or step in `private.sales_moves`. Who did it travels in
  `sales_people.moved_by`, which is always emptied again: a query is one
  statement (`lib/server/db.ts`), so nothing else could carry it.
  `sales_moves.by_hand` says whether an admin did it, also once their account
  is gone. A move Gmail made isn't contact by itself: only what it logged is,
  so removing that entry takes the contact back.
- **Its API** (`/api/admin/sales`, admins only, `private, no-store`):
  `GET board` is everyone as a card, with what's been done summed up
  (`SalesActivity`) but no history; `GET people/{id}` adds their log, moves and
  `marks` (below);
  `PATCH people/{id}` takes `was`, what the changed fields showed on screen, and
  saves nothing if one has changed since (409, `code: "person_changed"`).
  Closing needs a reason, "not now" a later day, and "other" a note. A linked
  organiser account shows totals from `organisers`, `events` and
  `ticket_types`: orders and buyers are never read. The board has the first 500
  characters of someone's notes (`notesCut` says there's more), which only the
  List's search reads, and the first 300 of their latest entry's: whole ones
  could pass Vercel's 4.5 MB limit on an answer. Every other answer has them
  whole, and only those may be shown as the notes or edited: changing long notes
  without `was.notes` is 409 `person_changed`. `GET /api/admin/sales` is what the page
  before this one loads: it's kept only for tabs open during the deploy, and
  can go in the release after.
- **`updated_at`** is what Gmail compares an email's time with, so only a change
  an email could undo moves it: stage, closing, reminder and address
  (`TIMED_FIELDS`, `lib/server/handlers/sales.ts`). Moving it for a note would
  hide a reply that hasn't been read yet.
- **Someone closed** opens again when they reply or we meet, logged by hand or
  read from Gmail. Our own email, call or message opens only someone who said
  "not now", from the day they said. Gmail's reply opens them at once, even with
  Claude off or down. If Claude then says it was automatic, `sort_sales_reply`
  closes them exactly as they were (`sales_people.reopened_from`), as if it had
  never come, unless an admin has moved them or set a reminder since. A reply
  Claude never sorts, like an organiser's, leaves them open.
- **Without that migration** the page and its API answer 503. Emails with people
  in the tracker are still logged, and a venue found in Gmail is offered as a
  sponsor. Run the SQL before deploying the code.
- **One inbox is one person**, however its address is written
  (`private.email_key`): a unique index, `sales_people_inbox_key`. A second one
  is refused (409), or skipped and counted in a pasted list, and Gmail doesn't
  offer one either.
- **Do not contact:** everyone who marks or unmarks someone is kept in
  `private.sales_marks`, with when, and shown in their record (`marks`; `by` is
  null when their own email asked). Only a caller whose screen showed the mark
  can take it off: `was.doNotContact` must be `true`, or it's 409
  `person_changed`. Nobody who may be contacted can have an address or phone
  number that asked us to stop (below): `private.sales_people_stopped` checks
  it in the transaction that saves, so it holds whatever else is being saved.
  A stop read from Gmail counts for the address that wrote it
  (`private.stop_sales_address`), even if its person was given another address
  or deleted while it was being read.
- **Personal details:** names and work contact details of people we approach.
  Deleting a person (`private.delete_sales_person`) deletes their history and
  any offer of them from Gmail. Nothing is deleted by itself.
- **What outlives a deletion** is a hash of the address, in
  `private.sales_found` (`20261229000400_sales_mail_privacy.sql`), so Gmail
  doesn't offer them again. If they were marked do not contact it's marked
  `stopped`, and adding that address again is refused (409), or skipped and
  counted in a pasted list. So is their old address when it's changed or
  cleared, by a trigger (`sales_people_address_changed`), also when the same
  change unticks do not contact. The phone number of someone marked
  who has no email is refused for anyone else who may be contacted, while they're
  in sales and, remembered the same way, once they're deleted or it's changed.
  However it's written: `private.sales_phone_key` (+61 as 0, a mobile's missing
  0, no extension; two numbers in one field aren't told apart). Someone with an
  email is remembered by that alone: a venue's number can be a colleague's too.
  An address is a hash of `private.email_key`, so one Gmail address written with other dots or a `+tag` is the same person. Both are
  keyed with a random key the migration made (`private.sales_hash_key`): it works
  with the Gmail link off and no setting changes it. Never delete that row, or
  everyone who asked us to stop is forgotten. If one of them asks us to write
  after all: `delete from private.sales_found where address_hash =
  private.sales_address_hash('<their address>')`, or
  `private.sales_phone_hash('<their number>')`. `20261229000500` needs that
  migration and stops, changing nothing, without it. With neither, someone marked
  do not contact can't be deleted (409), as nothing would remember them.

### Sales tracker: Gmail

Off until `SALES_GOOGLE_CLIENT_ID`, `SALES_GOOGLE_CLIENT_SECRET` and
`SALES_MAIL_KEY` are set; Claude's part until `SALES_CLAUDE_API_KEY` is
(docs/DEPLOYMENT.md, "Sales tracker's Gmail link"). Off, the page shows only
the week's counts and the cron does nothing.

- **Read-only.** The one permission asked for is `gmail.readonly`
  (`lib/server/sales-mail.ts`). An admin links a mailbox at the site's own
  domain through Google's page and comes back to `/admin/sales/connected`
  (never one of the site's own, `Deps.siteAddresses`: `EMAIL_FROM` and the
  support address. Those are refused, and one that becomes one stops being
  read. The account in `SMTP_USER` can be a person's own with those as aliases,
  so it can be linked, and the site's mail in it is left alone as below;
  `Deps.smtpLogin`); the
  link is signed for that admin, lasts 10 minutes and uses PKCE. The refresh
  token is stored encrypted (AES-256-GCM, bound to the mailbox). Disconnecting
  deletes it with the people only found in that mailbox, and takes back
  Google's permission; when Google can't be told, the page asks the admin to
  remove it in the mailbox's Google account.
- **Only sales mail.** Left alone, whoever is in the tracker:
  - mail from one of the site's own addresses, or written to one and not to the
    linked mailbox (tickets, orders, support), and anything marked automatic
    that we sent;
  - mail from someone this mailbox hasn't written to before. That's per
    mailbox: write to someone and have them answer in the same one. Someone who
    writes first is logged by hand;
  - in the mailbox that is `SMTP_USER`, everything sent that wasn't written in
    Gmail itself (a Message-ID at `mail.gmail.com`), and its bounces: the
    site's older emails aren't marked automatic, and Gmail can put the
    mailbox's own address in their From;
  - for Claude, replies from people won, marked do not contact, linked to an
    organiser account or at an organiser's contact or sign-in address (logged,
    never opened; checked again just before each is, so one of these asking us
    to stop has to be marked do not contact by hand), and, when looking for new people, answers to someone else's email.

  Known limits: a sender is who Gmail delivered the email as from (bounces only
  count from Google's own address, and for someone this mailbox wrote to);
  sales emails sent from the `SMTP_USER` mailbox with another mail app aren't
  counted, as they look like the site's; and an out-of-office reply without the
  usual headers counts as a reply until Claude sorts it.
- **Each run** (`runSalesMail`, `lib/server/sales-sync.ts`; the `sales-mail`
  cron, and right after linking) takes one mailbox at a time under a lease:
  1. logs emails to and from the addresses in the tracker (a year back the
     first time), matched on the headers, once per person by Message-ID
     (`private.log_sales_mail`), and moves the person on. An email to several
     of them is logged for each, and counts as one in the week's total. An
     entry logged by hand takes on its email instead of being counted twice;
  2. notes automatic replies, newsletters (`List-Unsubscribe`, `List-Id`,
     `Precedence: bulk`) and bounces, which aren't replies. One that came
     through a group address at the site's own domain is an ordinary email;
  3. has Claude sort each reply into a label and one line
     (`private.sort_sales_reply`); a request to stop sets do not contact. It's
     given what they wrote, above or below the quoted email, or all of it when
     that leaves nothing. Its line is kept without links, codes, addresses and
     phone numbers;
  4. has Claude look at the start of sent emails (90 days back the first time,
     or from when it was linked for the `SMTP_USER` mailbox) to one person who isn't in the tracker, and offers the sales ones under
     "found in Gmail". Members, buyers and organisers are never looked at.
     Someone added from there has their emails read straight away.
- **A lot of mail** is read the oldest first, in stretches of at most 100
  emails (`readSince`). Each finished stretch moves the person's
  `sales_mail_checks.checked_at`, or the mailbox's `searched_at` for sent mail,
  so a run that's out of time carries on from there next time.
- **The site's own emails** all say `Auto-Submitted: auto-generated`
  (`mailOptions`, `lib/server/email.ts`).
- **Spam and Trash aren't read:** Gmail leaves them out of a search. A reply
  that went to Spam is only picked up if someone moves it to the inbox within
  about an hour.
- **What's kept:** the date, a hash of the Message-ID, Gmail's id and Claude's
  line. Never an email's subject or text. An address that isn't sales is kept
  as a keyed hash only (`private.sales_found`), so it isn't looked at again.
- **What Claude gets:** the reply's own words, or a sent email's subject and
  start, and not who it was to; addresses and phone numbers are taken out. It
  can only answer in a fixed shape, so nothing written in an email can make it
  do anything (`lib/server/sales-claude.ts`).
- **Failure:** a check that doesn't finish is tried again next run, from the
  same place: the mailbox's `checked_at` only moves once everything was read.
  A token Google refuses shows "connect it again" and is reported to Sentry
  once. When the last good check is over an hour old (`STALE_MAILBOX`), the
  page says since when, and Sentry gets a report once a day. Claude failing is
  separate (`sorting_failed_since`, `SORTING_DOWN`): the emails still count as
  read, and after an hour the page says replies have no summary, with a Sentry
  report once a day. Nothing from an email is logged or reported.
  - One email Gmail can't give (asked twice) is passed over; more than three in
    a stretch, and the check fails.
  - Bounces are read from the last good check on, so none is missed when a run
    is out of time before them. Hostile mail can't hold a run up: the patterns
    in `sales-mail.ts` take time in step with the length, which is capped.
  - Claude down, over a limit or refusing the key stops its part for that run
    and uses up nothing. When it only fails on some emails, it's asked about a
    fixed test line (`claudeWorks`): if it answers, it was the emails. A reply
    is then given up on after three tries and stays without a summary; a batch
    of sent emails is halved until each one behind it is alone, and only those
    are left out. At most 60 questions a run (`MAX_CLAUDE_CALLS`), plus that
    test, and one email at a time in the run after a failed one.

## Hand-sent admin emails

`/admin/emails/send` (linked from Emails and the admin hub): an admin picks a
template, fills in its fields and the address, checks a live preview, confirms,
and the email goes to that one address at once.

- **Templates** (`lib/server/admin-email-templates.ts`): B1 "after a meeting"
  (`organiser-meeting`: first name, event or organisation, the sender's own
  name, all required), A3 "before your first event" (`organiser-next-steps`)
  and A4 "beyond tickets" (`organiser-beyond-tickets`), first name optional.
  Each is an existing builder in `lib/server/onboarding-email.ts`. Field
  values are plain text, trimmed, at most 80 characters, with no control,
  invisible-format or line-separator characters; the builders escape them.
- **Endpoints** (`lib/server/handlers/admin-email-templates.ts`, admin only,
  `private, no-store`): `GET /api/admin/email-templates` (metadata, no
  builders); `POST …/preview {templateId, to, fields}` → `{subject, html,
  text}` with inline images as data URLs, nothing sent (`to` may be empty
  here); `POST …/send` → `{sent: true, to, subject}`. The server builds the
  subject and body from the template; the client never supplies either. The
  address must be one plain address (`isPlainEmailAddress`). 400 fieldErrors
  `templateId`, `to`, `fields.<name>`.
- **Sending** goes straight through `deps.sendEmail`, not the outbox (as
  invites do): no retry, so a failure is a 503 the admin sees (no SMTP, or the
  server refused it). 20 sends an hour per admin (`take_rate_limit`, bucket
  `admin_manual_emails`), then 429.
- **No record** beyond that counter: no table stores hand-sent emails. A send
  logs the template id and the admin's user id only, never the address or the
  content.
- The preview iframe is `sandbox=""` (no scripts, no same-origin, links inert).

## Account invites

(For a link an admin forwards to an organiser without an email address or
details, see "Organiser links" below.)

Admins invite people who asked to join, as an organiser or as a member
(owner decisions, 25 Oct 2026; `supabase/migrations/20261108000000_account_invites.sql`,
`lib/server/handlers/invites.ts`, `lib/server/auth-admin.ts`,
`lib/server/invite-email.ts`, `lib/api/invites.ts` and the invite functions in
`lib/api/admin.ts`). The pages: `/admin/invites` (`components/admin/InvitesAdmin.tsx`:
`InviteForm.tsx` to invite someone, `InviteQueue.tsx` to list, resend and
revoke by status) and `/invite`, where the emailed link lands
(`components/invites/*`: `InviteFlow.tsx` reads the invite and picks the
step, `InviteCreateAccount.tsx` is "Create account" with a password,
`InviteJoin.tsx` the accept step, `invite-problems.ts` the error copy).

- **Creating** (`POST /admin/invites {kind, email, consent: true, organiser?}`,
  admin only). `consent` must be true: the admin confirms the person asked to
  be invited (Spam Act 2003). There are no automatic reminders of an invite:
  an invite email goes out only when an admin creates or resends an invite.
  (The automatic reminders to ticket holders, "Event reminders", are a
  different thing: service information about tickets someone bought.) An organiser invite
  carries the organiser, with the application's fields and rules (the same
  parser as `POST /organisers/apply`, so the bio is required; errors are
  `fieldErrors["organiser.<field>"]`); a member invite carries nothing else.
  One pending invite per address, ignoring case (409); an organiser invite for
  an address whose account already has an organiser is a 409 (only admins
  learn that). The invite is saved first, then emailed through our own SMTP
  (`deps.sendEmail`), in the request: a failed send is recorded
  (`lastSendFailedAt`) and answered `emailSent: false`, and the admin resends.
  Nothing about the address goes to Supabase at this point.
- **The link** is `/invite#token=…` (32 random bytes, base64url, in the
  fragment, so it isn't in server logs or Referers; only its SHA-256 is
  stored) and works for 14 days. A resend (`…/resend`, a pending or expired
  invite) emails a new link, so the old one is a 404, and restarts the 14
  days; revoking (`…/revoke`, a pending invite) stops it at once. One
  conditional update, so a revoke and an acceptance can't both succeed.
- **An invite lives only as long as its inviter is an admin.** Once the
  admin who sent it is demoted (`promote-admin --revoke`) or deleted, the
  invite counts as revoked (`private.account_invite_inviter_is_admin`):
  `view` answers 410 `revoked` and `GET /invites/me` shows nothing (both
  read-only), and the link step, acceptance and a resend (by any admin)
  mark it revoked (`revoked_by` null) and refuse it (410, or 409 for the
  resend). The admin list still shows it as pending until one of those
  touches it.
- **Opening it changes nothing.** `POST /invites/view {token}` is a read
  (kind, masked address, organiser name, expiry, `account`, whether password
  setup is available), so a mail scanner following the link is harmless.
  `account` is `existing` (a confirmed account: sign in), `unconfirmed`
  (only an account that was never confirmed, perhaps registered by someone
  else: "Create account" replaces it, or reuses an earlier press's, and
  without password setup, or if that fails, the page sends them to the
  password reset, never the ordinary sign-up) or `new`. 410 with `code` `expired`, `revoked` or `used`.
- **"Create account": a sign-up token minted just in time.** We never use
  Supabase's own invites (`inviteUserByEmail`, the dashboard's "Invite user"
  and its template): auth-js doesn't support PKCE for them, and their link
  goes to Supabase's verify endpoint, which nothing in this app picks up (the
  browser client is `flowType: "pkce"`, `detectSessionInUrl: false`). Instead
  `POST /invites/account-link {token}` asks Supabase Auth's admin
  `generate_link` (type `invite`, no `data`) for the invite's address at that
  moment, which sends no email, and returns only its `hashed_token`; the
  browser verifies it (`verifyOtp({token_hash, type: "invite"})`), sets a
  password (the sign-up rules) and signs out other sessions. No Supabase
  account exists until the person acts. Revoking the invite stops new
  tokens, but one already handed out can still be verified: it finishes an
  ordinary account, nothing more, since acceptance refuses a revoked invite.
  An address with a confirmed account is a 409 `code: "has_account"` (they
  sign in instead).
  **An unconfirmed account someone registered with the address is deleted
  first.** Supabase's `generate_link` reuses an unconfirmed account as it
  is, and verifying the token confirms it while keeping its password (it
  only generates one when there's none), so someone who registered the
  invitee's address first could sign in to the confirmed account and
  accept. So, before minting, each account with the address is re-read just
  before it's deleted through the admin API (`DELETE
  /auth/v1/admin/users/{id}`): a confirmed one is never deleted (409
  `has_account`), and an unconfirmed one that has signed in is left alone
  (503); one that was never confirmed and never signed in can't have been
  used. A **fresh invite account** is kept: never confirmed or signed in, no
  password, `invited_at` set (by `generate_link`), and no identity but
  `email` (no Google or Apple). That's what an earlier press made, perhaps
  one still in progress in another tab or device, and `generate_link`
  reuses it, so two presses never delete each other's account (or one the
  other has just verified). Then `generate_link` mints for that account or
  a new passwordless one, and the server checks the account is the
  address's only one and a fresh invite account; if the address was
  registered again in between (Supabase would reuse that account), the
  token is withheld (503). A failed deletion mints nothing (503). Each
  press mints a new token for the same account; if Supabase keeps only the
  newest (unverified, below), in two tabs the one pressed last finishes and
  the other's verify fails, and pressing again there works.
  At most 10 tokens per link and 20 requests an hour per client
  (`take_client_rate_limit`, bucket `invite_account_links`; fails open,
  logged, without a client IP or `STRIPE_WEBHOOK_SECRET`, like checkout's),
  429 beyond. Only a request whose token matches an invite takes the
  client's hit (one indexed lookup first), so made-up tokens from a shared
  address can't use up real invitees' allowance.
- **Accepting** (`GET /invites/me`, then `POST /invites/accept {inviteId}`):
  a signed-in caller whose **verified** email equals the invite's, ignoring
  case (anyone else: 404, revealing nothing). Because only the verified email
  counts, a password set from the invite, Google or Apple sign-in, an existing
  account, or the ordinary sign-up all accept the same way. An organiser
  invite creates the organiser, **approved** (reviewed by the inviting admin),
  owned by the caller, and logs `invite_accepted` on its log, in one step
  (`accept_account_invite`); being approved from the start, it queues no
  "organiser to review" email. One organiser per account: one that already
  has one (any status, or an application committed at the same moment) gets a
  409 and nothing is written. Idempotent for the same account.
- **The key.** `SUPABASE_ADMIN_INVITE_KEY` (server-only, Production only),
  read only by `lib/server/auth-admin.ts`, which sends it to Supabase Auth
  and nowhere else (redirects refused; in production only to an https
  project URL, or there's no client) and never puts it, the address or a
  token in an error or log. Without it, creating and resending are a 503 (nothing written),
  `account-link` is a 503 `code: "unavailable"` and `view` says
  `passwordSetup: false`, so the page sends the person to the ordinary
  sign-up (`/signup?next=/invite`), or to the password reset
  (`/forgot-password`) when `account` is `unconfirmed`, and acceptance still
  works. A Supabase failure is the same 503.
- **Allowances.** 20 invites (created or resent) per admin an hour and 100 a
  day platform-wide (the Workspace SMTP quota is shared), taken only when the
  invite is written; a resend no sooner than a minute after the last send.
  429 beyond.
- **Privacy and retention.** Admins see the address as typed; the invitee's
  page shows it masked. Neither the address nor the token is ever logged.
  Invites are deleted 90 days after they were accepted, revoked or expired.
  The Privacy Policy should say admins can set up an invite for someone who
  asks, what it holds and for how long.

### Accepted risks (account invites)

- **Whoever holds the link can set up the account.** Inherent to emailed
  links; bounded by the 14 days, the one address it's for, the per-link cap
  and revoking.
- **Apple's Hide My Email** addresses never match the invite: the person uses
  the invited address (password or Google), or the admin invites again.
- **Abandoned setups** leave unconfirmed Supabase accounts behind (cleaned up
  by hand in Authentication → Users, or reused by the next "Create account"
  for that address).
- **"Confirm email" must stay on** (`supabase-setup.md`). Acceptance trusts
  only a verified email; with confirmation off, anyone could sign up with an
  invited address, be "verified" at once, and accept.
- **The key is a full Supabase secret key** (Supabase can't scope them), used
  from a public, token-gated route. `DATABASE_URL` already gives
  database-owner access, `auth.users` included; this one is separately
  revocable.
- **An account someone pre-registered with the invitee's address** but never
  confirmed: "Create account" deletes it first (above), so the token is
  always for a new, passwordless account. What remains: the fallbacks.
  Without the key, or when the deletion fails, the page sends an
  `unconfirmed` address to the password reset, which confirms the email and
  replaces the password, but between verifying the reset code and saving
  the new password the pre-registered password still works, so its holder
  could sign in in that window (setting the password signs out other
  sessions). Google or Apple sign-in clears the password when Supabase
  links an unconfirmed account.
- **Admin typos** in an organiser's details: revoke before acceptance, or SQL
  after (organisers can't change their name, contact email or categories, and
  there's no admin edit tool).
- **Unverified Supabase behaviour** (not in `node_modules`; smoke-test on the
  test project, `supabase-setup.md`): the admin API accepting an `sb_secret_`
  key as Bearer; `generate_link` type `invite` answering 422 `email_exists`
  for a confirmed user, reusing an unconfirmed one and sending nothing, and
  returning the user's `id` at the top level; the admin `DELETE
  /admin/users/{id}` hard-deleting (404 when gone) and freeing the address;
  `verifyOtp` type `invite` confirming the email and returning a session; the
  `hashed_token` format (validated loosely); whether `auth.users` emails are
  lower-cased (compared with `lower()` on both sides); `generate_link`
  setting `invited_at` on the account it mints for (new or reused), giving a
  new one an `auth.identities` row with provider `email` and nothing else,
  and a newer token replacing an earlier one for the same account; and, for
  the password-reset fallback (no key, or setup failed, with an
  `unconfirmed` account), `/recover` sending a reset code to an unconfirmed
  user and verifying that code confirming the email. The "has an account"
  checks scan `auth.users`; fine at current scale.

### Organiser links

An admin sends an organiser a link that makes them an approved organiser,
with no email or details to fill in (owner request and decision, 27 Oct
2026: "forward a link to organisers without having to fill in details";
one link per organiser; `supabase/migrations/20261111000500_organiser_invite_links.sql`,
`lib/server/handlers/organiser-links.ts`, `components/admin/OrganiserLinksAdmin.tsx`,
`components/organisers/OrganiserJoinFlow.tsx`). Separate from the emailed
invites above: their table and every step are keyed on the invited address,
and a link has none.

- **Creating** (`/admin/invites`, "Organiser links": Create organiser link;
  `POST /admin/organiser-links`, admin only, no body). The link is
  `${NEXT_PUBLIC_SITE_URL}/organisers/join#token=…`: 32 random bytes
  (base64url, 43 characters) in the fragment, so it's never in a server log
  or a Referer; only its SHA-256 is stored, so the URL is shown once, in the
  create response, with Copy and (where the device has a share sheet:
  `navigator.share`) Share, for WhatsApp, Messages or email. Nothing is
  emailed. 20 links per admin an hour and 50 a day platform-wide (each one
  can make an approved organiser), taken only when a link is written.
- **One link, one organiser**: it works once, for 7 days, and an admin can
  cancel it until it's used (one conditional update, so a cancel and a join
  can't both succeed). The admin list shows every link, newest first: when
  it was made and by whom, until when it works, the organiser it made and
  when, or when it was cancelled. As with invites, **a link lives only as
  long as its creator is an admin**: once they're demoted or deleted, the
  link reads as unavailable and a join marks it cancelled.
- **Opening it changes nothing.** `/organisers/join` reads the token from the
  fragment, takes it out of the address bar, and asks
  `POST /organiser-links/view {token}` (read-only) whether it can be used. A
  link that can't (malformed, unknown, used, expired or cancelled) gets one
  answer, a 404 "This link has expired or was already used — ask Sheltüh for
  a new one.", so its holder learns nothing about its history.
- **Signing up or in is the ordinary flow**: Create account (`/signup`) or
  Sign in (`/login`), with any address, confirmed with the usual code (or
  Google / Apple), and `?next=/organisers/join` brings them back. `next`
  carries no token: the page keeps it in this tab's `sessionStorage` for the
  round trip (never a cookie, query string or `localStorage`) and forgets it
  once it's used or turns out unusable. So it needs **no
  `SUPABASE_ADMIN_INVITE_KEY`**: nothing here calls Supabase Auth's admin
  API. Opened in another browser after signing up there, the link just needs
  opening again.
- **Joining** (`POST /organiser-links/join`, a signed-in caller with a
  verified email: 403 otherwise). One transaction
  (`join_with_organiser_invite_link`): locks the link, then the caller's
  organiser row. No organiser: they type the **organiser name** (the
  application's rule: 1 to 120 characters) and tick **what they put on**
  (at least one category: `organisers.categories` can't be empty, it's shown
  on their public profile, and approved organisers can't change it, so it
  can't be defaulted); the organiser is created **approved**, reviewed by
  the link's creator, with their verified email as the contact email and an
  empty bio, which they add on their profile (`/dashboard/profile` asks for
  one on the first save) along with links and a logo. A **pending**
  application is approved as it was submitted (its waiting review email is
  dropped), **unless an admin ever took that organiser down**: a takedown
  sets the status to `rejected`, which the owner can resubmit to `pending`,
  so the join also refuses a pending organiser with a `suspended` entry on
  its append-only log (`organiser_profile_edits`); only an admin's review
  puts it back. **Approved**, **rejected or taken down**: refused (409
  `already_organiser` / `rejected`), and the link stays unused for an admin
  to decide. Each join logs `invite_accepted` (status null or pending →
  approved) on the organiser's log. The same account joining again (a
  retry, a second tab) gets the same 200; anyone else, the 404.
- **The name and categories** follow the application's rules (a name of 1
  to 120 characters, known categories), plus, as nobody reviews them: no
  control, invisible-format (zero-width, bidi), line or paragraph separator
  characters in the name (`\p{Cc}`, `\p{Cf}`, `\p{Zl}`, `\p{Zp}`: 400
  "Use letters, numbers, spaces and punctuation only."), at most 6
  categories as sent (one of each: all the picker offers; 400 "Choose up to
  6 categories."), repeats dropped. Only on this path: the application's
  own contract is unchanged.
- **The admins are told**: each join queues an `organiser_joined` email to
  every admin (as the review emails: `ADMIN_NOTIFY_EMAILS` or every admin
  account), "An organiser joined with a link", with the organiser's name
  (labelled as theirs) and a link to the approved organisers, sent straight
  after the response and retried by the cron. Not sent if the organiser
  isn't approved any more by then (taken down first). A repeat join by the
  same account queues nothing. No throttle of its own: it's bounded by the
  links admins make (50 a day platform-wide, each used once).
- **Then the usual rules**: the dashboard says welcome
  (`/dashboard?welcome=organiser`, taken out of the address bar), and they
  are an ordinary approved organiser: payouts before any paid event, their
  first paid event reviewed by a person, the per-organiser review switch and
  the publishing caps (see "Publishing events").
- **Allowances.** Join: 10 attempts an hour per account
  (`take_rate_limit` `organiser_link_joins`) and 30 per client
  (`take_client_rate_limit` `organiser_link_joins`); view: 60 an hour per
  client (`organiser_link_views`). Every attempt counts, whatever the
  outcome (guessing a 256-bit token isn't feasible anyway; this bounds
  load). The per-client limits fail open (logged) without a client IP or
  `STRIPE_WEBHOOK_SECRET`, like the invites'.
- **Privacy and retention.** The token is never logged and is in no response
  but the admin's create; responses are `private, no-store`; the page is
  `noindex` and `no-referrer` (`next.config.ts`). Links are deleted 90 days
  after they were used or cancelled, or expired; the organiser's log entry
  stays with the organiser.

### Accepted risks (organiser links)

- **Anyone holding an unused link can claim it**, and becomes an approved
  organiser with whatever account they use: a forwarded or leaked link (a
  group chat, a screenshot, a shared phone) works for whoever opens it
  first. There's no address to match, by design. Mitigations: one use, 7
  days, cancel from `/admin/invites` (at once), the link shown to the admin
  only once, and the usual approved-organiser controls afterwards (payouts
  before paid events, the first paid event reviewed, takedown). Admins
  should send each link only to the organiser, and cancel one sent to the
  wrong person.
- **A wrong account can use it**: someone signed in as another account
  (theirs at work, a partner's) who joins turns that account into the
  organiser. The page shows which account is signed in, with Sign out,
  before Join. Fixing it afterwards is an admin takedown (or SQL) and a new
  link.
- **Typo'd organiser names** can't be fixed by the organiser (approved
  organisers can't change their name, contact email or categories); the
  form says so, and an admin changes it by SQL, as for invites.
- **The contact email is the sign-in address** (verified), which
  organisers can't change either; Stripe onboarding uses it.
- **A plainly rejected applicant can be approved by a link.** An admin's
  rejection of an application (not a takedown) leaves no durable record:
  `rejection_reason` and the reviewer are cleared when the applicant
  resubmits (`PATCH /organisers/me`), and nothing else logs it. So an
  applicant who was rejected, resubmitted (back to pending) and then gets
  hold of a link is approved by it, exactly as if they'd joined with a
  fresh account (which a rejection never prevented). A takedown, which is
  logged (`suspended`), is refused, pending or not. Admins who don't want
  a rejected applicant on Sheltüh shouldn't send them a link; if one is
  approved this way, the `organiser_joined` email says so and a takedown
  removes them.
- **The joined email can be lost in one narrow race**: if a worker is
  sending a pending application's review email at the moment a link
  approves it, the join's `organiser_joined` job is skipped (one active job
  per organiser) and the review email's worker skips its own (no longer
  pending). The organiser still shows in the approved list with its
  `invite_accepted` log entry.

## Releasing more tickets

A published event can't be edited by its organiser (only an admin's
`admin_edit_event` changes it), but a sell-out is the moment an organiser most
wants to add capacity, so they have one narrow edit: raise the total of a
general admission ticket type
(`lib/server/handlers/ticket-release.ts`, `private.release_tickets`,
`supabase/migrations/20261113000000_release_tickets.sql`,
`components/dashboard/ReleaseTicketsPanel.tsx`, shown in the locked view of a
published event at `/dashboard/{eventId}`).

- **Rules** (the function rechecks all of them under locks; the handler only
  authenticates, checks the organiser is approved and validates the number):
  the caller's own event (another organiser's, an unknown event or ticket type:
  404); the organiser approved (a taken-down organiser: 403, and its events
  are unpublished anyway); the event `published`, not ended, ticketed on
  Sheltüh (409 otherwise); the ticket type not seated (409: a seated tier's
  capacity is its seats, set by the seat map); the new total strictly above the
  current one (never lower, never equal: 400 `fieldErrors.quantityAvailable`)
  and at most `MAX_TICKETS_PER_TYPE` (100,000). Creating a ticket type has no
  upper bound beyond a whole number of 1 or more, so this cap is new, for
  releases only. Nothing else changes: not the price, fee policy, name,
  description or `quantity_sold`.
- **Concurrency.** Locks in a fixed order: organiser (share), event (no key
  update), ticket type (update). `fulfil_order` and seat holds share-lock the
  event and then lock ticket types, so a purchase and a release serialise
  either way and `quantity_sold <= quantity_available` still holds
  (`ticket_types_not_oversold`). Two releases of the same number at once: one
  lands, the other is `not_increase`. An unpublish in flight wins
  (`not_published`). Tests on real Postgres cover each.
- **Waitlist.** Nothing new: raising `quantity_available` leaves more tickets
  left than before, which fires `ticket_types_waitlist_release_update`
  (deferred to commit), and `private.notify_waitlist` queues the "Tickets are
  available again" emails (see "Waitlist": up to 3 people per ticket left,
  each person at most once per 12 hours, so a second release inside the window
  tells nobody twice). The handler calls `sendWaitlistEmailsSoon` after a
  successful release, as an admin's capacity edit does.
- **Audit.** An `edited` entry in `event_moderation_log` (the action an
  admin's edit uses; no new enum value, no new table) by the organiser's own
  account, with `changes.ticketTypes {old, new}`: only the changed tier
  (`[{id, name, quantityAvailable}]`), because every event read aggregates the
  event's whole log, so an entry must stay small (an admin's edit logs the
  whole list; ticket types are capped at 20 per event and descriptions at 300
  characters, `requireTicketTypes`, so even that is bounded). It appears in the organiser's and admins' `moderationLog`; the
  organiser's own entries show their account id, not "Sheltüh team".
  The event's `updated_at` moves, so an admin's edit made from an earlier
  version is stale (409) and can't silently lower the number again.
- **Rate limit.** 30 releases an hour per organiser account
  (`take_rate_limit`, bucket `ticket_releases`) and 10 per 24 hours per event
  (`take_event_rate_limit`, same bucket name), so one event's log can't be
  grown without bound; 429 with `Retry-After` 86400 (one answer for both
  limits, so the longer window; see "API").
- **Record.** `EventRecord.ticketsSold` (ticket type id → sold, the
  organiser's and admins' shapes only; `toPublicEvent` doesn't carry it) feeds
  the "sold / total" in the UI.
- **Not built.** No notification to admins (the log entry is visible in the
  admin event view). No decrease, no seated tiers (change the seat map), no
  new ticket types, no price changes on a published event.

## Sequential ticket releases

An organiser can make a general admission ticket type wait for the one above
it: "Opens when the ticket above sells out" (owner request; a launch needs
Early bird, then Second release, then Final release, each only when the last
is gone). Order is `ticket_types.position`; the setting lives on the
dependent tier (`opens_after_previous`, never the first, never a seated one:
`ticket_types_lock_not_first`, `ticket_types_lock_ga_only`)
(`supabase/migrations/20261117000000_ticket_release_lock.sql`,
`lib/server/handlers/ticket-lock.ts`, `private.ticket_type_locks`,
`private.set_ticket_lock`).

- **Waiting.** A tier is waiting while `opens_after_previous` is set, there is
  a tier above it, and something in that tier is free to buy: it has no
  `sold_out_at`, and its unsold tickets less those held by live checkouts
  ("General admission holds"; seats for a seated tier) are more than 0.
  `private.ticket_type_locks(event)` is the only definition; everything below
  calls it. `sold_out_at` is sticky (trigger `ticket_types_sold_out_at`, never
  cleared), so releasing more of the first tier, or a refund giving a ticket
  back, doesn't shut the next tier again. A chain waits link by link: the
  third tier opens when the second sells out, and the second is waiting for
  the first.
- **Held isn't sold.** While everything left above is in people's checkouts,
  the next tier opens, so one abandoned checkout can't stop an event's
  sales. If a hold ends unpaid, the first tier can be bought again and the
  next waits again (`sold_out_at` is set only by real sales). An order
  already made keeps going: a retry of it isn't checked again. On a database
  without the holds migration only sold tickets count, as before.
- **Enforcement.** The `orders_tiers_open` trigger (before insert on
  `orders`, after `orders_sheltuh_only`; it share-locks the event itself too,
  so it never depends on trigger order) refuses
  an order with a waiting tier in its line items (`check_violation`,
  constraint `orders_tiers_open`): paid, free (member or guest) and
  `hold_seats` alike. The checkout reads the locks first (`assertAvailable`)
  and answers 409 `code: "ticket_locked"` naming the tier it waits for; a
  trigger refusal (a toggle racing the checkout) maps to the same code.
  `fulfil_order` is unchanged: an order made before the tier was locked still
  fulfils. A guest's free order confirmed after a tier was locked is
  fulfilled too.
- **Setting it.** Two ways. In the ticket types an editor saves
  (`opensAfterPrevious` on a `TicketTypeInput`; drafts, and an admin's edit):
  absent keeps the stored value, a boolean sets it, `true` on the first ticket
  is a 400 (`fieldErrors["ticketTypes[0].opensAfterPrevious"]`), `true` on a
  seated tier a 400 (`ticketTypes[i].opensAfterPrevious`), and a seat map
  can't put seats on a waiting tier (400 `template…`). `replace_ticket_types`
  forces the first position to false (reordering can't leave the first tier
  waiting). A flag-only admin edit is a change (logged `edited`, not
  `unchanged`). And on a published event, by the organiser alone:
  `PUT /events/{id}/ticket-types/{id}/lock` (`set_ticket_lock`), allowed even
  when the tier has sales (it only affects new orders), with the rules in
  the function's table row. Another organiser's event or an unknown tier is a
  404.
- **Reads.** A ticket type in an event record carries `opensAfterPrevious`
  (only when true) and, while it is waiting, a read-only
  `opensAfter {ticketTypeId, name}` (public, organiser and admin shapes; built
  in `EVENT_COLUMNS`). The public shape's `soldOut` is unchanged, and a
  waiting tier is never sold out. The UI's "From" price and free-ticket
  counts skip waiting tiers (`pricedTicketTypes`).
- **Not built.** No waitlist email when a tier opens. No locks on seated tiers
  or on external events. No order other than `position`: reordering keeps the
  setting on the tier, which then waits for whichever tier is now above it.
- **Accepted risks.** `sold_out_at` is never cleared, so a tier that sold out
  once keeps the next one open (by design: refunds don't re-lock). A free
  tier above a paid one can be emptied by the free-ticket abuse "Free tickets"
  accepts (catch-all inboxes), which opens the paid tier below for good; the
  organiser can still turn the lock off or release more of the free tier, but
  can't re-arm it. Pending guest free orders and open paid sessions made
  before a lock was turned on still complete (the toggle is for new orders).

## Group tickets

A ticket type that admits several people: "Group of 4", A$120 for 4 (owner
request, 4 Nov 2026). One purchase, one price, one ticket (code, QR) per
person (`supabase/migrations/20261120000000_group_tickets.sql`,
`lib/ticket-groups.ts`, `lib/group-tickets-flag.ts`).

- **Owner decisions.** Paid tickets only; dark-launched behind
  `NEXT_PUBLIC_GROUP_TICKETS` (authoring only: the editor hides it and the API
  refuses `admits` above 1 with a 400, unless an edit sends the value a tier
  already has, so an event that has a group ticket stays editable); at most 20
  people per order per ticket type; general admission on an event without a
  seat map only (seated "N seats together" is version 2); "From" prices skip
  group tickets while a single is on sale.
- **The model.** `ticket_types.admits` (1 to 10, default 1). Capacity stays in
  **people**: `quantity_available` is the people the type admits in total
  (a multiple of `admits`: `ticket_types_admits_multiple`), and one group sold
  adds `admits` to `quantity_sold`. So sold-out, the sequential release
  (`ticket_type_locks`, `sold_out_at`), the waitlist, door counts, `remaining`
  and `ticketsSold` are unchanged and are in people. Constraints:
  `ticket_types_admits_range` (1 to 10), `ticket_types_group_paid` (above 1
  needs a price) and `ticket_types_admits_ga_only` (not seated).
  `ticket_types_admits_frozen` refuses changing `admits` once the tier has sold
  tickets or the event has an order that can be paid
  (`private.event_has_payable_orders`).
- **Orders.** `OrderLineItem.quantity` counts groups; the line snapshots
  `admits` (only above 1) from the database's own ticket type in
  `parseCheckoutLineItems`, never from the client. The cap is
  `quantity x admits <= 20` (`MAX_PEOPLE_PER_TYPE`; a single ticket still 20).
  `assertAvailable`, `openOrderState` and the payment page compare people, and
  say what's left in groups.
- **Fees.** Unchanged, and once per group: 6% of the group's price plus A$0.50
  (`lib/fees.ts`, `orderTotals`, Stripe's "Booking fee" line,
  `application_fee_cents`). Stripe's line says "Admits 4" as its description.
  "Save A$22.70" in the UI is `4 x` the cheapest single on sale (with at least
  4 left) at its buyer total, less the group's buyer total
  (`groupSaving`), shown only when above 0.
- **Fulfilment.** `private.fulfil_order_detailed` takes `quantity x admits` of
  `quantity_sold`, only from a ticket type whose `admits` is still the
  snapshot's (otherwise the SH409 path: `oversold_refund_required`, refunded in
  full as any order that can't be fulfilled), requires exactly one issued
  ticket per person (a plain error otherwise: nothing refunded, a bug), and
  stamps `tickets.group_size`. `record_payment_refund` gives the people back on
  a full refund. **Refunds are whole-order only**: there is no refunding one
  person of a group; a partial refund opens the usual `partial_refund`
  exception (docs/supabase-setup.md).
- **Tickets.** One ticket per person; each person's code and QR are their own,
  and the door admits them one at a time (`check_in_ticket` is unchanged).
  Which person of the group a ticket is, is derived, not stored:
  `withGroupPositions` numbers the tickets of a type in the existing order
  (type, code) in groups of `group_size`, so the ticket page, the email and the
  wallet passes agree. The door doesn't use it: `check_in_ticket` is unchanged,
  so a scan shows the order's "Ticket n of N" and the ticket type's name, not a
  place in a group (adding one needs a new migration; not built). It is
  `CustomerTicket.group` / `IssuedTicket.group` `{position, size}`, and the
  email and passes say "Group of 4 (2 of 4)" (`ticketNameWithGroup`).
- **Authoring.** `TicketTypeInput.admits` (absent keeps the stored value, as
  `opensAfterPrevious`); `replace_ticket_types` and `admin_edit_event` carry it
  and log it only when above 1. Group tickets and a seat map are refused
  together in both directions, **enforced in the handlers** (400:
  `withSeatedCapacity` for the event's ticket types, `parseSeatMapTemplate` for
  the map). The database's `ticket_types_admits_ga_only` covers seated tiers
  only (a seated tier can't be a group), so it is not a backstop for an event:
  a concurrent edit racing a map upload could leave a general admission group
  ticket next to a seat map. That still works (the tier is sold as a quantity,
  the seated tiers by seat), so it is accepted, not repaired. Releasing more tickets
  takes people, so a quantity that isn't a multiple of `admits` is a 400
  (`ticket_types_admits_multiple`).
- **Analytics.** Tickets (`ticketsSold`, orders' ticket counts, tracking links)
  are people; money is per ticket, so a group's gross is its price times the
  groups sold.
- **Not built.** Free groups, seated groups, refunding one person, a per-person
  price or name, a minimum group size to book.
- **Rollback.** Reversible until a group order exists (the migration's
  header); after that, roll forward only (an older build refunds group
  checkouts and fails their webhooks: docs/supabase-setup.md, "Group tickets
  (incident runbook)"). Switching the flag off only stops new group tickets:
  to stop a live one selling, unpublish the event or sell out the tier.

## Ticket transfers

"Send ticket to a friend" (`supabase/migrations/20261203000000_ticket_transfers.sql`,
`lib/server/handlers/ticket-transfers.ts`, `lib/server/ticket-transfers.ts`,
`lib/ticket-transfer-rules.ts`). Dark-launched behind
`NEXT_PUBLIC_TICKET_TRANSFERS` (`lib/ticket-transfers-flag.ts`): off stops new
sends only; offers already made can be viewed, accepted, declined and
cancelled, received tickets keep working at the door, and sent tickets stay
sent. Built in stages: the database, the API, the door, the redaction, the
UI, the emails, the organiser's view and the admin log (below) are in;
reminders to holders and recipients' wallet passes follow.

**The emails** (`lib/server/ticket-transfer-email.ts`, on the shared 1120 kit
`lib/server/email-kit.ts`, to Latte's frames; the ticket is the ticket
email's own poster ticket, `ticketCard`, Figma "Ticket email v3"). Each is an outbox job
(`transfer_offer`, `transfer_accepted`, `transfer_declined`,
`transfer_expired`, `transfer_ticket`), drained after the organiser emails in
the cron and, kind by kind, straight after a send, accept or decline
(`sendTicketTransferEmailsSoon`: the five kinds share one `DRAIN_BUDGET_MS`,
30 s, so the routes' `maxDuration` of 60 s covers the whole run). The names
quoted in them are held to the person-name rules (`parsePersonName`) and,
for the sender's and the holder's, refused if only Sheltüh may use them
(`isReserved`, as for member names: "Sheltüh Support", "Admin"):
- **The offer**, to the address typed: the poster ticket *locked* (a faded
  pattern that doesn't decode, `public/email/ticket/qr-locked.png`, checked
  with ZXing; no code of any kind; no organiser's ticket note, which is for
  holders), Accept and Decline
  (`/tickets/accept#token=…`, `&decline=1`), "How it works", "Don't forward
  this email: whoever accepts first gets the ticket.", the event's details
  ("View event page"), host and "Before you go" (the organiser's rows as plain
  lines, "Entry: …", as Latte draws the box). The link's token (32 random bytes) is minted per
  attempt by the worker, its hash stored first; earlier copies stay valid.
- **Accepted** (who now holds it, the accepting address masked only when it
  isn't the one typed), **declined** and **expired** (the QR still works;
  "Send to a friend" until the cut-off; if the ticket was checked in
  meanwhile, only "It's been checked in at the door, so it can't be sent
  on."), to the order's current
  `buyer_email` (a holder's re-send: the address they accepted with).
- **The recipient's ticket**, to the accepting account's address, in the
  offer's pattern: "From {sender}", "Your ticket to {EVENT}.", the live poster
  ticket with their issued code and its QR (`cid:`), their
  received page, the details and "Before you go"; no order, amounts, or
  "ticket n of N". Its footer, like the offer's, names the sender ("…because
  {sender} sent you a ticket on Sheltüh.").
- **The buyer's ticket email** (built or resent after the send) shows a sent
  ticket as sent ("Sent to {name} · accepted {date}", "This QR code no longer
  works"): no code, no QR, no wallet link; the wallet badges are the first
  ticket still theirs; numbers are kept. It offers "Send a friend their
  ticket" only while sending is open (`ticketSendingOpen`: the flag, the
  ticket's price allowed, before the cut-off). Accepted risk (owner decision,
  14 Dec 2026, "all QRs in the email"): the buyer's original ticket email,
  sent before the transfer, keeps every ticket's original QR; the door refuses
  a sent-on ticket's old code as `transferred`.

Every kind is checked against its transfer's state when the job is read and
again straight before the mail provider (`stillToSendTransfer`: the lease,
and an offer still pending, unexpired and before the cut-off with its order
paid and event published; a decision still that decision, to the sender's
current address, and for declined and expired the ticket still the sender's
(`SENDER_STILL_HOLDS`: the order paid and no current holding but the sender's
own, so a late notice never says "Your QR code still works" after the ticket
was sent again and accepted, or refunded) and not sent again since
(`NOT_SENT_SINCE`: no later offer of the ticket, including a send that
expired this overdue offer in its own transaction); a ticket still the
current holding of a paid order): a change meanwhile defers it a minute, and
the next read skips it. No token is minted for an offer that isn't open: the
insert itself checks the offer's state. Names are escaped as quoted text; none
becomes a link. Logs name the job id only.

**The owner's rules** (`TICKET_TRANSFER_RULES`, each passed to the database
as a parameter, so a change is one line with no migration): paid and free
tickets; until 2 hours before the event starts (send and accept; accept reads
the event's current start, so an event moved earlier closes its offers); once
per ticket; recipients can't send it on; an offer lasts 72 hours or until the
cut-off, whichever is first; the sender can cancel before it's accepted. No
money moves through Sheltuh.

**Identity.** `public.tickets` rows and codes never change: `tickets.code`
stays the ticket's identity (its primary key, its "ticket n of N" place and
the check-in log's key). All transfer state is in `private.ticket_transfers`.
Accepting writes a new `issued_code` and `wallet_serial` on the transfer row.
The door admits a ticket's live credential: its current holding's
`issued_code`, else `tickets.code`. So every existing reader of
`tickets.code` (the order page, the wallet routes, the ticket email and its
resends, the email change's resend, reminders) can only ever see the original
code, which stops working once the ticket is accepted; the order page and the
wallet routes also leave a sent ticket out altogether (below).
`tests/server/ticket-transfer-invariants.test.ts` scans the source: only the
migration and the transfer modules read `issued_code`.

**Who may send** (owner decision D1): the paying browser (the order access
token in `x-order-access`) unless support has changed the order's email (the
token may be on a device the old address's holder uses; the API and, under
the order's lock, `create_ticket_transfer` / `cancel_ticket_transfer` refuse
it: `owner_only`), or a signed-in account with a verified email equal to the
order's `buyer_email`, ignoring case (never +tag or Gmail-dot folding). The
order's link alone sees only that a ticket is on offer or was sent, and can't
send or cancel; its 403 names the buying address masked only where the page
shows it (a settled order whose email was never changed). **Who may accept** (O1): any signed-in account with a verified email
(the recipient's ticket email goes to it), not necessarily the address it was
sent to: the link's token is the capability (hashed at rest, one acceptance,
an expiry, never logged, lookups rate-limited). Not the buyer's own account
(by email), nor the sender's (`own_ticket`). The account that accepted, its
email then, the name it confirmed and when the organiser notice was shown are
recorded. Declining needs no sign-in.

**The ticket page** (`GET /orders/by-session/{id}`, and every answer that's
its order: `ticketPageOrder`): each ticket has `ticketNumber` (type, then
code: stable whatever is sent on, and the wallet routes' `?ticket={n}`); an
offer in progress is the ticket's `transfer` (its status and expiry; with
control also its id, the recipient's name and masked address, and
`canCancel`); a ticket sent and accepted moves to `transferredTickets` with
when (with control also the confirmed name, and the accepting address masked
only when it isn't the one the sender typed, D4), and never a code (the SQL leaves the code out; the mapper drops any entry
with `sent` from `tickets` too). While the flag is on, `transfers` says
whether this request may send (`sign_in`, `closed`, `unlisted`) and each
ticket's `canSend`. With control (and only then) it also carries the
buyer's name, `buyerName` (never once support has changed the order's
email, and not for the paying browser after the event ends: see "Organiser
orders"); control is worked out at most once per answer, and only when the
order may show a name or sending needs it. The wallet routes 404 a sent ticket's number (looked up by
number, not position, and the serial query excludes it), and every other
ticket keeps its number and serial.

**The recipient** sees only that ticket: the offer (`TicketOffer`), and once
accepted their received ticket (`ReceivedTicket`, by the transfer's id, the
accepting account only) with their own code while it's valid, a transfer
reference (`#` + 8 hex of the transfer's id) and never the order's id or
reference, the buyer's name or email, amounts or the order's other tickets.
My tickets (`GET /me/tickets`) lists each ticket the account accepted on the
same terms, without the code: valid and upcoming while they hold it and the
event hasn't ended; `void` (and past) once its order is refunded or it's sent
on. One difference: a list card keeps the published event's public details
(date, venue, photo) when it's void, where the received page drops them. The sender's order card counts only the tickets they still hold, and is
past once every one has been sent.

**The door.** `check_in_ticket` looks a code up as a ticket's code, else as an
issued code. A scan whose credential isn't the live one is `transferred`
("Don't let in. This ticket was sent to someone else."; nothing marked, one
log row, described like `not_admissible`, decided under the ticket's lock and
before `not_admissible`). A scan row that names a ticket (every result but
`invalid`) keeps the scanned credential's last four (`scanned_last4`), shown
in the recent list and when undoing; `invalid` and undo rows, and rows from
before the migration, have none. A request id replayed with the ticket's
other credential is a `conflict`, as for another ticket. Older door clients
show an unknown outcome as Not verified (fail closed).

**Who's Going, GET /me and My tickets** use `member_held_tickets`: a member who gave
away every ticket for an event can't opt in, and their opt-in is removed when
the transfer is accepted (so they can't keep messaging its attendees); a
recipient can opt in; `upcomingCount` counts held tickets (given-away ones
out, received ones in), and My tickets' `section` is upcoming only for them.

**The organiser and support.** The event's Orders view lists each order's
tickets sent on with their current holder's name and email, under the buyers'
rules and the holder's own notice (`holders`: "Organiser orders"); pending
offers aren't shown. Support's log is `/admin/ticket-transfers`
(`components/admin/TicketTransfersAdmin.tsx`, linked from the admin hub and
from Emails' "Find an order"): every offer newest first, or an order's or a
transfer's by its reference (`?reference=`), status in words, the sender, the
recipient's and the accepting address masked only, and "Cancel offer" with a
reason for one still waiting (an accepted one can't be undone in v1).

**Refunds** (D9): a refund of the buyer's order voids the recipient's ticket
(the order isn't paid: `not_admissible` at the door, `void` on the received
page). The recipient isn't emailed in v1.

**Expiry** is lazy (a send expires the ticket's overdue offer first; an
accept of an overdue one expires it) and swept by the email cron
(`expire_ticket_transfers`, 200 a run), each queueing the sender's
`transfer_expired` email.

**Limits** (`TICKET_TRANSFER_LIMITS`): sends 20 an hour per client, 10 a day
per order, 10 a day per signed-in account; 3 offers a day per recipient
address across all senders (bucket `ticket_transfer_to:` and 40 hex of
`email_recipient_hash`, the bucket's 64-character limit); 300 offers a day
platform-wide (the shared Workspace SMTP quota); views 60, accepts 30,
declines 30 and cancels 30 an hour per client; accepts 10 an hour per account;
admin cancels 30 an hour; 5 offers per ticket (any outcome), 20 pending per
signed-in sender, 10 received tickets per account per event. The per-client
limits fail open, logged, without a client IP or `STRIPE_WEBHOOK_SECRET`.

**Locks**: event (share), order (share), ticket (update), transfer (update),
then outbox and rate-limit rows, in every step; the rate-limit hits last,
rolled back with any refusal. `check_in_ticket` takes the same prefix;
`record_payment_refund` takes the order first (for update), so a refund and a
transfer step serialise on the order; the sweep locks transfer rows only, with
`skip locked`. An accept first takes a transaction advisory lock on its
account (`ticket_transfer_accept:` and the user id), before any row lock (so
it can't join a lock cycle): one account's accepts run one at a time, and the
held cap (10 per event) is enforced exactly. The pending cap (20 per sender)
isn't locked: two sends of different tickets at the same instant can both
pass it, bounded by the account's 10 sends a day. A signed-in sender's or
canceller's email is re-checked against the order's `buyer_email` under the
order's lock (`owner_only`), so an email change after the API's check can't
let the old address's account through. `tests/server/ticket-transfer-races.test.ts`
(real Postgres) races accept against accept, cancel, decline, a check-in, a
refund, an opt-in and the sweep, two accepts of one account at the cap less
one, and two sends.

**The UI** (Latte's 1120 frames; the full ticket is the poster ticket, `components/tickets/FullTicket.tsx`, which the emails draw too since Dec 2026):
- **Sending**, on the ticket page (`/checkout/success`, `components/CheckoutConfirmation.tsx` and
  `components/tickets/MyTicketView.tsx`): Manage order's "Send ticket to a friend" and the full-screen ticket's
  Send, for a ticket the API says `canSend`, open `components/tickets/SendTicketDialog.tsx` (the 480 dialog
  from 768, the bottom sheet below: their name, their email, the sender's own name, and a Privacy Policy link).
  A ticket on offer keeps its QR with a "Waiting for Sam to accept" strip and Cancel; a sent one is the
  Transferred ticket card (no code). A toast (`components/ui/Toast.tsx`) confirms a send or cancel. Signed in,
  the page's `GET /orders/by-session/{id}` also sends the account's bearer token (`getOrderBySession`'s
  `getToken`), so the buyer signed in with the buying email gets control, and the order is read again
  (quietly) when an account signs in after it was read. Without control, Manage order's row says to sign in
  (or switch account) with the buying email; the order id waits in this tab's sessionStorage under
  `sheltuh:return-order` (`lib/ticket-transfer-return.ts`), and the sign-in's `next` carries only
  `/checkout/success?send={n}` (never the order id: OAuth puts `next` in Supabase's redirect URL). `?send={n}`
  brings ticket n into view and opens Send for it once the order says it can be sent.
- **Accepting**, `/tickets/accept#token=…` (`app/(account)/tickets/accept`, `AcceptTicketFlow`), in the
  account frame: the token is read from the fragment (`useFragmentToken`, `lib/link-token.ts`; `&decline=1`
  from the email's Decline opens the decline question) and taken out of the address bar, then kept only in
  this tab's sessionStorage under `sheltuh:ticket-offer` for the sign-in round trip: never a query string,
  cookie or localStorage. It's forgotten once used, once the server says it can't be, and on the person's own
  Sign out (`AuthContext.signOut`, global); the page's Switch account signs out locally and keeps it. Opening
  only reads (`POST /ticket-transfers/view`). The full ticket shows with its QR locked (a placeholder that
  encodes nothing, and no code of any kind). Signed in: "Your name" (shared with the organiser, said so) and
  Accept, then `/tickets/received/{transferId}` (`ReceivedTicket`, account-gated: the recipient's own QR, no
  order data, the transfer's reference).
- **Headers and analytics**: `next.config.ts` sends `Referrer-Policy: no-referrer` and
  `X-Robots-Tag: noindex, nofollow` for `/tickets/accept` and `/tickets/received/:path*` (and their pages'
  metadata says the same). Analytics never keeps a fragment, and replaces the id in
  `/tickets/received/{id}` with `[transferId]` (`sanitizePathname`, `lib/analytics-privacy.ts`).

### Accepted risks (ticket transfers)

- **A forwarded or leaked offer link** (O1, the owner's choice): whoever
  accepts first with any verified account gets the ticket, and in v1 it can't
  be undone. Mitigations: one acceptance; 72 hours or the cut-off; the sender
  can cancel until then; the sender is told who accepted (masked address when
  it differs); the token only ever in a fragment, hashed at rest and never
  logged; the limits above. The data model supports an admin reversal later
  (a new transfer back to the buyer superseding the holding).
- **Resale and refund fraud** (D9): sell, send, then get refunded voids the
  recipient's ticket. Recipients can't send on; organisers and support see
  transfers (the organiser's Orders view and the admin log); the ToS covers
  resale (the owner's wording).
- **Static wallet passes** keep showing the sender's old QR; the door says
  "sent to someone else".
- **Code collisions**: issued codes and new ticket codes share one space
  (the unique index, accept's check and `tickets_code_not_reissued`); an
  insert and an accept of the same 40-bit value at the same instant is a
  negligible race.
- **Deploy order**: the ticket page's query reads `private.ticket_transfers`,
  so the migration must be applied before this release runs (it is additive:
  the previous release runs with it applied).
- **A deadlock between an accept and the buyer deleting their account at the
  same instant** is possible (the deletion locks the account, then its
  profile, then sets the transfer's `sender_user_id` to null; the accept
  locks the transfer, then the buyer's profile, to serialise with
  `set_going`, and removes their Who's Going row): Postgres aborts one. An
  aborted deletion is a 503 `try_again` with `Retry-After` (`DELETE /me`, see
  "Account deletion"), with nothing changed; the member tries again.
- **Typed details** (the sender's and recipient's names, the recipient's
  address) are kept on accepted offers; support can blank them on any decided
  offer on request (`details_redacted_at`, placeholders only, once;
  `docs/supabase-setup.md`).
- **Admin list's sender**: a buyer whose account was deleted since reads as
  the paying browser.
- **`member_held_tickets` isn't inlined** (it pins `search_path`), so
  `set_going` reads all of one member's held tickets to ask about one event:
  bounded by one person's tickets.
- **Privacy**: new personal data: the sender's typed name; a third party's
  typed name and email (deleted 30 days after the event unless accepted); the
  holder's confirmed name and email (shown to the organiser, with notice,
  for 12 months after the event). Support withdraws a holder's details on request
  (`holder_details_withdrawn_at`, `docs/supabase-setup.md`). The Privacy
  Policy wording is the owner's.


## Event reminders

One email to each ticket holder the day before an event, or the morning of it
(owner request, Nov 2026;
`supabase/migrations/20261118000000_event_reminders.sql`,
`lib/server/event-reminder-email.ts`, `deliverEventReminder` in
`lib/server/email-outbox.ts`, `queueEventReminders` in
`lib/server/handlers/email-outbox.ts`). It reuses the SMTP email outbox: a new
job kind `event_reminder`, one job per recipient, no new cron route.

- **Who.** The buyer of a `paid` order of a published, Sheltüh-ticketed event
  of an approved organiser. A partly refunded order stays `paid` and is
  reminded; pending, failed, refunded and oversold orders are not; free
  member orders and confirmed guest orders are paid orders and are included;
  an unconfirmed guest order is not. External-ticket events have no orders,
  so none. One reminder per person per event: the recipient is identified by
  `private.email_recipient_hash` (SHA-256 of `private.email_key`: lower-cased,
  no `+tag`, Gmail dots folded), and of a person's orders the oldest is used
  (its ticket page is the button's link).
- **When.** `private.queue_event_reminders(p_limit, p_now, p_from_hour)` runs
  at the start of every run of the email cron route (like
  `queue_member_welcomes`). An event is eligible once it starts more than 3
  hours from now and before the end of tomorrow **in its own time zone**
  (`events.time_zone`): the end of tomorrow is local midnight of the day
  after, converted back to an instant, so it is exact across daylight-saving
  changes (a 25- or 23-hour day) and for zones like Perth (UTC+8, no
  daylight saving) and Lord Howe (UTC+10:30/+11, a 30-minute change). A 50
  hour bound on `starts_at` lets `events_status_starts_idx` prune the scan.
  An order must be at least 6 hours old (the ticket email isn't followed by a
  reminder minutes later); a buyer who comes later is reminded in a later run
  if their order is 6 hours old while the event is still more than 3 hours
  away, otherwise gets none. `p_from_hour` (`Deps.eventReminderFromHour`:
  `EVENT_REMINDER_FROM_HOUR`, default 8) holds events that are *tomorrow*
  (not today) until the event's local clock reaches that hour. With the
  5-minute runner (`vercel.json`, Pro), the reminder for a Friday-night event
  goes out from 8 am on Thursday in the event's own zone, never just after
  midnight (owner decision, Nov 2026: a morning reminder the day before). An
  event that is already today never waits: an order that turns 6 hours old
  after local midnight for an event that morning can still be reminded in the
  night (rare; docs/schedules.md).
- **Once.** `private.event_reminders (event_id, recipient_hash)` is unique and
  the outbox job hangs off it (`email_outbox.reminder_id`, unique); the row
  and its job are inserted by one statement, under a transaction-level advisory
  lock (a run that finds another in progress queues nothing). Parallel cron
  runs, repeated runs and a purge of sent jobs (90 days) cannot produce a
  second reminder; the records are deleted 12 months after the event ended
  (`purge_operational_data`).
- **Sending.** `lease_outbox_jobs` is unchanged: without a kind it leases only
  the original allowlist, so an older release never takes an `event_reminder`
  job. The drain order is ops alerts, the original kinds, the admin kinds,
  onboarding, then `event_reminder` and `holder_message`, and last
  `host_sale` (at most 20 a run). The two before it are within a shared
  sub-budget: of a run's `maxJobs` (100) they may take at most 60% (60)
  between them (`BULK_SHARE_OF_DRAIN`), so a day-before burst can never take a
  run's whole budget from ticket, waitlist, review or onboarding emails, which
  are leased first. A drain for one named kind (a message's own send) is not
  cut. At send time the data is read
  again and the job is skipped (recorded as failed, never retried, logged at
  info) if the person has no paid order for the event any more, the event was
  unpublished, has started, or moved further than 50 hours off, the organiser
  isn't approved, or the address isn't a plain one. If only the order the
  reminder was queued for was refunded, the person's oldest other paid order
  for the event (same recipient hash) is used instead, for the address and the
  ticket page: a holder who still has tickets is not left without a reminder.
  The event title, venue and address in the email are cleaned
  first (`subjectLine`: control, invisible and bidi characters become a space,
  so line breaks go too). The platform sends at most 800 reminders a day
  (bucket `event_reminders_daily`): past it a job is put back an hour without
  using an attempt. Logs carry the job id only.
- **The email.** Subject "Today: {title}" or "Tomorrow: {title}" (decided at
  send time from the event's own calendar day), on the shared layout
  (Latte's 1120 "Reminder (day before)" frame): the compact ticket card, the
  event's date and time in its zone with Google / Apple / Outlook calendar
  links, the venue and address with "Get directions", an "Open your ticket"
  button (the order's ticket page), "Need a hand?", and a footer saying why
  the reader got it ("You're getting this email because you have tickets for
  this event."). It no longer names or links the organiser. Sent with
  `Auto-Submitted: auto-generated`, no `List-Unsubscribe` and no unsubscribe
  link.
- **Spam Act 2003 (Cth).** A reminder about tickets the reader bought is
  service information, not a commercial electronic message: it carries no
  promotion and no offer. It is sent once per event with no opt-out; the
  footer says why. Anything promotional must not go through this path.
- **Deploy.** The cron tolerates `undefined_function` from
  `queue_event_reminders` (a deploy window with the new code on the old
  schema): it warns once and carries on. Any other error is logged as a fixed
  message with the SQLSTATE only and never stops a ticket email.

## Messages to ticket holders

An approved organiser sends one short plain-text email about their own event
to everyone holding a ticket for it, without this feature ever showing an
address (owner request, Nov 2026; the Orders view, a separate feature, shows
buyers' names and emails: see "Organiser orders";
`supabase/migrations/20261118000100_ticket_holder_messages.sql`,
`lib/server/handlers/holder-messages.ts`, `lib/server/holder-message-email.ts`,
`deliverHolderMessage`, `lib/api/holder-messages.ts`). Sheltüh sends it from
its own address with **no Reply-To** (a reply would expose the buyer's
address).

- **Routes.** `GET /api/events/{eventId}/holder-messages` (the audience size,
  whether a message can be sent now, the allowances left, and the event's
  history: never an address). `POST` the same path
  `{requestId, subject, body, attest: true, expectedRecipients}`: 201
  `{messageId, recipientCount, createdAt, replayed: false}`; a repeat of a
  `requestId` already sent for the event is 200 with `replayed: true` and
  changes nothing. 400 `fieldErrors` (`requestId`, `subject`, `body`,
  `attest`, `expectedRecipients`); 401; 403 not an approved organiser; 404
  another organiser's event, an unknown event or a malformed id; 409 with
  `code` `not_published`, `external`, `outside_window`, `no_recipients`,
  `too_many` or `audience_changed` (with `audienceCount`); 429 with `code`
  `event_day_cap`, `event_total_cap` or `rate_limited`. Admin
  (`requireAdmin`): `GET /api/admin/holder-messages?eventId&cursor&limit`
  (no bodies), `GET /api/admin/holder-messages/{id}` (text and counts) and
  `POST /api/admin/holder-messages/{id}/cancel` (stops it; 200 also when
  already stopped).
- **Holder.** Same as reminders: the buyer on a `paid` order, once per inbox
  (`private.holder_message_audience`, the single definition used by the send
  and the read). The organiser confirms the count they saw
  (`expectedRecipients`); a different count now is 409 `audience_changed`
  carrying the current one.
- **One atomic step.** `private.send_holder_message` locks the organiser (share),
  then the event (no key update), as `release_tickets` does; proves ownership
  (a null actor, another organiser's event: `not_found`, a 404), returns a
  repeat of the `requestId` as it is, then rechecks under the locks:
  approved, published, Sheltüh-ticketed, now before the event's end plus 2
  days (it may be sent before the event starts), 1 to 1000 recipients, the
  expected count, and the caps; then inserts the message, its recipients
  (`holder_message_recipients`, a hash per address, never the address) and
  their outbox jobs. The caps (counted under the event's lock, so racing sends
  can't exceed them): 1 per event per rolling 24 hours, 3 per event in all
  (cancelled messages count), and 2 per organiser account per 24 hours
  (`take_rate_limit 'holder_messages'`, taken last so a refusal costs nothing).
- **Text.** Subject 5 to 100 characters, on one line; body 20 to 1500; plain
  text; no links or web addresses, no email addresses (an `@handle` is fine),
  no control, invisible or text-direction characters, no stacked marks
  (`parseMessageText`); checked in the handler and again by the table's
  constraints. Links and addresses are found by `lib/contact-detail.ts`
  (`containsWebAddress`, `containsEmailAddress`), the single definition used by
  the handler and by the compose form (`lib/holder-message-rules.ts`; there is
  no client copy to drift). Unlike the profile and bio filter in
  `lib/server/profile-input.ts` (a closed list of common TLDs, unchanged), it is
  open: after folding fullwidth forms, zero-width and other invisible
  characters and ideographic full stops, and undoing "[dot]", "(dot)", "{dot}",
  "<dot>", "[.]", "name . com", "name .ru", "name dot com" (the last two spaced
  forms only for a list of common TLDs, because " dot " and " . " are ordinary
  prose) and "[at]" / "(at)", it refuses a URL scheme, `www.`, any
  `label(.label)*.tld` with a TLD of two or more letters (or punycode `xn--`),
  any IPv4 address, and `a@b`. Times, prices and abbreviations are not matched
  (a digit or a lone letter after the dot, or a space: "Doors 7.30pm", "8.00",
  "A$12.50", "Level 2.5", "St. Kilda", "e.g.", "i.e.", "a.m."). A sentence run
  together without a space ("tonight.Bring ID") looks like a domain and is
  refused; that is the known false positive. IPv6 literals are not checked. The organiser also ticks "this is about the event, no
  promotion" (`attest`, stored as `attested_at`).
- **Sending.** One `holder_message` job per recipient, leased by name only
  (older releases never take one). The POST defers a drain of up to 100
  (`sendHolderMessagesSoon`); the rest go with the cron route. At send time
  everything is read again; the job is skipped, and the reason recorded on the
  recipient (`skip_reason`), if an admin stopped the message, the holder opted
  out of this organiser (see "Stopping messages"), they have no paid order for
  the event any more (another paid order of theirs is used if only the queued
  one was refunded), the event isn't published, the organiser isn't approved or
  the address isn't plain. A recipient already marked sent is not sent a
  second copy. The platform sends at most 600 a day (bucket
  `holder_messages_daily`): past it a job waits an hour without using an
  attempt. Logs carry the job id only, never an address or the text.
- **The email.** Subject "{event}: {subject}", the text escaped in a labelled
  block ("A message from {organiser}"), links to the organiser's page and a
  mailto Report link naming the message, and a footer: "Sheltüh sent this for
  {organiser}. You’re getting it because you have tickets for {event} on
  Sheltüh." (The footer used to say the organiser "can’t see your address":
  no longer true, since organisers see buyers' names and emails in Orders.)
  `Auto-Submitted: auto-generated`,
  no Reply-To. The event title and the organiser's name are cleaned
  (`subjectLine`) before they go into the subject, the heading, the labels and
  the Report link. Every message carries "Stop messages from {organiser}" (see
  below) and the `List-Unsubscribe` / `List-Unsubscribe-Post` headers; the
  reminder, which is service information with no organiser text, has neither.
- **Stopping messages.** Every message email has a per-recipient, per-organiser
  opt-out. The link in the body is `/holder-messages/stop#token=…` (a page
  under `app/holder-messages/stop` with a button, `components/holder-messages/StopHolderMessages.tsx`;
  the token is in the fragment, which browsers and mail scanners' fetches
  never send, and the page does nothing until the button is pressed).
  **Token scheme:** 32 random bytes, base64url (43 characters), made fresh
  for each email sent; only its SHA-256 is stored, in
  `private.holder_message_stop_tokens` (token hash → the recipient row), before
  the email is sent, as the waitlist and follower links do. No server secret is
  involved (there is none used for links), so nothing to rotate, and an
  earlier copy's link (a resend) keeps working. `POST /api/holder-messages/stop`
  `{token}` (public; the token is the credential) calls
  `private.stop_holder_messages`: it inserts `(organiser_id, recipient_hash)`
  into `private.holder_message_suppressions` (idempotent) and marks the inbox's
  unsent rows for that organiser skipped. 200 `{status: "stopped",
  organiserName?}`; 400 a malformed or missing token; 404 unknown. The same
  endpoint accepts the token in the query string with a form body
  (`List-Unsubscribe=One-Click`, RFC 8058) for mail clients' one-click button;
  that is what `List-Unsubscribe: <…/api/holder-messages/stop?token=…>` points
  to. `GET /api/holder-messages/stop?token=…` changes nothing: it answers 303
  to the confirm page with the token moved into the fragment (a malformed token
  is never echoed). A suppressed inbox is left out of
  `private.holder_message_audience`, so out of the audience count the organiser
  sees (a count that shrinks by one, nothing more), out of the next send (a
  stale `expectedRecipients` is 409 `audience_changed`) and out of any message
  already queued (`deliverHolderMessage` checks at send time). It applies to
  all of the organiser's events and to no other organiser. The suppression is
  kept as long as the organiser exists. The stop page is `noindex` with
  `Referrer-Policy: no-referrer`. Your tickets and Sheltüh's own reminders are
  not affected.
- **Organiser names.** The name an organiser gives (application, resubmission,
  an organiser link's join) can't contain control, invisible or bidi
  characters, and can't be one only Sheltüh may use: the member display-name
  skeleton check (`isReserved`: "Sheltüh", "Admin", "Support", "Moderator",
  with accents, lookalikes and spacing folded) is applied through
  `checkOrganiserDisplayName` (`lib/server/profile-input.ts`). A
  platform-managed organiser created by an admin (`POST /admin/organisers`) and
  an admin-written organiser invite get the invisible-character rule but not
  the reserved-name rule, because the platform's own organiser ("Sheltüh
  Presents") is made that way. Existing organisers are not rechecked. Names
  such as "Support Act" are caught by the word rule; an admin can create them.
- **Retention.** A message is deleted 12 months after it was sent, with its
  recipients and jobs.
- **Accepted risks.** An organiser could write something misleading in 1500
  characters of plain text: no links or addresses, the "from the organiser"
  label and the report link are the mitigation, and an admin can read and stop
  any message. A refund racing a send is rechecked per recipient at send time.
  The recipient rows' foreign key takes a key-share lock on each order that
  waits only for a transaction holding that order `for update` (a fulfilment
  or refund); those lock the order and then the event, a send the event and
  then the orders, so a cycle needs both on one paid order at once: Postgres
  aborts one (a plain 500; a retry works). The admin list has no search.

## Reserved seating

Optional seat maps for concert-style events (owner request, 21 Oct 2026;
the owner's planning notes, private; design `docs/design/seating.md`;
`supabase/migrations/20261101000000_reserved_seating.sql` and
`20261101000100_seat_holds.sql`; `lib/server/handlers/seating.ts`, the seated
branch of `lib/server/handlers/orders.ts`, `lib/seating/*`, `lib/api/seating.ts`).
General admission stays the default: its payloads and code paths are
unchanged.

- **The map.** Sections → rows → seats (`lib/seating/template.ts`, the one
  validator, run by the editor and the API): SVG user units (a seat is 24u),
  stage, focus point ("best seats" face it; never shown to buyers), section
  label anchors and row ends (filled in when left out), seat id (client-chosen,
  `[A-Za-z0-9_-]{1,40}`, unique), labels (section 1–40 characters, row 0–10,
  seat 1–10: letters, digits, spaces and `- ' ’ . & / ( ) # +`, NFC, no
  control or invisible characters), rotation, tier (one of the event's ticket
  types), kind (standard, wheelchair, companion), blocked. At most 10,000
  seats and 5 tiers (the database checks both). Bodies up to 1 MB.
- **Tiers.** Seats point at the event's ticket types, so fees, all-inclusive
  prices, orders, analytics, refunds and the waitlist keep working on ticket
  types. A tier with seats is `seated`: its capacity is its unblocked seats
  (a trigger, whatever is written; edits' quantities for it are replaced by
  the stored one), it carries `seated: true` in payloads, and it's sold only
  with seats (`fulfil_order` refuses an order whose seated lines don't match
  its seats). A mixed event's other tiers are general admission, bought as
  quantities beside the seats; they don't count towards the 10 seats.
- **Ready-made layouts.** The editor's "Start from a layout" builds a whole
  map in the browser (`lib/seating/layouts.ts`, pure): rows facing a stage,
  a centre aisle, stalls with angled side sections, curved rows, or a small
  room, scaled to about the number of seats asked for (each within its own
  range and the generator's 50 rows of 80), every seat on one chosen tier,
  with two wheelchair spaces and their companion seats in the front row.
  It's an ordinary template: saved through the same `PUT …/seat-map` and
  validator, so it adds no contract. No tables (the model has no table
  shape). Shown only while the organiser can change the map.
- **Who changes it.** The organiser, while the event is a draft (or
  rejected) that has never been approved: the map freezes at first approval,
  like the ticketing (and never once it has orders: the database functions
  refuse, whoever calls them). After that, admins only, any status, only while the
  event has no orders of any status (a pending order may hold seats), with a
  reason, logged `edited` with `changes.seatMap` (the organiser sees "Sheltüh
  team"). A map change bumps the event's `updatedAt`. Switching to external
  ticketing removes the map; a tier with seats can't be removed (409).
- **Public reads.** `GET …/seat-map?v={version}` is cached for a year at the
  current version (a new map is a new version: versions come from a sequence
  and are never reused); any other `v`, or none, is a `307` to
  `?v={current}` with `Cache-Control: no-store`, answered without reading
  the layout, so the full body is only ever served (and read) at the
  cacheable URL, and a guessed future version can't be cached with today's
  map. Before publishing, the owner and admins get the map at any `v`,
  never cached. `GET …/seat-availability`
  is a bitmap by seat position (`lib/seating/availability.ts`): sold, held and
  blocked are one state (decision 3), cached 5 seconds at the CDN; the seat
  page polls it every 10 seconds while visible. Before publishing, both are
  the owner's and admins' only (404 otherwise). `PublicEvent.seating` is
  `{version}` for a seated event and absent otherwise.
- **Holds.** Made when the buyer presses Checkout, in the same transaction as
  the pending order (`hold_seats`), all or nothing, for 20 minutes
  (`SEAT_HOLD.holdMinutes`): the checkout's 15-minute pay deadline, which is
  what buyers are told (`SEAT_HOLD.stripeMinutes`), plus 5 minutes for a
  payment made at the last moment to be confirmed. Stripe's page expires
  after 31 (its minimum is 30), an outer bound only. They are released at
  the pay deadline (the payment page's read after it, or the sweeper within
  2 minutes: "Checkout pay deadline"), otherwise expire lazily (an expired
  hold is simply free), and are released at
  once on a Stripe error at checkout (or no client secret from Stripe), the
  buyer going Back from the payment page (see "Back from the payment page"
  below; `POST /orders/by-session/{id}/cancel` expires the session first, so
  it can't be paid afterwards), `checkout.session.expired` and
  `async_payment_failed`. Hosted sessions created before embedded checkout
  have a `cancel_url` of `/checkout/cancelled?order={orderId}`, whose page
  calls the same route. Anti-hoarding (decision 5), per event: 120 holds
  per 10 minutes (`take_event_rate_limit`, bucket `seat_holds`), and at most
  the larger of 20 seats or 30% of the unblocked seats held at once; either
  is a 429 with the seats asked for. Every refusal (the cap, taken seats, a
  changed map) is decided before the counter and writes nothing, so only
  real holds count: refused attempts can't use up the allowance and lock
  buyers out.
  An event that has ended takes no hold (409 "This event has ended.", before
  the client's allowance is touched; `orders_not_ended` refuses the order in
  `hold_seats` too), but seats held before the end and paid for after it
  are still sold (see "Payment flow").
- **Per-client hold limit** (a manager decision;
  `20261103000000_seat_hold_client_limits.sql`, `lib/server/client-key.ts`,
  `SEAT_HOLD_LIMITS.perClient`). Before `hold_seats`, every paid seated
  checkout that makes a new order takes one attempt from its client's
  allowance (`take_seat_hold_attempt`, inside `begin_checkout_attempt`: a
  replay or a reused order takes none; see "Checkout idempotency"): 20 per
  event and 60 across all events per 10 minutes (fixed windows). Over either is a 429 `client_rate_limited` with
  the seats asked for ("You've started a lot of checkouts…"), and nothing
  else is written. Unlike the event's counter, every attempt that reaches
  `hold_seats` counts, refused or not: this is the bound on refused attempts
  per client. Attempts turned away before it (a seat visibly taken, a
  changed map, bad input), general admission and free seats don't count.
  Why these numbers: a buyer whose seats keep going retries a handful of
  times, so 20 leaves room for them and for a few buyers sharing one
  address (venue wifi, a phone network's shared address), while one client
  now needs at least six addresses to use up an event's 120; 60 bounds a
  client working through many events. The client is its IP address as
  Vercel reports it: the first hop of `x-forwarded-for` (Vercel overwrites
  that header, so it can't be spoofed there), else `x-real-ip`; an IPv6
  address counts by its /56 (many ISPs delegate a /56 to one customer, so
  anything narrower would let one client rotate through 256 keys), an
  IPv4-mapped one as IPv4. Only a keyed
  SHA-256 is stored (`client_rate_limits`), never the address; the salt is
  derived (HMAC, labelled `sheltuh/client-key/v1`) from
  `RATE_LIMIT_SECRET` when that is set, else from `STRIPE_WEBHOOK_SECRET`
  (which paid checkout needs anyway, and what every key was salted with
  before `RATE_LIMIT_SECRET` existed; `lib/server/client-limits.ts`
  `rateLimitSecretOf`, the one place every client and order key gets its
  secret). Wherever this document says a limit fails open "without
  `STRIPE_WEBHOOK_SECRET`", read "with neither of the two set". Rotating
  the secret in use only restarts the counters (and the client binding of
  checkout attempts in progress: "Checkout idempotency"). It fails open,
  with a log line that carries no request detail, when there's no usable IP
  header (never on Vercel) or neither secret is set; the second is also
  reported to error tracking once per server instance (`reportOpsNotice`,
  "Rate limits are off: RATE_LIMIT_SECRET isn't set").
- **Back from the payment page.** A paid checkout's 201 (seated `{url,
  holdExpiresAt, orderId}`, general admission `{url, orderId}`, both
  `private, no-store`; `url` is `/checkout/pay?order={orderId}`) carries the
  pending order's id. The seat page keeps it for the tab
  (`lib/seating/pending-checkout.ts`, sessionStorage) and calls
  `POST /orders/by-session/{orderId}/cancel` when the buyer comes back
  without paying, by the payment page's Back link or the browser's Back
  button (on mount and on `pageshow`). A buyer who closes the tab instead
  is covered by the pay deadline (the sweeper releases the seats within 2
  minutes of the 15), Stripe's `expires_at` (31 minutes:
  `checkout.session.expired` releases them), and the hold lapsing at 20
  minutes anyway. That adds
  no exposure: the id goes only to the client that made the order, which
  already has it in the payment page's URL and Stripe's `return_url`, and
  the cancel route's model is unchanged: the id (`ord_` + 32 hex, a UUIDv4: 122 random bits) is the credential
  (anything else shaped differently is a 404 without a query), a paid order
  is never changed (`paid`), Stripe already holding the payment is
  `processing`, a guest's free booking is a 404, and the Stripe session is
  expired before anything is released, so nothing can be paid for seats
  that are no longer held. A general admission order cancelled this way is
  simply `failed` (it held nothing).
- **Payment.** `fulfil_order` sells the seats (free, held by the order, or an
  expired hold nobody took) with the inventory and gives each ticket a seat of
  its tier. A seat that went elsewhere (a late async payment after its hold
  lapsed) is the oversold path: refunded, as for a sell-out.
- **Refunds.** A full refund (`charge.refunded`) frees the order's seats: its
  tickets' seat is cleared (the order's `seat_ids` keeps the history), the
  tiers' `quantity_sold` goes down, so the waitlist is told as for any freed
  tickets. A partial refund frees nothing.
- **Free seats.** A member booking with their own verified email gets the
  seats at once (`place_free_seated_order`, through `fulfil_order`). A guest's
  booking holds nothing until the emailed link is confirmed (decision 7); if
  a seat went meanwhile, confirmation is a 409 `seats_taken` naming the seats
  (with the event's slug), and nothing is issued. The usual free-ticket caps
  apply (4 per order).
- **Seats downstream.** `CustomerOrder.tickets[].seat`, the ticket email
  ("Stalls · Row F · Seat 12", plain text "Seat: Stalls, Row F, Seat 12";
  `lib/seating/format.ts`), the free confirmation email (the chosen seats, and
  that they're held only once confirmed) and check-in (`ticket.seat`) carry
  `{section, row, seat, kind}`, and so do the door's Recent scans
  (`CheckInLogEntry.seat`, for this event's seated tickets only).
- **Lock order**, everywhere: the event's seat advisory lock
  (`lock_event_seats`), the order, the event, ticket types in id order, seats
  in id order. Seated paths read the order's event (immutable) without a lock
  to take the advisory lock before the order row. `edit_event_draft` and
  `admin_set_event_ticketing` lock the event row and never take the advisory
  lock (holds share-lock the event row before any seat, so that excludes
  them). General admission orders never take it.
- **Tests**: `tests/seating/*` (template, bitmap, wording),
  `tests/server/seat-maps.test.ts`, `tests/server/seated-checkout.test.ts`,
  and `tests/server/seating-races.test.ts` (overlapping holds, opposite
  orders, a lapsed hold's payment against a new hold, refund against hold,
  free member against paid hold, the cap, a flood of cap refusals using no
  allowance, duplicate webhooks), which runs only
  on a real Postgres (`TEST_DATABASE_URL`).
  `tests/server/seat-hold-client-limits.test.ts` covers the per-client limit
  (client IP parsing, the keyed hash, both buckets, windows, fail-open; its
  concurrency cases need `TEST_DATABASE_URL`), and
  `tests/server/email-subjects.test.ts` every email's subject cleaning.

### Accepted risks (reserved seating)

- **A busy on-sale hits the hold limits.** 120 holds per 10 minutes is per
  event and shared by every buyer: a popular on-sale gets 429s ("a lot of
  people are checking out") until the window passes. That's the anti-hoarding
  decision; raise `SEAT_HOLD_LIMITS` if it bites. Refused attempts no longer
  count, so the window is only used up by real holds (each one also bounded
  by the held-seat cap); a hoarder holding up to the cap can still keep
  others to the seats left, for 15 minutes at a time (each checkout is
  closed at its pay deadline).
- **Refused hold attempts aren't rate-limited per event.** A flood of
  attempts that will be refused (at the cap, or for taken seats) writes
  nothing to the event, but each briefly takes the event's seat lock (the
  API's early checks turn most taken-seat attempts away before it). Each
  client gets 20 such attempts per event per 10 minutes; a client with many
  addresses (a botnet, or IPv6 addresses across many /56s) isn't bounded beyond that. A
  bot check on holds (Turnstile, "Not built yet") is the next step if it's
  abused.
- **Shared addresses share the per-client limit.** People behind one
  address (venue or campus wifi, a phone network's shared IPv4 address) get
  20 hold attempts per event between them per 10 minutes. Small Melbourne
  on-sales shouldn't come near it; raise `SEAT_HOLD_LIMITS.perClient` if
  one does. It fails open without an IP header (logged), which only happens
  off Vercel; if the app is ever hosted behind a proxy that appends to
  `x-forwarded-for`, `clientIp` must change, since the first hop would then
  be the client's to choose.
- **Free seated bookings are capped at 4 seats** by the per-order free-ticket
  cap, though paid orders can take 10.
- **A cached map outlives an unpublish.** The public map URL is cached for a
  year; it's only a layout (no sales, no personal data).
- **Availability can be 5 seconds old**, plus the 10-second poll: a seat can
  look free and be refused at Checkout (409, the page removes it).
- **Late async payments.** A delayed payment method completing after its
  20-minute hold has lapsed gets its seats only if nobody took them;
  otherwise it's refunded automatically. (A session Stripe reports
  complete is never closed by the pay deadline: Stripe already has that
  payment.)

## Old app versions

The website is always the latest; a phone's app may be months old. With
`APP_MIN_VERSION` set (server-only, e.g. `1.2.0`; unset, or not a version, is
no minimum), `runHandler` (`lib/server/route.ts`, so every API route) answers
426 `app_update_required` to an app version before it, with nothing read or
changed (`refuseOldApp`, `lib/server/app-min-version.ts`). The version comes
from the app's own user-agent (`Sheltuh-app/1.0.0 (ios)`), so the website,
webhooks and scheduled jobs are never affected. The app shows a full screen
with a store button (`mobile/src/app-update/`) until it's next opened: the
answer's `storeUrl` (`lib/door-app.ts` `APP_STORE_LINKS`), or, before those
are set, Google Play's listing or an App Store search.

- Raise it only once the new version is live in both stores, and never while
  a door is open: Door check-in stops too, offline let-ins included. Those
  stay on the phone and sync after the update.
- The CDN's copy of a public answer can still reach an old app for up to a
  minute; its next request is refused.
- It isn't a security control: anyone can send any user-agent.

## Account deletion

A member deletes their own account straight away, in one database call
(`private.delete_account`, `20270101000000_account_deletion.sql`; the
outbox's part is `20270101000100_account_deletion_email.sql`), which
ends with `delete from auth.users`: our foreign keys and Supabase Auth's
cascade or set null the rest, in the same transaction. There is no Supabase
Auth admin call, so there is no partial state and no Supabase secret key
(the one secret it can use, Apple's client secret for revoking Sign in
with Apple, is optional and only ever sent to Apple: "Sign in with Apple
revocation" below). Other
devices' sessions stop working on their next API call (`verifyAccessToken`
asks Supabase Auth, which no longer knows the user).

- **Off by default, and deploy order.** `ACCOUNT_DELETION=1`
  (`lib/server/account-deletion-flag.ts`) turns deletion on, after
  `docs/DEPLOYMENT.md`'s checks and before the store build. Off, or until
  both migrations are applied (`accountDeletionReady`), every route here
  answers 503 `account_deletion_unavailable`, nothing read or changed, and
  the delete page (signed in) shows "Contact support" with the support email
  instead, as the app does. Signed out, the delete page, `/help` and
  `/privacy` read the switch when they're built, and send people to support
  too.
- **Not knowing.** After no answer or a 5xx the deletion may have gone
  through, so the delete page asks Supabase Auth whether the account is gone
  and otherwise says it can't tell. "Nothing was deleted" is said only for a
  refusal that means it.
- **What goes.** The sign-in record (Supabase's identities, sessions and
  refresh tokens cascade), the profile, its photos, the username-change
  clock and the profile moderation log; Who's Going opt-ins, conversations
  and messages (the other member loses the thread too), conversation pairs,
  blocks both ways; favourites, follows (their unsubscribe tokens and queued
  emails), external "going" taps, onboarding records, rate limits and any
  suspension; the cover, interests and links; the privacy switches, and member
  follows and requests both ways; waitlist entries by account and, for a confirmed email, by
  that exact address (never a Gmail dot or `+tag` variant, which is someone
  else's); an organiser application or page with no events and no Stripe
  account (its logo, cover, follows, profile log and queued review email
  cascade; invite and link references are set null).
- **What stays.** Orders (financial records: tax, refunds, chargebacks,
  ACL) keep their email and amounts; for a confirmed email their
  `buyer_name` and `details_notice_at` are cleared (`withdraw_buyer_details`,
  as support's runbook), so the organiser's Orders view, search and CSV no
  longer show the person. Tickets bought, and tickets received through
  accepted transfers, stay valid (the QR codes are in the email); received
  ones get `holder_details_withdrawn_at` and lose `accepted_user_id`.
  Pending offers they sent stay acceptable (`sender_user_id` null, a
  supported state). Reports by or about them keep their evidence with the
  ids nulled, until 2 years after resolution. Audit actor columns (check-ins,
  moderation, profile edits, admin columns) keep their rows with the id
  nulled. Holder-message opt-outs (hashed) are kept, so an unsubscribe is
  still honoured. The username is held for 30 days with no account
  (`member_usernames_hold`), against impersonation.
- **Who can't.** An admin (`admin`), and a host whose organiser has a Stripe
  account or any event, drafts included, or an account with a row that has
  to be kept (`host`; `private.account_needs_support` finds any foreign key
  into the organiser or the account that doesn't cascade or set null, so a
  table added later needs no change here): nothing is written. A
  host asks support instead ("Host requests" below); an admin emails
  support.
- **Host requests** (`20270101000300_account_deletion_requests.sql`,
  ported from PR #130 and limited to hosts). `POST /api/me/account-deletion`
  records one open request per account (`private.account_deletion_requests`,
  `request_account_deletion`): idempotent, no body, no recent sign-in
  (nothing is deleted then, it can be cancelled, and support checks before
  closing). Only a new request takes the allowance (5 a day per account,
  `ACCOUNT_DELETION_REQUEST_RATE_LIMIT`) and queues the admins' email
  (`account_deletion_request`, through the outbox to `ADMIN_NOTIFY_EMAILS`,
  else every admin account, as the review emails; drained straight after
  the response and by the cron), with the request's number. The email is
  skipped, the request queued all the same, when the account withdrew a
  request in the last 24 hours (a request-cancel loop mails the admins
  once a day at most) or 20 have been queued platform-wide in 24 hours
  (bucket `account_deletion_request_emails`, as the ops alerts cap
  theirs). Not a host: 409 `delete_instead`, nothing
  written; an admin: 409 `admin_account`. `POST
  /api/me/account-deletion/cancel` withdraws it (`withdraw_account_deletion`,
  idempotent); a waiting email is dropped with it, and one already being
  sent is skipped by the sender, which checks the request is still open.
  Every page and email promises a reply within `HOST_REPLY_DAYS`
  (`lib/account-deletion.ts`, 30), never a deletion by then, and says some
  records of sales must be kept by law: a host with orders can't be deleted
  as a member is, and how one is closed isn't decided. Support works the
  queue by hand: it checks the
  account's email wasn't changed just before the request, confirms with
  the person, checks the request is still open before any closing work it
  can't undo, closes the host page, then runs `complete_account_deletion`,
  which deletes the account (`delete_account`) only while the request is
  still open, so a host who cancelled is never deleted
  (`docs/supabase-setup.md`, "Host deletion requests"). The deletion's
  foreign key nulls the request's `user_id` and the guard trigger marks it
  `completed`. Any deletion of the account completes its open request that
  way (the member's own, once support has closed the host page, included),
  so a request never blocks a deletion. The preview's `requestedAt` (every
  mode) and `host.requestedAt` (host mode) are the open request's time:
  an account whose host page is already closed is in `delete` mode and
  still sees, and can cancel, its request. Locks: the account (key share;
  the deletion and `complete_account_deletion` take it for update, so a
  request and a deletion serialise), then the account's allowance, the
  request, the platform email allowance and the outbox;
  `complete_account_deletion` locks the request after the account, and the
  deletion reaches it only through its foreign key, after the account. A
  cancel touches the request alone (5-second lock timeout: 503
  `try_again` while support's completion holds it). A request whose
  account is deleted while it waits is `user_unavailable` (401).
  Retention: requests are kept indefinitely (no purge yet). A completed
  one, and a withdrawn one once its account is deleted, hold only an id,
  a status and two times. A withdrawn one whose account still exists keeps
  the account id: the record that it asked and cancelled.
- **Closed by support.** `private.account_closed_by_support` (`support`, 409
  `needs_support`, preview mode `support`; nothing is written) sends two
  more kinds of account to support, so that deleting an account never
  removes something the team still relies on. One: a record about the
  account that its deletion would remove or loosen: a suspension, a block
  of it by another member, an open report about it, or a message request
  of its own that was declined. Two: the account's id in a column that
  records which member of our team did something (reviews, moderation,
  email changes, payout and payment decisions, invites, exports and the
  like), so those records keep naming who acted. The page and the API say
  one neutral line for all of them (`SUPPORT_CLOSES_ACCOUNT`,
  `lib/account-deletion.ts`) and never which applied. A member's own
  blocks, the reports they made, resolved reports about them and requests
  they declined hold nothing up. `tests/server/account-deletion.test.ts`
  fails when a new set-null column on `auth.users` is in neither of its two
  lists (a team member's action, or the member's own).
- **The note.** For a confirmed address the deletion queues one short email
  ("Your Sheltüh account is deleted": it's done, tickets still work from
  their emails, write to support if it wasn't you;
  `lib/server/account-deleted-email.ts`) as an outbox job of kind
  `account_deleted`, in the deletion's own transaction, sent straight after
  the response (`sendAccountDeletedEmailSoon`) or by the outbox cron. The
  account is gone by then, so the job carries the address: the only place
  it is held, cleared as soon as the note is sent, and the job is deleted
  after 7 days either way (`ACCOUNT_DELETED_EMAIL_DAYS`,
  `private.purge_account_deletions`). An unconfirmed address gets none. The
  address is never logged, and the outbox's admin pages show counts only.
- **Order of work** (`delete_account`): `lock_timeout` 5 seconds; the
  account row `for update` (before anything else it locks; writes that
  reference it wait, then fail their foreign key instead of leaving
  orphans. Not every writer takes the account first: one that has locked an
  order or a ticket transfer and then waits on the account can deadlock
  with the deletion, and a deletion Postgres cancels is a 503 `try_again`,
  nothing changed); the admin check; the organiser row `for
  update`, then the host check, the closed-by-support check, or its
  deletion; the confirmed-email steps; the accepted-ticket stamp by account;
  the log row (`private.account_deletions`); the delete; then, for a
  confirmed address, the note's outbox job. From the organiser's deletion
  on it's all or nothing: a foreign key that refuses undoes the lot and
  answers `host`, and the API answers the same 409 `host_account` to one
  that only refuses at commit (a deferred key), never a 500. One that finds
  no account while its token was accepted a moment before (`gone`, or the
  allowance's foreign key) asks Supabase Auth again (`checkAccessToken`):
  204 only if the token is now refused, otherwise a 500, so "deleted" is
  never answered on the database's word alone.
  `tests/server/account-deletion.test.ts` checks that every foreign key into
  `auth.users`, and into every table the deletion cascades to, is cascade or
  set null, except `organisers.owner_user_id` (restrict: the function
  deletes the organiser itself, after the host check).
- **The API.** `GET /api/me/account-deletion` (the preview: mode, recent
  sign-in, upcoming tickets) and `DELETE /api/me` `{"confirm": "DELETE",
  "appleAuthorizationCode"?}`
  (see "API"). The caller must have signed in on this session within 10
  minutes (`RECENT_SIGN_IN_MINUTES`, `lib/account-deletion.ts`), read from
  the access token's `amr` (`lib/server/token-claims.ts`): only after
  Supabase Auth's `getUser` has accepted the token, so the payload is
  Supabase's own; the latest `amr[].timestamp` of a sign-in method only
  (`SIGN_IN_AMR_METHODS`: `password`, `otp`, `magiclink`, `oauth`,
  `sso/saml`, `recovery`, `invite`, `email/signup`), never a second factor
  (`totp`, `mfa/*`: verifying a newly enrolled factor adds a fresh entry
  without the password), `oauth_provider/*`, `anonymous`, `token_refresh`
  or an unknown name; no entry at all more than 60 seconds ahead of our
  clock; a missing or odd shape is "not recent" (fail closed). MFA stays
  off in the project, and "Secure password change" on
  (`docs/supabase-setup.md`, "Auth settings"). Not
  `getClaims()` (with asymmetric keys it verifies locally and wouldn't
  notice a deleted user) and not `last_sign_in_at` (any device's). A token
  refresh keeps `amr`, so the window is from the sign-in itself, not the
  refresh (to be confirmed on a real project's token: a blocking pre-launch
  check in `docs/DEPLOYMENT.md`). One statement, so
  one transaction even through the transaction pooler; lock trouble is a
  503 `try_again`, rolled back whole. The test fakes set `authenticatedAt`
  (`TestApi.signUp`: now; `tokenFor`: as given) and, like `getUser`, refuse
  a deleted account's token; `tests/server/verify-access-token.test.ts`
  checks the production wiring (`getDeps().verifyAccessToken` over a stubbed
  Supabase client). `withdrawsBuyerDetails` in the preview is whether the
  email is confirmed, so the page and the app word what's kept accurately
  (`keptAfterDeletion`, `lib/account-deletion.ts`): only orders bought with
  that exact address are withdrawn; support withdraws any other address on
  request.
- **Sign in with Apple revocation** (App Store guideline 5.1.1(v): an app
  offering Sign in with Apple revokes its authorisation when the account is
  deleted; Supabase Auth never calls Apple's revoke, and the deletion is
  SQL). We keep no Apple tokens. The iOS app's delete screen gets a fresh
  `authorizationCode` from Apple's sheet (single use, 5 minutes) and sends
  it as `DELETE /api/me`'s optional `appleAuthorizationCode`
  (`lib/server/handlers/account-deletion.ts`, `lib/server/apple-sign-in.ts`):
  - Checked with the body (400 `invalid_apple_authorization_code` for one
    that isn't 1 to 1024 characters of `[A-Za-z0-9._~+/=-]`, deliberately
    loose: Apple calls the code opaque, and a rule Apple's format outgrew
    would refuse deletions). Otherwise it never changes the answer.
  - Only when a code was sent and the client is configured: the account's
    Apple subjects are read **before** the deletion (its cascade removes
    them) from `auth.identities` (`provider = 'apple'`; `provider_id` is
    Apple's `sub`, GoTrue's `NewIdentity`), for this account only
    (`user_id`). Never `user_metadata`, which the user can edit. A failed
    read is logged (its error code) and the deletion goes ahead without a
    revocation.
  - **Delete first, revoke after the response** (`Deps.defer`, Next's
    `after()`), and only when this call's result is `deleted` (not `gone`,
    which the concurrent call that deleted owns, nor a refusal or error): a
    refused deletion never cuts off an account that still exists; Apple
    (down, slow, refusing) never delays or fails a deletion (204 either
    way); Apple is called at most once per deleted account. The cost: a
    failed revocation can't be retried (the code is spent, the account is
    gone); it's logged. `app/api/me/route.ts` has `maxDuration` 60 for it.
  - The revocation: POST `appleid.apple.com/auth/token`
    (`grant_type=authorization_code`, `client_id` = the bundle ID, the
    client secret), then the id_token's `iss` (Apple), `aud` (our client
    id) and `sub` (one of the account's Apple subjects) are checked: another
    Apple ID's code (another person's, or the wrong one picked in the
    sheet) is never revoked. Its signature isn't checked: it came straight
    from Apple over TLS, in answer to our client secret, so a forgery would
    need Apple's TLS or our secret (`unverifiedJwsPayload`,
    `lib/server/token-claims.ts`). Then POST `appleid.apple.com/auth/revoke`
    with the refresh token (the access token if there's none). 5 seconds
    per request (the body's read included), no redirects. One short outcome
    is logged (`revoked`, `subject_mismatch`, `exchange_http_400
    invalid_grant`, `revoke_timeout`, …), never the code, a token, the
    secret, Apple's body (only its OAuth `error` from a fixed list) or who
    it was; an expired secret (`client_secret_expired`, Apple not called) or
    Apple refusing our client (`invalid_client`) is logged as an error.
  - **The secret.** `APPLE_SIGN_IN_APP_CLIENT_ID` (`au.com.sheltuh.app`)
    and `APPLE_SIGN_IN_APP_CLIENT_SECRET` (a client-secret JWT with that
    `sub`, `npm run apple-client-secret`), server-only, Production only
    (`.env.example`; `Deps.appleSignIn`). Not the `.p8`, which never leaves
    the owner's password manager. Apple accepts a secret for at most 6
    months, so it's rotated with Supabase's; the client logs, once per
    server instance, a warning from 30 days before `exp` (or with no `exp`)
    and an error once it's passed, by variable name only. Unset, or
    unusable (not a JWT for that client id and Apple's audience, e.g. the
    website's Services ID secret): logged by name, and deletions skip the
    revocation. Not emailed to OPS_ALERT_EMAIL: those alerts are
    email-outbox jobs about payments and checkouts.
  - **Accepted risk.** An Apple account deleted on the website or from
    Android has no native code, so it isn't revoked: Sheltüh stays in the
    person's Apple ID settings until they remove it (Apple ID, Sign in with
    Apple). App Review exercises the iOS path. Later, the website could
    send Supabase's `provider_refresh_token` from a fresh Apple sign-in
    (not inspected).
- **The log.** `private.account_deletions` keeps the account id and time for
  35 days (`purge_account_deletions`): the owner erases those people from
  PostHog by hand and, after a backup restore, deletes them again
  (`docs/supabase-setup.md`, "Account deletion").
- **Accepted limits.** A CSV an organiser already exported can't be
  recalled, and backups roll off on Supabase's schedule (the privacy policy
  says so). Suspensions and blocks don't follow a person who deletes and
  signs up again. Supabase's own auth audit log keeps the email until its
  retention. Deletion needs the `postgres` role's DELETE on `auth.users`,
  and the Apple revocation its SELECT on `auth.identities`
  (`docs/DEPLOYMENT.md`). Another device's write that's in flight while the
  account is deleted (a save, a follow, a message) waits on the account row,
  then fails its foreign key (23503) once the deletion commits, and that
  request answers 500 (nothing written; the account is gone, so its next
  request is a 401). The recency check bounds a stale session to 10 minutes
  from its sign-in, but someone holding a stolen session can change the
  password and sign in again: that is bounded by Supabase Auth's
  password-change rule ("Secure password change": a sign-in within the last
  24 hours, or a code sent to the email), not by this check.

## API

All routes are JSON under `/api`. "Organiser" means a signed-in user whose
application is approved.

**Rate limits (429) and `Retry-After`.** Every 429 carries a `Retry-After`
header in seconds (RFC 9110), beside its unchanged `{error, …}` body and
`private, no-store`; same-origin, so the browser can read it without CORS
`Expose-Headers`. Handlers throw `tooManyRequests(message, seconds, …)`
(`lib/server/http.ts`) with the time until the refusing limit resets. The
limiters (`take_rate_limit`, `take_client_rate_limit`,
`take_event_rate_limit`, `take_platform_rate_limit`) are fixed windows
started by their first hit that answer only allowed or not, so the value is
the window's length (`windowSeconds(limit.window)`), the longest the reset
can be: 60 for the per-minute ones (reports, payment page, GA checkout per minute,
wallet passes, invite resend cooldown, organiser dashboard summaries), 300 check-ins (and an email resent
in the last 5 minutes), 600 the per-10-minute ones (checkout per client,
seat-hold attempts, Who's Going list, member profiles and photos, Orders
view reads), 3600 the hourly ones, 86400 the 24-hour and 1-day ones. When
one result covers limits with different windows (`rate_limited` from
`release_tickets`, `set_ticket_lock`, `request_conversation`, the invite and
organiser-link allowances), it's the longest of them; Places tells its
hourly and daily allowances apart. Two are calendar or rolling, not
windows: the Orders view's daily budget (`daily_limit`) counts to the next
UTC midnight (`private.order_detail_views.day`), and the seat-hold cap
(`hold_cap`) is a hold's length (35 minutes), within which every hold it
counted lapses. Lifetime caps no wait lifts (an event's total holder
messages, `event_total_cap`; an invite link's 10 sign-up tokens) are
`capReached` and send no `Retry-After`. `runHandler` gives any other 429
`DEFAULT_RETRY_AFTER_SECONDS` (60, the shortest window), so none goes
without one. The UI keeps showing the API's words, which already say when
("Try again tomorrow", "Wait a minute"); it doesn't read the header.

**Editing a draft: version check.** The organiser's `PATCH /events/{id}` is
last write wins unless the body carries the optional `expectedUpdatedAt`: the
event's `updatedAt` as the client read it (an ISO 8601 instant with a zone;
anything else, `""` included, is 400 `fieldErrors.expectedUpdatedAt`; absent
or `null` saves as before). With it, the save goes through only if the event
is still that version, compared to the millisecond (the column has
microseconds; `updatedAt` has milliseconds), whatever moved it since (another
device or tab, a photo change, an admin, a review); otherwise 409 `{error,
fieldErrors: {expectedUpdatedAt}, code: "event_edit_conflict"}`
(`EVENT_EDIT_CONFLICT_CODE`) and nothing is written: reload, then edit again.
The handler refuses a version already stale as it read the event (before any
Google check), and the write checks again in its own statement
(`EDIT_IF_CURRENT_SQL`, `lib/server/handlers/events.ts`): a CTE locks the
event row (`for no key update`, the lock `private.edit_event_draft` takes
first, so the lock order is unchanged), compares, and only then calls
`private.edit_event_draft`; a concurrent write is waited for and its committed
`updated_at` compared, so two saves of one version can't both succeed. No
migration: the function is unchanged. Another organiser's event stays 404,
never 409; a current version doesn't lift the other refusals (not editable,
ticketing frozen, refund policy). The admin's `PATCH /admin/events/{id}`
already requires its own `expectedUpdatedAt` ("Admin authoring"). Types:
`EventUpdateInput` in `lib/api/types.ts`; the web editor doesn't send it yet.

| Method & path | Who |
|---|---|
| `GET /events?q&category&pricing&onOrAfter&upcoming&cursor&limit` | public (published only), soonest first. `onOrAfter` (`YYYY-MM-DD`, 400 otherwise): events starting on or after that date in each event's own zone (`(starts_at at time zone time_zone)::date`, with a coarse `starts_at` bound a day earlier for `events_status_starts_idx`). `upcoming=1` (or `true`): only events that haven't ended (`ends_at > now()`, in progress included); the home page and /events always send it. `recent` (`1`/`true`, `only`, `0`/`false`; additive, needs `upcoming=1` else 400; any other value 400): also lists events that ended within the last 14 days (`RECENT_EVENT_DAYS`, `lib/recent-events.ts`), after every upcoming one and most recently ended first (`only`: just those; the app no longer asks for it since the home's "Recently on" was removed in redesign PR 3, and the server still answers it; /events sends `1`, except in near-a-suburb mode). They stay openable by slug but can't be bought (`orders_not_ended`); their cards say "Ended". The map stays upcoming-only. `pricing=free`: has ticket types, all free, or is external with `externalFree`; `paid`: has a paid ticket type (an event with no ticket types is neither, and so is an external event that isn't free: its price isn't known). 400 for an unknown `category`, `pricing` or `upcoming` value. Every item carries `ticketingMode`, `externalFree`, `externalProvider` and, for external events only, `externalTicketUrl` (see "External ticketing"). An item carries `goingCount` (as the other lists of cards do; not the event page) only when it's at least 3 (`GOING_COUNT_THRESHOLD`): Who's Going's public count while it's open (opt-ins of members who aren't suspended, as `GET /events/{id}/going`), or for an external event that hasn't ended its "I'm going" taps (as `GET /events/{id}/external-going`); absent otherwise, never 0 or a smaller number. Read in the page's one statement (a correlated count per row, as the trending read does; no query per event), and as stale as the feed's CDN window. 200: `public, max-age=0, s-maxage=60, stale-while-revalidate=120` (shared at the CDN: "CDN windows"), except with a non-empty `q`: `private, no-store` (a search is never shared), at most 120 a minute per visitor (`SEARCH_RATE_LIMIT`, 429). With `upcoming`, the page's ids are selected first (`lib/server/upcoming-page.ts`) |
| `GET /events/slug/{slug}` | public (published only); a list item's shape plus, for an approved organiser, the Host card's `organiserWebsiteUrl`, `organiserSocialLinks` and `organiserBio` (see "Organiser profiles"). 200: `public, max-age=0, s-maxage=15, stale-while-revalidate=45` ("CDN windows"). Query parameters are ignored (the seat page's `?seatMapVersion=` only makes a new cache key). Every public event (list, slug, favourites, organiser profile, trending) carries `soldOut`, and per ticket type `soldOut` and `remaining` (only when 10 or fewer are left): see "Waitlist" |
| `GET /events/{slug}/calendar.ics` (a page route, not under `/api`: `app/events/[slug]/calendar.ics/route.ts`) | public (published only; demo mode: the sample events). The event as an iCalendar file (`lib/calendar.ts` `buildIcs`, its URL from `NEXT_PUBLIC_SITE_URL`), `text/calendar; charset=utf-8`, `Content-Disposition: inline`, `public, max-age=300, s-maxage=300`. 404 (JSON, `private, no-store`) otherwise. No personal data |
| `GET /events/{slug}/story-card?format=story\|square` (a page route, not under `/api`: `app/events/[slug]/story-card/route.ts`) | public (published and not ended; demo mode: the sample events at the demo clock). The "I’m going." story card as `image/jpeg`, 1080 × 1920 or 1080 × 1080. 200: `public, max-age=0, s-maxage={N}` (N at most an hour and never past the next tag change), ETag and 304. 400 for any other query; 404 (one body) for anything not published or ended; 429 (20 draws per 10 minutes per client), 503 (render slots), all `private, no-store`. No token read, no personal data. See "Story card" |
| `POST /events/{eventId}/waitlist` `{email?}` · `DELETE /events/{eventId}/waitlist` | POST: public (a member's token is read, optionally). 201/200 `{status: "joined", maskedEmail, alreadyJoined}` for a member's own verified email; 202 `{status: "confirmation_sent", expiresInHours}` for anyone else, whatever the address's history; 400 email; 404 not published; 409 external, ended or not sold out; 503 busy (the platform caps; the link is emailed after the response, so a failed send isn't reported). DELETE: signed in, leaves (204, idempotent) |
| `GET /events/{eventId}/waitlist/status` | signed in: `{joined, maskedEmail?}`; 404 not published |
| `POST /waitlist/confirm` `{token}` · `POST /waitlist/leave` `{token}` | public (the emailed token is the credential). Confirm: 200 `{status: "joined", eventTitle, eventSlug, ticketsAvailable}` (also when already on the list); 400; 404; 410 expired or used; 409 closed. Leave: 200 `{status: "left", eventTitle?}` (the title only while the event is published; idempotent); 400; 404 |
| `POST /events/{eventId}/promo-code` `{code}` | public, `private, no-store`: 200 `{code, prices: [{ticketTypeId, priceCents}]}`, the prices before the booking fee of the ticket types the code makes cheaper; reserves nothing. 400 `fieldErrors.promoCode` without a code; 404 not on sale; 409 external or ended; 409 `code: "promo_code_invalid"`, one answer for every code that can't be used; 429 `client_rate_limited` over 60 of those per client per 10 minutes, checkouts included, or 600 lookups of any code. See "Promo codes" |
| `POST /events/{eventId}/checkout` | public (a member's token is read, optionally, for free orders). Optional `promoCode` (see "Promo codes"): 400 if it isn't a string, or `promo_code_free_tickets_alone` (free tickets beside ones to pay for), 409 `promo_code_invalid` or `promo_code_busy`, 429 as the lookup; part of the basket for the key. Optional `buyerName` (here and for seated checkouts; see "Organiser orders"): 400 `fieldErrors.buyerName` if invalid; part of the basket for the key (a replay with another name is 422). Optional `Idempotency-Key` header (a random v4 UUID; see "Checkout idempotency"). 409 for an external event, before anything else is read; 409 for a paid order from a platform-managed organiser. 201 `{url}` (a paid order: `{url, orderId, orderAccess?}`, `private, no-store`, `url` being the payment page `/checkout/pay?order={orderId}`, `orderAccess` the order access token, left out without a signing secret or in a replay bound to no client; see "Payment flow", "Buyer email checks" and "Reserved seating", "Back from the payment page"); a paid order's key again: 200 the same `{url, orderId, orderAccess?}` while its session is open, 409 `checkout_in_progress` (Retry-After) / `checkout_expired` / `checkout_completed` (worded for a paid, refunded or being-refunded order) / `checkout_other_client` (the key is another client's: no URL or order id), 422 `idempotency_key_reused`; 400 `invalid_idempotency_key`; 503 `payment_provider_unavailable` (Stripe didn't answer: retry with the same key); a free order's key again: the first 201 or 202 again, `Idempotent-Replayed: true` ("Checkout idempotency", "Free orders"); 202 free order waiting on its emailed link; 400 (incl. over 4 free tickets in any order, paid or free; `buyerEmail` refused by the typo list or DNS: `code: "email_typo"` / `"email_no_mail"`, `suggestion`, see "Buyer email checks"); 404; 409 sold out or the person's free allowance for the event; 429 member's daily free allowance, or this client's paid checkouts used up (10 a minute, and 20 per event and 60 in all per 10 minutes; `code: "client_rate_limited"`, nothing written; past 600 per event per 10 minutes only an ops alert is queued, nobody is refused); 503 free bookings busy (the guest's link is emailed after the response), or card payments not configured (a paid order, before anything is written: the publishable key is missing or isn't the secret key's mode). Optional `supportCents` (see "Support Sheltüh"): 400 `fieldErrors.supportCents` while it's paused (the default) for anything but none. 409 for too many of a ticket type names the number left only when it's 10 or fewer. Optional `paymentUi: "payment_sheet"` (the native app; see "App checkout"): 400 `fieldErrors.paymentUi` if invalid, 503 "Paying in the app isn't available yet." while `APP_PAYMENT_SHEET` isn't `1` (before anything is written); then, for a paid order, the member's own checkout only: 401 without a valid token, 403 an unverified email, 400 `fieldErrors.buyerEmail` for an email that isn't the account's (a replay too; nothing written) |
| `POST /events/{eventId}/checkout` with `seats: {mapVersion, seatIds}` | public: a seated checkout (see "Reserved seating"). Paid: 201 `{url, holdExpiresAt, orderId, orderAccess?}` (private, no-store; `url` and `orderAccess` as above), or 503 when card payments aren't configured (before any hold or hold attempt). Free: as above (201 member, 202 guest). 400 (bad seats, over 10, a seated tier in `lineItems`, no map); 404; 409 `seats` taken (body `code`, `seatIds`) or `seatMapVersion` changed; 429 too many seats held or hold attempts for the event, or this client's hold attempts used up (`code: "client_rate_limited"`; body `seatIds`); the `Idempotency-Key` answers as above (200 replay with `holdExpiresAt`) |
| `GET /events/{eventId}/seat-map?v=` | public once published (`public, max-age=31536000, s-maxage=3600, immutable`, only at the current `v`; any other `v` or none is a `307` to `?v={current}`, `no-store`, no body); before that the owning organiser or an admin (bearer), private. `SeatMapRecord`. 404 no map or not visible |
| `GET /events/{eventId}/seat-availability` | as above: `SeatAvailability` (the bitmap), `public, max-age=0, s-maxage=5` once published |
| `PUT /events/{eventId}/seat-map` `{template}` · `DELETE …` | organiser (own event, draft or rejected, never approved). Up to 1 MB. 200 `SeatMapRecord` / 204; 400 `fieldErrors["template.…"]`; 404; 409 not editable, locked, external or has orders |
| `PUT /admin/events/{eventId}/seat-map` `{template, reason}` · `DELETE …` `{reason}` | admin, any status, no orders. 200 `SeatMapRecord` / 204; 400; 404; 409 has orders (`fieldErrors.template`) or external |
| `POST /orders/by-session/{orderId}/cancel` | public (the order id is the credential; only the client that made the order gets it: the checkout's 201, the payment page's URL and Stripe's `return_url`, or a pre-embedded hosted session's cancel URL): expires the Stripe session, then cancels the order and releases its seats; a paid order is never changed. 200 `{status: "released" \| "paid" \| "processing", eventTitle, eventSlug?}`; 404; 409 still being set up |
| `POST /orders/confirm` `{token}` | public (the emailed token is the credential). 200 `{url}` (also when already confirmed, within 24 hours); 400 malformed; 404 unknown; 410 expired (confirmed or not); 409 sold out, allowance used, a ticket type no longer free, or its promo code turned off; 409 `promo_code_busy` while that code has no use left (the link still works) |
| `GET /orders/by-session/{orderId}` | public (id is the credential). `CustomerOrder` only (see "Payment flow"), `private, no-store`; `wallet: {google, apple}` when the tickets can be added to a wallet (see "Wallet passes"). With the order's token in `x-order-access` (a paid order, the paying browser), also `emailChange`, and `email` until the event ends, except once support has changed the email: then `emailChange: {allowed: false, reason: "changed_by_support"}` and neither `email` nor `maskedEmail`, even before the event ends (expected, not a malformed answer); without it, `maskedEmail` is left out once the order's email has been changed (see "Buyer email checks") |
| `POST /orders/by-session/{orderId}/email` `{email}` | public, the paying browser only: the order's token in `x-order-access` (and optionally the buyer's bearer token: their own confirmed address is allowed). 200 `OrderEmailChangeResult` `{result: "changed" \| "unchanged", order}`; 404 malformed (no query), unknown, not a card order, or a missing or wrong token (one body for all); 400 `fieldErrors.email`, or `code: "email_typo"` / `"email_no_mail"` with `suggestion`; 409 `order_not_paid`, `changed_by_support` ("Contact support to change this email again"), `event_ended`, `ticket_scanned`, `email_already_changed`, `email_has_account` ("Contact support to use this address"), `email_change_busy` (Retry-After 2); 429 `rate_limited` over 10 an hour from this client or 5 a day for this order. `private, no-store`. See "Buyer email checks" |
| `POST /orders/by-session/{orderId}/ticket-transfers` `{ticket, name, email, senderName}` | public, with control of the order: the paying browser (`x-order-access`) or a signed-in, verified account whose email is the order's `buyer_email` exactly (ignoring case). Sends ticket number `ticket` (see "Ticket transfers"). 404 malformed (no query), sending off (`NEXT_PUBLIC_TICKET_TRANSFERS`) or unknown; 429 per client (20 an hour) and per order (10 a day); 400 `fieldErrors` (every field at once; `senderName` also refuses a name only Sheltüh may use), or `email_typo` / `email_no_mail`; 403 `order_owner_only` (naming the buying address masked); 409 `order_not_paid`, `event_unlisted`, `transfers_closed`, `ticket_type_not_transferable`, `ticket_checked_in`, `transfer_pending`, `ticket_already_sent`, `own_email` (with `fieldErrors.email`), `transfer_attempts_used`, `transfer_pending_cap`; 429 `rate_limited` (the account's, the recipient address's or the platform's daily allowance). 201 `TicketTransferCreated` `{transferId, order}`, `private, no-store` |
| `POST /orders/by-session/{orderId}/ticket-transfers/{transferId}/cancel` | as the send's control, whatever the flag. 200 `{order}`; 403 `order_owner_only`; 404 not this order's; 409 `transfer_not_pending`, `cancel_not_allowed`; 429 per client |
| `POST /ticket-transfers/view` `{token}` | public, read-only (the link's token, in the body, is the credential). 200 `TicketOffer`: `open` (the names, the recipient's address masked, the expiry, the event while published, the ticket's type, seat and group place) or, for the account that accepted it, `{status: "accepted", transferId}`; 404 "This ticket offer has expired or was already used." for everything else; 429 per client (60 an hour, every attempt) |
| `POST /ticket-transfers/accept` `{token, holderName}` | any verified account (401 / 403). 200 `{transferId}` (also again by the same account); 404 the uniform answer; 400 `fieldErrors.holderName` (also a name only Sheltüh may use); 409 `transfers_closed`, `ticket_unavailable`, `own_ticket`, `received_cap`; 429 per client (30 an hour) or `rate_limited` (the account's 10 an hour) |
| `POST /ticket-transfers/decline` `{token}` | public. 200 `{status: "declined"}`; 404 the uniform answer; 429 per client |
| `GET /me/received-tickets/{transferId}` | verified, the account that accepted it (404 otherwise). `ReceivedTicket`, `private, no-store`: the recipient's own code only while valid (order paid, not sent on), never the order's id or reference, the buyer, amounts or other tickets |
| `POST /me/received-tickets/{transferId}/ticket-transfers` | verified. 409 `resend_not_allowed` while recipients may not re-send (the owner's rule); the route exists so the rule is a one-line change |
| `GET /orders/by-session/{orderId}/wallet/google?ticket={n}` · `…/wallet/apple?ticket={n}` | public (id is the credential, as the ticket page; see "Wallet passes"). Google: 302 to `https://pay.google.com/gp/v/save/{jwt}`; Apple: 200 `application/vnd.apple.pkpass`. `private, no-store`. 404 malformed (no query), the wallet not configured (no query), unknown, not paid, the event not published, or no ticket `n`; 400 `fieldErrors.ticket`; 429 over 30 a minute from this client, or 60 a minute for this order |
| `GET /orders/by-session/{orderId}/payment` | public (id is the credential), read-only. `OrderPaymentLookup` (see "Payment flow", step 2), `private, no-store`: `{status: "open", clientSecret, expiresAt, …summary}`, `{status: "processing", delayed}`, `{status: "done"}`, or `{status: "closed" \| "sold_out", eventTitle, eventSlug?, seated}` (`closed` also when the event is no longer published or has ended while the session is open); 404 malformed (no query), unknown or a guest's free booking; 409 still being set up; 503 `code: "payment_provider_unavailable"` when Stripe can't be asked; 429 over 30 reads a minute from this client, or 20 Stripe reads a minute for this order; 500 an open session without a client secret |
| `GET /health` | public, for an uptime monitor: one hit on a per-client limit (30 a minute per keyed IP, `client_rate_limits` bucket `health`; fails open like the others), then `select 1`, both within a 3-second limit after which the queries are cancelled; 200 `{ok: true}`, 429 `{ok: false}` with `Retry-After` past the limit, else 503 `{ok: false}` (the failure logged with its SQLSTATE only); `no-store`, nothing else in the body (`lib/server/handlers/health.ts`; docs/DEPLOYMENT.md, "Uptime monitoring") |
| `GET /cron/email-outbox` | Vercel Cron, and on Hobby Supabase Cron + `pg_net` (`Authorization: Bearer $CRON_SECRET`, 401 otherwise): sends due outbox jobs (ops alerts first, then tickets, waitlist, followers, admin review emails, then the admins' `event_published`, `organiser_joined` and `account_deletion_request` emails, then the ticket transfer emails, then the notes that confirm an account deletion (`account_deleted`), then event reminders, messages to ticket holders and the welcome emails, last hosts' sale emails), first queueing member welcomes (`queue_member_welcomes`), event reminders (`queue_event_reminders`) and hosts' sale emails (`queue_host_sale_emails`), records the run, then refreshes Trending and sweeps stale clip objects (see "Trending"), returns counts `{claimed, sent, retrying, failed}`; after a run that sent something, reports still-overdue jobs to Sentry. Every 5 minutes |
| `GET /cron/trending` | The same secret, 401 otherwise: rebuilds the trending snapshot, returns `{eligible, ranked}`. Callable but not scheduled in `vercel.json`: the email outbox's run, every 5 minutes, refreshes trending (and sweeps stale clip objects) after its drain (docs/schedules.md) |
| `GET /cron/payouts` | Vercel Cron, hourly at :30 UTC (same secret, 401 otherwise): sends the organiser shares that are due (see "Delayed payouts"), returns `{claimed, sent, retrying, held, failed, leaseLost}`, records the run for `GET /admin/transfers`; then checks the database's data retention jobs and raises an ops notice when one is missing, switched off, changed or overdue (`lib/server/retention-jobs.ts`; nothing without `pg_cron`; never fails the run; `docs/schedules.md`) |
| `GET /organisers/me/payouts?limit&cursor` | organiser (404 without an application). `OrganiserPayouts`: per event paid out / pending / sent, before refunds, refunded, fees absorbed, paid at; this year's totals and the statement years; 429 over 60 a minute; `private, no-store` (see "Delayed payouts") |
| `GET /organisers/me/payouts/statement.csv?year=YYYY` | organiser (404 without an application). One year's statement as CSV: per event, gross, refunds, fees absorbed, amount, paid or due date; no buyer data; 400 bad year; 429 over 20 an hour; `private, no-store` (see "Delayed payouts") |
| `GET /admin/transfers?status&limit&cursor` · `POST /admin/transfers/{transferId}/action` `{action}` | admin. The delayed payouts queue and its retry / release / cancel (see "Delayed payouts"); 409 `code`: `transfer_in_progress`, `transfer_state_conflict`, `transfer_not_payable`, `transfer_exists_in_stripe`; 503 `transfer_stripe_unavailable` |
| `GET /events/trending` | public: `{items: [{event, label, goingCount?}]}` (see "Trending"), at most 24, best first; `items: []` with fewer than 3. `cache-control: public, max-age=0, s-maxage=300, stale-while-revalidate=600` |
| `GET /admin/emails?status&cursor` · `?reference` · `POST /admin/emails/{jobId}/resend` | admin. Status `failed` (default), `pending`, `sending`, `sent`; `reference` (an order's 8-character reference, with or without `#`, any case; else 400): that order's ticket email in any status. Each job has `emailChanges` (newest 5, masked). Resend: 404 unknown, 409 being sent, 429 resent in the last 5 minutes or over 20 an hour |
| `POST /admin/emails/{jobId}/change-email` `{email, reason}` | admin. Moves the job's order to `email` and sends the tickets there now, any time and to any address (an account's included; the typo list skipped), logged with the admin and `reason` (3–500 characters, no email addresses). Ends the buyer's own changes. 200 `{result, job}` (`AdminOrderEmailChangeResult`: `changed`, or `unchanged` for the same address, nothing done; `job` the `AdminEmailJob` as it is now); 400 `fieldErrors.email` / `fieldErrors.reason` or `code: "email_no_mail"`; 404 unknown job; 409 `order_not_card`, `order_not_paid`, `email_change_busy`; 429 over 20 an hour (only changes made count). See "Buyer email checks" |
| `GET /admin/emails/health` | admin. `EmailOutboxHealth`: counts per kind and in total (due, overdue after 15 minutes, `oldestOverdueSeconds`, waiting, sending, expired leases, failed, failed in 7 days), `lastCronRun` (time and counts), `cronSecretConfigured`. No addresses, orders or tokens. `private, no-store`. No UI yet |
| `GET /admin/ticket-transfers?reference&cursor` · `POST /admin/ticket-transfers/{transferId}/cancel` `{reason}` | admin. The list: `AdminTicketTransferPage`, newest first, 20 a page; `reference` an order's or a transfer's 8-hex reference (400 otherwise); addresses masked only. The cancel: a pending offer, with a reason (3 to 500 characters, no email address: 400), 30 an hour (429); 200 `{result: "cancelled"}`, 409 `transfer_not_pending`, 404 |
| `POST /stripe/webhook` | Stripe (signature-verified) |
| `GET /admin/payment-exceptions?status&cursor&limit` · `POST /admin/payment-exceptions/{exceptionId}/resolve` `{note}` | admin. `AdminPaymentException` (see "Refunds made in Stripe"): status `open` (default, oldest first) or `resolved` (newest resolution first); order by short reference only, no buyer data; `urgent` for a refund that didn't complete after its order was voided. Resolve: note 1–500 characters (400), 404 unknown, 409 already resolved. No UI yet |
| `POST /organisers/apply` · `GET /organisers/me` · `PATCH /organisers/me` | signed in. GET: `private, no-store`; the record carries `eventReviewRequired` (an admin's review switch: "Publishing events"). PATCH: a rejected application is resubmitted in full (back to pending); an approved organiser edits their profile (see "Organiser profiles"); pending is a 409 |
| `GET /organisers/{organiserId}/profile` | public (approved organisers only; anything else, or a non-uuid id, is a 404). 200: `public, max-age=0, s-maxage=60, stale-while-revalidate=120` ("CDN windows") |
| `POST /organisers/me/connect/onboard` · `…/connect/refresh` | organiser. Onboard makes the Stripe Connect account once: the create carries an idempotency key from the organiser id (plus a digest of the contact email and website sent, as Stripe refuses a key reused with other details), and the id is stored only where none is yet, so requests at once all end with the one stored account. A Stripe refusal is a 502 with a fixed message; Stripe's own wording is logged, not returned. A Connect account this request made but couldn't store (another request stored a different one first, or the organiser was deleted meanwhile) is deleted in Stripe, best effort (logged with its id and Stripe's code only). |
| `GET /organisers/me/payout-account` | organiser (404 without an application). `PayoutAccount`: `{ account: { bankName, last4 } \| null }`, the AUD bank Stripe pays into (`accounts.listExternalAccounts`, the default for AUD, else the first AUD one), read from Stripe each time, never stored or logged; null when not approved, no account, payouts off, no AUD bank, or a Stripe error (logged as type/code only); 429 over 30 in 10 minutes (`payout_account`); `private, no-store`. Changing the bank stays on the onboarding link |
| `GET /organisers/me/sale-emails` · `PUT /organisers/me/sale-emails` `{enabled}` | approved organiser (403 otherwise), their own setting. 200 `SaleEmailsSetting`: `{available, enabled}` (`available: false` while the database lacks the migration; PUT is then 503). PUT: 400 fieldErrors `enabled` (exactly one boolean); 429 over 30 changes an hour. `private, no-store`. See "Sale emails" |
| `POST /events` · `PATCH /events/{id}` · `POST /events/{id}/submit` | organiser (own events). Body adds optional `state` and `timeZone`, together or neither (see "Events: state and time zone"). Body adds `ticketingMode` (absent: `sheltuh` on POST; on PATCH, the stored ticketing is kept), `externalTicketUrl`, `externalFree`, `externalPriceFromCents` (see "External ticketing"). Body adds optional `location` (`{source: "places", placeId, pin?}`, `{source: "manual_pin", pin}` or `null`; absent: none on POST, kept on PATCH; see "Venue location"): 400 `fieldErrors.location` (shape, bounds, too far from the suburb, unknown or non-Australian Google place, or a kept Google place in another state after the suburb or state changed) or `fieldErrors.suburb` (a new Google place is in another state); 503 `fieldErrors.location`, `code: "places_unavailable"` (a new Google place couldn't be checked). PATCH: 409 unless draft or rejected; 409 (fieldErrors on the field) changing the mode or link of an event that has been approved before; optional `expectedUpdatedAt`: 409 `event_edit_conflict` when the event changed since (see "Editing a draft: version check" above). Submit (always to review; the publish route below is the editor's): 409 `payouts_required` or `location_required` (`fieldErrors.location`); 400 `code: "logo_required"` (`fieldErrors.logo`) for a draft or rejected event whose organiser has no profile picture (logo) |
| `POST /events/{id}/publish` | organiser (own events; see "Publishing events"). No body. 200 `PublishEventResponse` (`EventRecord`, `private, no-store`): `status` `published` (live now) or `pending_review` (sent to review, with `reviewReason`: `review_required`, `removed_before`, `seated`, `unknown_ticket_site`, `first_paid_event` or `daily_limit`); an event already published is a 200 too, unchanged. 403 not an approved organiser; 404 not theirs; 400 `code: "logo_required"` (`fieldErrors.logo`): a draft or rejected event whose organiser has no profile picture (logo); 409 with `code`: `payouts_required`, `location_required` (`fieldErrors.location`), `event_ended`, `in_review` (already waiting), `event_changed` (its ticket link changed meanwhile: reload and retry). Emails after the response (`maxDuration` 60) |
| `POST /events/{eventId}/ticket-types/{ticketTypeId}/release` `{quantityAvailable}` | organiser (own event; see "Releasing more tickets"). 200 `{eventId, ticketTypeId, quantityAvailable, quantitySold}` (`private, no-store`). 400 `fieldErrors.quantityAvailable` (not a whole number, not above the current total, over 100,000); 403 not an approved organiser; 404 not theirs or no such ticket type; 409 not published, ended, external or a seated tier; 429 over 30 releases an hour. The waitlist's emails are sent after the response (`maxDuration` 60) |
| `PUT /events/{eventId}/ticket-types/{ticketTypeId}/lock` `{opensAfterPrevious}` | organiser (own event; see "Sequential ticket releases"). 200 `{eventId, ticketTypeId, opensAfterPrevious, opensAfter?}` (`private, no-store`; `opensAfter {ticketTypeId, name}` only while the tier is waiting). 400 `fieldErrors.opensAfterPrevious` (not a boolean, or the first ticket); 403 not an approved organiser; 404 not theirs or no such ticket type; 409 not published, ended, external or a seated tier; 429 over 30 changes an hour. Asking for the current value is a 200 and changes nothing |
| `PATCH /events/{eventId}/live` | organiser (own published, not ended event; see "Live edits"). Body `LiveEventUpdateInput`: `expectedUpdatedAt` (required) and at least one of `description`, `category`, `beforeYouGo`, `ticketNote`, `ageRestriction`, `sections`. 200 `EventRecord` (`private, no-store`; also when nothing changes). 400 fieldErrors (any other field is named: it can't change live); 401; 403 not an approved organiser; 404 not theirs; 409 `code` `event_not_published`, `event_ended`, `review_required`, `event_changed` (stale, `fieldErrors.expectedUpdatedAt`) or `age_restriction_tightened`; 429 `rate_limited` (60 an hour per account) or `event_rate_limited` (30 a day per event) |
| `PUT /events/{eventId}/whos-going` `{shown}` | organiser (own event, any status; see "Who's Going", "The organiser's setting"). 200 `{eventId, shown, locked, updatedAt}` (`private, no-store`; also when unchanged). 400 `fieldErrors.shown` (not a boolean, or other keys); 403 not an approved organiser; 404 not theirs; 409 `code: "external"` or `code: "whos_going_locked"`; 429 over 30 changes an hour per account or 10 a day per event |
| `GET /events/{eventId}/holder-messages` · `POST /events/{eventId}/holder-messages` `{requestId, subject, body, attest: true, expectedRecipients}` | organiser (own event; see "Messages to ticket holders"). GET 200 `HolderMessagesState` (`audienceCount`, `canSend`, `blockedReason`, `limits`, `remaining`, `messages`; never an address). POST 201 `{messageId, recipientCount, createdAt, replayed: false}` (200 with `replayed: true` for a repeated `requestId`); the emails are sent after the response (`maxDuration` 60). 400 `fieldErrors` `requestId`, `subject`, `body`, `attest`, `expectedRecipients`; 403 not an approved organiser; 404 not theirs or a bad id; 409 `code` `not_published`, `external`, `outside_window`, `no_recipients`, `too_many`, `audience_changed` (`audienceCount`); 429 `code` `event_day_cap` (1 per rolling 24 hours), `event_total_cap` (3), `rate_limited` (2 per 24 hours per account) |
| `GET /admin/holder-messages?eventId&cursor&limit` · `GET /admin/holder-messages/{messageId}` · `POST /admin/holder-messages/{messageId}/cancel` | admin. The list has no text; the detail has the text and counts (`sentCount`, `skippedCount`); cancel stops what hasn't gone out (200 also when already stopped). 400 bad `eventId`; 404 unknown or malformed id |
| `POST /places/autocomplete` `{input, sessionToken}` · `POST /places/details` `{placeId, sessionToken}` | approved organiser or admin (401, 403); `private, no-store` (see "Venue location"). Autocomplete: `input` 2–120 characters after control characters are removed; `sessionToken` `^[A-Za-z0-9_-]{8,36}$`, one per search. 200 `{suggestions: [{placeId, primaryText, secondaryText}]}` (at most 5, in Australia and its external territories). Details (ends the search's session): 200 `{placeId, formattedAddress, streetAddress, locality, state, postcode, googleMapsUrl}`, never a position. 400 fieldErrors (`input`, `sessionToken`, `placeId`: malformed, unknown to Google, or not in Australia); 429 per account (autocomplete 100 an hour and 400 a day; details, shared with event saves' place checks, 30 an hour and 120 a day); 503 `code: "places_unavailable"` (no key, Google unreachable, over quota, a bad key or disabled API, over 5 s, or the platform's cap for Google's day used: autocomplete 1,800, details 450). Bodies at most 4 KB. Nothing about the search is logged |
| `GET /organisers/me/events` · `GET /organisers/me/events/{id}` | organiser (own events), `private, no-store` |
| `PUT /events/{id}/image[?fx=&fy=]` · `PATCH /events/{id}/image` (`{focus?, bannerFit?}`, at least one) · `DELETE /events/{id}/image` | organiser (own events, while draft or rejected). The photo is re-encoded with no metadata before it's stored (see `event_images`): 400 if it doesn't decode (or takes over 10 seconds), 413 over 2 MB, 429 (PUT) over 50 uploads a day per account (`Retry-After`), 503 when the decode queue is full. Admins: `…/admin/events/{id}/image`. See "Photo focus". PATCH: 200 with the event; 400 `fieldErrors.imageFocus` / `bannerFit`; 404; 409 locked or no photo |
| `GET /events/{id}/image?v=[&w=]` | public once published: at the current `v` (as `imageUrl` gives it) `public, max-age=3600, s-maxage=3600`, any other `v` or none (an old link) is a 307 to the current one, `w` kept (`no-store`, the bytes not read), so a guessed future version can't be cached ahead of a replacement; before that, the owning organiser or an admin, `private, no-store`. ETag `"<version>"` and Last-Modified; a matching `If-None-Match` (RFC 9110 §13.1.2: any tag of a list, weak or strong, or `*`; parsed by `lib/server/if-none-match.ts`, which ignores headers over 1 KB or 32 tags) is a 304 with the same headers (after the same access check, and without reading the bytes). `w` (additive; `320`, `640`, `1280` or `1920`, else 400 `fieldErrors.w`): the photo's WebP copy that wide, under the same access rule; at the current `v` `public, max-age=86400, s-maxage=3600` with ETag `"<version>-w<width>"`; a copy that doesn't exist for the photo's current version is answered with the photo as stored (its type, ETag `"<version>"`, the hour above). See "Event photo sizes" |
| `GET /events/{id}/photos/{photoId}` | as the photo above: public once published (`public, max-age=3600, s-maxage=3600`), before that the owning organiser or an admin (`private, no-store`). An extra photo (see "Extra event photos"); its bytes never change, so its id is its ETag (a match is a 304). 404 |
| `GET /events/{id}/going` | public (published only): `{count, closed, countHidden, interestedCount}` (`interestedCount`: every ticketless "I'm going" tap, separate from `count`, never to be added to it; null below 3 or for an external or ended event; see "Interested (going without a ticket)"). `public, max-age=0, s-maxage=15, stale-while-revalidate=45` (nothing in it depends on the caller; up to about a minute behind the names list) |
| `GET /events/{id}/going/attendees?cursor` | verified email with a profile that isn't suspended (403 otherwise); published only; 429 when rate-limited |
| `GET /events/{id}/going/me` · `DELETE /events/{id}/going/me` | signed in (own opt-in). `ticketName` (the name on the caller's own paid order here, to start a display name from) only while they are eligible with no profile; never the buyer's name of a ticket passed on to them |
| `PUT /events/{id}/going/me` | verified email, eligible ticket holder with a profile. 404 if Who's Going isn't open, 409 without a profile, 403 if not eligible or suspended |
| `GET /events/{id}/external-going` | public (published only): `{count, closed, countHidden}` for an external event ("Going on external events"). `public, max-age=0, s-maxage=15, stale-while-revalidate=45` |
| `GET /events/{id}/external-going/me` · `DELETE …/me` | signed in; `{going, open}`, `private, no-store`. DELETE idempotent, 429 over 30 an hour (shared with PUT) |
| `PUT /events/{id}/external-going/me` | verified email (403); 404 unpublished, 409 not external or ended, 429 over 30 an hour |
| `GET /events/{id}/interested/me` · `DELETE …/me` | signed in; `{interested, open}`, `private, no-store`. GET 404 unless published; DELETE idempotent in any state, 429 over 30 an hour (shared with PUT) |
| `PUT /events/{id}/interested/me` | verified email (403); 404 unpublished, 409 `code: "external"` or `"ended"`, 429 over 30 an hour. Idempotent |
| `GET /profiles/me` · `DELETE /profiles/me` | signed in (own profile; DELETE also removes every opt-in, every conversation the member is in, for both sides, and the photo, member photos, bio and handle). GET also has `profileId`, `profileVisible`, `bio?`, `instagramHandle?`, `hasAvatar`, `avatarUrl?`, `avatarThumbUrl?`, `photos` (`MemberPhoto[]`, oldest first), and `ProfileExtras`: `interests`, `spotifyPath?`, `spotifyUrl?`, `links` (`{url, label}[]`), `hasCover`, `coverUrl?`, `coverSmallUrl?` |
| `PATCH /profiles/me` `{displayName?, profileVisible?, bio?, instagramHandle?, interests?, spotifyPath?, links?}` | verified email, a profile (404), not suspended (403). Absent: unchanged; null or "" clears bio, handle or Spotify, null or `[]` interests or links. 400 fieldErrors (`links.0`… for one link); 503 `profile_extras_unavailable` for the last three before their migration |
| `PUT /profiles/me/cover` (raw JPEG/PNG/WebP) · `DELETE …/cover` · `GET …/cover[?size=small]` | as `/profiles/me/avatar`, at most 4 MB; 400 `fieldErrors.cover`; PUT and DELETE 503 `profile_extras_unavailable` before the migration. See "Covers, links and interests" |
| `GET /profiles/{profileId}/cover[?size=small]` | the profile photo's gate, limit (shares `avatar_views`) and headers, or an admin (logged) |
| `PUT /profiles/me/avatar` (raw JPEG/PNG/WebP) · `DELETE …/avatar` · `GET …/avatar[?size=thumb]` | PUT: verified, a profile (404), not suspended (403); 200 the profile; 400 not a supported image (or over 24 megapixels); 413 over 5 MB; 429 over 20 a day; 503 too many photos being decoded on the instance. DELETE: signed in, 204 idempotent. GET: the caller's own |
| `GET /profiles/{profileId}` | verified member with a profile, not suspended: `MemberProfile` (see "Member profiles"); 404 for anything they can't see; 429 |
| `POST /profiles/{profileId}/follow` · `DELETE …/follow` | POST: verified member with a visible profile, not suspended: `MemberFollow` `{status, followsYou}`, 201 new, 200 already there; 400 yourself; 403; 404 a profile they can't open; 409 `no_profile`, `profile_hidden` or `follow_limit`; 429 (60 new an hour; or `code: "requests_full"`, no Retry-After: 200 requests already waiting for them). DELETE: signed in; 204 always (unfollows or takes a request back). See "Following members" |
| `GET /profiles/{profileId}/been-to?cursor&limit` | verified; the profile's gate, and only while the member shows it (404 otherwise): public events, latest first; 429 over 60 per 10 minutes. See "Been to" |
| `GET /profiles/{profileId}/avatar[?size=thumb]` | the same gate (404 otherwise, also with a matching `If-None-Match`), or an admin (logged). WebP, `private, no-cache`, ETag (304); 429 over 600 per 10 minutes (members) |
| `POST /profiles/me/photos` (raw JPEG/PNG/WebP) | verified email (401/403); 503 while `NEXT_PUBLIC_MEMBER_PHOTOS` isn't `1`; 403 suspended; 404 no profile; 409 `code: "photos_full"` at 6 (before the allowance, the body or the decoder); 429 over 20 a day; 413 over 4 MB; 400 not a supported image (or over 24 megapixels; `fieldErrors.photo`); 503 too many photos being decoded on the instance. 201 `{photo, profile}` (`MemberPhotoResult`); 200 the same with the existing photo when the same image is already one of the caller's. See "Member photos" |
| `PATCH /profiles/me/photos/{photoId}` `{description}` · `DELETE …/photos/{photoId}` | PATCH: verified email, not suspended (403); 400 `fieldErrors.description`; 404 not one of the caller's photos (malformed ids included); 200 `{photo, profile}`. null or "" clears. DELETE: signed in, 204 idempotent (another member's or a malformed id is a no-op) |
| `GET /profiles/{profileId}/photos/{photoId}[?size=thumb]` | the profile photo's gate and limit (shares `avatar_views`), or an admin (logged by ids). The same 404 for anything else: hidden, blocked either way, suspended either way, the viewer without a profile, unknown or malformed ids, another member's photo id under this profile; a conditional request (`If-None-Match`) that fails the gate also gets this 404, never a 304. WebP, `private, no-cache`, ETag the photo id (304 only after the gate), `nosniff`, `Cross-Origin-Resource-Policy: same-origin` |
| `GET /admin/profiles/{profileId}` · `POST …/remove-content` `{fields, reason}` | admin. `AdminMemberProfile` (with the moderation log; remove-content adds `removed`). 400; 404 |

| `GET /admin/profiles/{profileId}` · `POST …/remove-content` `{fields, reason}` | admin. `AdminMemberProfile` (with the moderation log and `username`, whatever the visibility; remove-content adds `removed`). `fields` from `avatar`, `bio`, `instagram`, `username` (held 30 days, the member's clock restarted), `cover`, `links` (Spotify included). 400; 404 |
| `GET /admin/reports/{reportId}/avatar` · `…/cover` | admin: a profile report's copy of the photo or cover. 404 none |
| `GET /organisers/{organiserId}/follow` · `POST …/follow` `{notifyNewEvents?}` · `DELETE …/follow` | GET signed in, `{following, notifyNewEvents}` (404 not approved). POST verified email: 201 new (emails off unless `notifyNewEvents: true`) / 200 existing; 400 not a boolean (null included) or own organiser; 404; 409 500 follows; 429. DELETE signed in, 204 idempotent |
| `GET /me/following?cursor&limit` · `GET /me/following/events?cursor&limit` | signed in: `FollowedOrganiser` items; upcoming events of followed organisers (public event shape), soonest first |
| `GET /me/following/ids` | signed in (401 otherwise): `FollowingIds` `{organiserIds}`, the approved organisers the caller follows, most recently followed first (the order of `GET /me/following`), at most 500. `private, no-store` |
| `GET /me/privacy` · `PUT /me/privacy` | signed in: `MemberPrivacy` `{showAsGoing, showBeenTo, openFollows}`. PUT takes any of them (at least one, booleans; 400 `fieldErrors`) and answers with all; 429 only when turning something on. See "Member privacy" |
| `GET /me/social` | signed in: `{beenToCount, followerCount, followingCount, followRequestCount}`, each its list's length |
| `GET /me/followers` · `GET /me/following/members` · `GET /me/follow-requests` (`?cursor&limit`) | verified, not suspended (403): `FollowMember` items, newest first; 429 over 120 pages per 10 minutes together |
| `DELETE /me/followers/{profileId}` | signed in: removes a follower, silently; 204, idempotent |
| `DELETE /me/follow-requests` | signed in: declines every waiting request, silently; 204, idempotent |
| `PUT /me/follow-requests/{profileId}` · `DELETE …/{profileId}` | PUT: verified; approves, 200 `MemberFollow`, idempotent, 404 without such a request. DELETE: signed in; declines, silently; 204 |
| `GET /me/been-to?cursor&limit` | signed in: `{event, checkedInAt}` items, latest first |
| `GET /me` | verified email (`requireVerifiedCaller`: 401 signed out, 403 unverified): the caller's own `AccountSummary`, `private, no-store`. `upcomingCount`: how many published events that haven't started yet (`starts_at > now()`, so an event in progress no longer counts) the caller holds a ticket for (`member_held_tickets`, as Who's Going: a ticket of a `paid` order whose `buyer_email` equals their verified email ignoring case, no +tag or Gmail-dot folding, that they haven't sent to someone who accepted it; or a ticket sent to them that they accepted and still hold, its order paid; see "Ticket transfers"). Free tickets are A$0 paid orders and count; a partly refunded order stays `paid` and counts; pending, failed, refunded and oversold orders don't. Distinct events: several orders, a group order, or bought and received tickets for one event count once. Only the token's email and user id decide whose tickets are counted. One query on `orders_paid_email_event_idx` (`lower(buyer_email), event_id`, paid only; `20261201000000_member_upcoming_index.sql`) and `ticket_transfers_holder_idx`. `username` (if set) and `usernameChangeableAt` (only while a change has to wait) from `member_username_state`, in the same statement (see "Usernames"). `GET /profiles/me` isn't used for this: it's a 404 for a member without a Who's Going profile |
| `GET /me/account-deletion` | signed in (`requireCaller`; no verified email needed): what deleting the account would do, `AccountDeletionState`, `private, no-store` (`lib/server/handlers/account-deletion.ts`; see "Account deletion"). `mode`: `admin` (the token's app_metadata), `host` (the account's organiser has a Stripe account or any event, drafts included), else `delete`; `host: {name, requestedAt}` in host mode only (`requestedAt`: the open deletion request's time, ISO 8601, or null: none open; see "Host requests"), and `requestedAt` (the same) in every mode, so an account whose host page support already closed still sees its open request. `recentSignIn`: this session signed in within `RECENT_SIGN_IN_MINUTES` (10; `lib/account-deletion.ts`), from the token's `amr` (`Caller.authenticatedAt`; sign-in methods only). `withdrawsBuyerDetails`: the email is confirmed, so the deletion withdraws the name and email from orders bought with that exact address (and its waitlist places); false, nothing by address. `upcoming: {bought, received}`: distinct events not ended yet (any status: the tickets still work) the caller holds tickets for (`member_held_tickets`), bought by their verified email (none for an unverified one) and received through accepted transfers. One statement. 401 signed out |
| `DELETE /me` `{"confirm": "DELETE", "appleAuthorizationCode"?: string}` | signed in (`requireCaller`; not verified-only: deleting your own account is never gated on verification). Deletes the account at once: `private.delete_account`, one statement, so one transaction (see "Account deletion"). Checks, in order: the body (400 `code: "confirm_required"`, `fieldErrors.confirm`: anything but the exact word; then 400 `invalid_apple_authorization_code`, `fieldErrors.appleAuthorizationCode`, when `appleAuthorizationCode` is present but not 1 to 1024 characters of `[A-Za-z0-9._~+/=-]`, `null` included), this session's sign-in within 10 minutes (403 `recent_sign_in_required`; a token whose `amr` gives no time fails closed), the allowance (`account_deletions`, 10 an hour; 429 with Retry-After), then the deletion: 204 `private, no-store` (deleted, or already gone: a concurrent deletion, also when the allowance's own row fails its foreign key because the account went meanwhile); 409 `host_account` / `admin_account` (nothing changed); 503 `try_again` with `Retry-After: 5` on a deadlock (40P01), serialization failure (40001) or the function's 5-second lock timeout (55P03), rolled back whole. The same token then gets 401 everywhere (Supabase Auth no longer knows the user). With a valid `appleAuthorizationCode`, a `deleted` result is followed, after the response and best effort, by Sign in with Apple's revocation for the account's own Apple identity (see "Account deletion"); it never changes the answer. Never logs the email, token, body, Apple code or Apple tokens |
| `POST /me/account-deletion` | signed in (`requireCaller`; no body, no recent sign-in needed). A host asks support to delete their account (`private.request_account_deletion`, one statement; see "Account deletion", "Host requests"). 200 `AccountDeletionRequestState` `{requestedAt}` (ISO 8601), `private, no-store`: a new open request, or the one already open (idempotent; only a new one takes the allowance and emails the admins, after the response). 409 `code: "delete_instead"` when the account isn't a host (no Stripe account and no event: `DELETE /me` deletes it), `admin_account` for an admin; 429 past 5 new requests a day (`account_deletion_requests`, Retry-After); 401 signed out, or the account deleted mid-call; 503 `try_again` with `Retry-After: 5` on a deadlock, serialization failure or lock timeout (nothing changed). Never logs the email or token |
| `POST /me/account-deletion/cancel` | signed in (`requireCaller`; no body). Withdraws the caller's open deletion request (`private.withdraw_account_deletion`); a waiting admin email is dropped. 200 `{requestedAt: null}`, `private, no-store`, whether or not one was open (idempotent). Only ever the token's own request. 401 signed out; 503 `try_again` with `Retry-After: 5` on lock trouble (support's completion holding the request; nothing changed) |
| `GET /me/tickets?cursor&limit` | verified email (`requireVerifiedCaller`: 401 signed out, 403 unverified): the caller's My tickets, `MyTicketsPage` (`lib/server/handlers/my-tickets.ts`), `private, no-store`, one card per order or received ticket. Orders: `paid`, `refunded` and `oversold_refund_required` orders whose `buyer_email` equals the verified email ignoring case (the exact address, as `member_held_tickets` and the send's control match: never +tag or Gmail-dot folding, never `buyer_email_key`, the free-order allowance's folded key); pending and failed ones aren't listed. Each order card has its `orderId` (its page is `/checkout/success?session_id={orderId}`), status and `refundReason`, `totalCents`, `ticketCount`, and of the tickets the caller still holds `heldCount`, `pendingCount` (on offer, not expired) and `checkedInCount`, and `ticketTypeName` when there's one type. Received: each transfer the account accepted (superseded ones too: `void`), with the transfer's id and reference, `fromName`, `holderName`, `acceptedAt`, the type, `status` (`valid` while held, as `member_held_tickets`, else `void`) and `checkedInAt` only while valid; nothing of the sender's order (no order id or reference, buyer, amounts or other tickets; the event's own title). Both carry `section`, `eventTitle`, `eventListed` and, only while the event is published, its slug, times, zone, venue name, suburb and photo (`imageUrl`, `imageFocus`): on every card, valid or not (refunded, sent away, void), unlike the ticket page and the received page, which show them only while the tickets are valid; they're the event's public details, and a past card still says which night it was. Never a ticket code or issued code, the buyer's name or email, Stripe ids or the fee split. `section` `upcoming`: the caller holds a ticket of it (`member_held_tickets`) and the event hasn't ended (in progress, and unlisted events, included); `past` otherwise (ended, refunded or oversold, every ticket sent away, a void received ticket). Upcoming first by the event's `starts_at`; then past by its `ends_at`, newest first (a refunded or sent-away card of an event still to come is past and sorts first); ties by kind, then id. `counts: {upcoming, past}` over the whole lists, on every page (an empty one too); not `upcomingCount` (distinct published events not started yet). 20 a page by default, 50 at most; 400 a bad cursor. Only the token's email and user id pick the cards: nothing in the query does. One read-only statement: every card is numbered, the page cut, and only the page's cards joined to their details. Paid orders by `orders_paid_email_event_idx`, refunded and oversold ones by `orders_refunded_email_idx` (`lower(buyer_email)` where `status in ('refunded', 'oversold_refund_required')`; `20261205000000_member_refunded_orders_index.sql`, applied before the app: without it the route still answers, but that branch reads every order), received ones by `ticket_transfers_holder_idx`, tickets by `tickets_order_idx` |
| `PUT /me/username` `{username}` | verified email (see "Usernames"): claims it, normalised (NFKC, trimmed, one leading `@` dropped, lower case). 200 `AccountSummary`; the same name again is a 200 that changes nothing. 400 `fieldErrors.username`; 401; 403 suspended; 409 `code: "username_taken"` (live or held: the same answer) with `fieldErrors.username`; 429 `code: "username_change_too_soon"` with `changeableAt` and Retry-After; 429 past the lookup allowance (`username_lookups` 30 / 10 minutes and `username_lookups_daily` 100 / 24 hours, shared with the check, taken before the lookup) or the saves allowance (`username_changes` 10 / 24 hours, PUT only, taken before the claim) |
| `DELETE /me/username` | signed in (no verified email needed; suspended members too). The name is held 30 days; the clock isn't reset. 204, idempotent |
| `POST /me/username/check` `{username}` | verified email. A POST so the name stays out of URLs and logs. 200 `UsernameCheck` `{username, available, yours?}`: `available` false for a live or held name alike (the caller's own released name included), `yours` for (a spelling of) their current name. 400; 403 suspended; 429 (the allowance PUT uses). Says nothing about the caller's clock |
| `POST /holder-messages/stop` `{token}` (or `?token=…` with a form body, RFC 8058 one-click) · `GET /holder-messages/stop?token=…` | public (the emailed token is the credential; see "Messages to ticket holders", "Stopping messages"). POST 200 `{status: "stopped", organiserName?}` (idempotent); 400; 404. GET changes nothing: 303 to `/holder-messages/stop#token=…` |
| `POST /follows/unsubscribe` `{token}` | public (the emailed token is the credential). 200 `{status: "unsubscribed", organiserName?}` (idempotent); 400; 404 |
| `POST /admin/organisers/{organiserId}/remove-video` `{reason}` | admin. 200 `AdminOrganiserRecord` (unchanged, nothing logged, without a video); 400; 404 |
| `PUT /organisers/me/logo` (raw JPEG/PNG/WebP) · `DELETE /organisers/me/logo` | PUT: an approved organiser (403 otherwise, before the body is read); 200 the organiser record (`logoUrl`), `private, no-store`; 400 `fieldErrors.logo` (not a supported image, or over 24 megapixels); 409 no longer approved by the time it's written; 413 over 2 MB; 429 over 20 a day; 503 too many images being decoded on the instance. DELETE: signed in, any status; 200 the record without `logoUrl` (idempotent); 404 no organiser |
| `GET /organisers/{organiserId}/logo[?size=thumb][&v=…]` | public while the organiser is approved: at the current `v` `public, max-age=3600, s-maxage=3600`, otherwise `private, max-age=3600` (the current logo whatever `v` says); otherwise an admin or the owner with a bearer token (`private, no-store`). WebP 512 px (96 px thumbnail), `x-content-type-options: nosniff`, ETag (304). 404 for anything else: unknown, no logo, not approved without the right token, not a uuid |
| `POST /admin/organisers/{organiserId}/logo` (raw JPEG/PNG/WebP) | admin. An approved organiser's first logo (a platform-managed one has no owner to add it), logged as the Sheltüh team's edit (`private.admin_add_organiser_logo`). 200 `AdminOrganiserRecord`; 400 `fieldErrors.logo`, 413, 503 as the organiser's own upload; 403; 404; 409 not approved, or `code: "has_logo"` (never replaced: remove it first); 429 over 200 a day |
| `POST /admin/organisers/{organiserId}/picture-email` | admin. Emails an approved organiser without a logo, at its contact address, to add one (in the hand-sent emails' allowance). 200 `{sent: true}`; 403; 404; 409 has one, not approved, or platform-managed; 429; 503 not sent |
| `POST /admin/organisers/{organiserId}/remove-logo` `{reason}` | admin. 200 `AdminOrganiserRecord` (unchanged, nothing logged, without a logo); 400 `fieldErrors.reason` (1–500 characters, cleaned like a message); 403; 404 |
| `PUT /organisers/me/cover` (raw JPEG/PNG/WebP) · `DELETE /organisers/me/cover` | As the logo's: PUT an approved organiser (403 otherwise, before the body is read); 200 the organiser record (`coverUrl`, `coverSmallUrl`), `private, no-store`; 400 `fieldErrors.cover` (not a supported image, over 24 megapixels, or too detailed to fit); 409 no longer approved by the time it's written; 413 over 4 MB; 429 over 20 a day; 503 too many images being decoded. DELETE: signed in, any status; 200 the record without them (idempotent); 404 no organiser |
| `GET /organisers/{organiserId}/cover[?size=small][&v=…]` | As the logo's: public while approved (current `v`: `public, max-age=3600, s-maxage=3600`; otherwise `private, max-age=3600`), else an admin or the owner with a bearer token (`private, no-store`). WebP 2240 × 640 (1120 × 320 small), `nosniff`, ETag (304). 404 for anything else |
| `POST /admin/organisers/{organiserId}/remove-cover` `{reason}` | admin. As remove-logo |
| `PUT /organisers/me/tags` `{profileTags, customTags}` | an approved organiser (403 otherwise, before the body is read). 200 the organiser record (`profileTags` in list order, `customTags` cleaned; unchanged and nothing logged if it already was so), `private, no-store`; 400 `fieldErrors.profileTags`, `.customTags` or `["customTags.<i>"]` (also for a refusal by the database's checks); 409 status changed (see "Organiser profiles", "Categories") |
| `POST /admin/organisers/{organiserId}/remove-tags` `{reason}` | admin. Clears the own words (`customTags`) only. 200 `AdminOrganiserRecord` (unchanged, nothing logged, without any); 400 `fieldErrors.reason`; 403; 404 |
| `PUT /profiles/me` | verified email, not suspended (403). Creating needs `adultConfirmed: true` (an explicit `false` is a 400); a rename (no `adultConfirmed`) with no profile is a 404. Display names are checked in `lib/server/profile-input.ts`: no control, invisible or default-ignorable characters (U+FE0E/FE0F allowed), at least one letter or digit, at most 4 combining marks per character, no links, emails or @handles, no Latin/Cyrillic/Greek mix within a word, and no reserved names, compared on a lookalike skeleton |
| `GET /conversations?cursor` | verified member: own conversations, newest activity first |
| `POST /conversations` `{attendeeId, body}` \| `{profileId, body}` | verified member going to the same open event. 201; 400 invalid/links/self, 403 not going or suspended, 404 member unavailable (also: blocked either way, a pair whose conversation was deleted, or the recipient over their incoming cap), 409 conversation exists, 429 |
| `GET /conversations/unread` | verified member: `{count}` of conversations with something unread |
| `GET /conversations/{id}/messages?after\|before` · `POST …/messages` `{body}` | verified participant (404 otherwise). POST: 409 while awaiting a reply, 403 suspended, 429 |
| `POST /conversations/{id}/decline` | signed-in recipient of a request (204, idempotent); 409 otherwise; 404 non-participant |
| `POST /conversations/{id}/read` `{lastReadMessageId?}` | verified participant (204) |
| `GET /blocks?cursor` · `POST /blocks` `{conversationId}\|{attendeeId}\|{profileId}` · `DELETE /blocks/{blockId}` | signed in (own blocks). POST 201 (new, or one the caller already has), 400 self, 404 not something the caller can currently see (including already blocked either way), 429 (30 per 24 hours); DELETE 204, idempotent |
| `POST /reports` `{conversationId, messageId?}\|{attendeeId}\|{profileId}, reason, details?` | signed in (a verified email for `profileId`). 201; 200 with the open report when the caller already has one about that profile's member (this is added to it); 400 yourself; 404 not yours (for `profileId`: not visible to the caller and not someone they blocked); 429. Admin reports carry `targetType`, `reportedProfileId?` and, for profiles, the copies, and `additions?` (`{reason, details?, createdAt}[]`) |
| `POST /reports` `{eventId, reason, details?}` | signed in. `ReportReceipt`: 201; 200 with the caller's open report about it, which this is added to; 400 `fieldErrors`, or their own event; 404; 429; 503 `profile_extras_unavailable` before the migration. See "Event reports" |
| `GET /admin/reports?status` · `POST /admin/reports/{id}/resolve` `{action, note?, additionsSeen?}` · `GET /admin/reports/{id}` | admin. GET: one report as it is now; 404. `action`: `dismiss`, `suspend` (members) or `action` (events); the wrong one is a 400. 409 if already resolved, or `code: "report_changed"` (still open) if it has more `additions` than `additionsSeen` (left out: not checked) |
| `GET /favourites?cursor&limit` | signed in: own favourited published events, newest favourite first, in the feed's public shape plus `favouritedAt` |
| `GET /favourites/ids` | signed in: `{eventIds}` (at most 500) |
| `PUT /events/{id}/favourite` · `DELETE /events/{id}/favourite` | signed in (no verified email needed). `{eventId, favourited}`. PUT: 404 not published, 409 at 500. DELETE: idempotent; 404 only with no favourite and the event not published |
| `POST /events/{id}/view` `{source?, code?}` | public. 204 (counted or not); 404 not published |
| `POST /events/{id}/outbound` | public, no body needed (`{}`). 204 (counted or not); 404 not a published external event |
| `GET /organisers/me/events/{id}/tracking-links` · `POST …` `{label}` · `DELETE …/tracking-links/{linkId}` | organiser (own events). POST 201; 400 label; 409 label taken or 20 links. DELETE 204, idempotent |
| `GET /organisers/me/events/{id}/promo-codes` · `POST …` (`CreatePromoCodeInput`) · `PATCH …/promo-codes/{promoCodeId}` `{active?, maxUses?, endsOn?}` · `DELETE …/promo-codes/{promoCodeId}` | organiser (own events), `private, no-store`. GET 200 `{items}`; POST 201 `PromoCode`; PATCH 200 (a field left out is unchanged, null clears it); 400 with `fieldErrors`; POST 409 code taken (`fieldErrors.code`), 20 codes, external event or reserved seating. DELETE 204, idempotent; 409 `promo_code_used` once an order has used it. 503 `promo_codes_unavailable` before the migration. See "Promo codes" |
| `GET /organisers/me/events/{id}/analytics?from&to&compare` · `…/analytics.csv` | organiser (own events). 400 bad range. The JSON has `waitlistCount` (people on the event's waitlist now: a count only) |
| `GET /organisers/me/events/{id}/orders?cursor&limit` · `POST …/orders/search` `{q, cursor, limit}` · `GET …/orders.csv` | organiser (own events), or admin (platform-managed organisers' events only; anything else 404); 403 suspended or not approved. The event's orders with buyers' names and emails for 12 months after it ends (`EventOrders`), and each order's tickets sent on with their holders (`holders`); see "Organiser orders". `GET …/orders?q=` is 400 (search is the POST, so the text is never in a URL). 429 `rate_limited` (reads 240 per 10 minutes; exports 10 an hour, each logged) or `daily_limit` (25,000 rows per account per event per day, list and export together); the CSV is 409 over 20,000 orders, decided on a count before anything is logged. `private, no-store` |
| `POST /organisers/me/events/{id}/check-ins` `{code, requestId}` · `GET …/check-ins` · `POST …/check-ins/{checkInId}/undo` `{reason}` | organiser (own events), or admin (platform-managed organisers' events only; anything else 404); see "Check-in". Every ticket outcome is 200; 400 bad body, 404, 409 request id reused for another code, 413, 429. `checkInId`s are uuids |
| `GET /organisers/me/analytics/overview?from&to&compare` · `…/overview.csv` | organiser: all own events. 400 bad range |
| `GET /organisers/me/plan` | organiser (any status). 200 `HostPlan`: Free or Pro, why, until when, and what can be bought or managed |
| `POST /organisers/me/plan/checkout` | organiser. 200 `{url}` (Stripe's page); 404 `billing_off`; 409 `already_subscribed` / `has_free_access`; 429; 502 or 503 `billing_unavailable` |
| `POST /organisers/me/plan/portal` | organiser at any status, billing on or off. 200 `{url}`; 404 `no_billing_account`; 429; 502 |
| `GET /organisers/me/events/{id}/insights` | organiser with Pro (own events; see "Pro plan"). 200 `EventInsights`; 404 first, then 402 `pro_required`, then 409 `external_ticketing`, then 429 |
| `GET /organisers/me/insights/compare?events=id,id` | as above, for 2 to 5 own events. 200 `EventComparison`; 400 `fieldErrors.events` |
| `GET` / `POST /admin/organisers/{id}/pro` `{until, reason}` · `POST …/pro/end` `{reason}` | admin. 200 `AdminHostPlan`; 400 `fieldErrors`; 404; giving is 409 unless they're approved; 503 `pro_unavailable` before its migration |
| `GET /organisers/me/overview` | organiser: own events only. `OrganiserOverview` (this week's tickets, views, new followers; the banner's event; the next two events; drafts count; Performance). `private, no-store`; 60 a minute per account with the other summary read (429 `rate_limited`). See "Organiser dashboard summaries" |
| `GET /organisers/me/events/summary?filter&cursor&limit` | organiser: own events only. `OrganiserEventSummaryPage` (`filter` `all` (default), `live`, `drafts`, `past`; 400 `fieldErrors.filter` otherwise; counts per filter on every page). `private, no-store`; 60 a minute per account with the other summary read (429 `rate_limited`). See "Organiser dashboard summaries" |
| `GET /admin/organisers?status&q&limit&cursor` · `POST /admin/organisers/{id}/approve` · `…/reject` | admin. Items (and the decision responses) are `AdminOrganiserRecord`: the full record plus `recentEdits` (newest 20 log entries), most recently updated first. `q` (optional, at most 100 characters used): name, contact email or social handle containing it, ignoring case and accents (NFKD, combining marks removed; a leading `@` is ignored for handles; LIKE wildcards match literally); no index (a substring of a folded expression), it scans one status's organisers. Control characters in `q` are dropped. `limit` 20 by default, at most 50. The admin event editor's organiser picker searches with it. Approve/reject: 409 unless pending |
| `POST /admin/organisers/{id}/event-review` `{required, reason}` | admin (see "Publishing events"). Turns review of the organiser's events on or off, any status; logged as a `profile_edit` with the reason. 200 `AdminOrganiserRecord` (`eventReviewRequired`; unchanged and nothing logged if it already was so); 400 `fieldErrors.required` (not a boolean) or `fieldErrors.reason` (1–500 characters, cleaned like a message); 404 |
| `POST /admin/organisers/{id}/suspend` `{reason}` | admin. Takedown of an approved organiser (see "Organiser profiles"). 200 `{organiser, eventsUnpublished, submissionsRejected}`; 400 reason missing, over 500 characters or with control/invisible characters; 404 unknown; 409 not approved |
| `GET /admin/events?status&q&upcoming&platformManaged&recent&edited&limit&cursor` · `POST /admin/events/{id}/approve` · `…/reject` · `…/unpublish` `{reason?, reviewFuture?}` | admin. Soonest first (with `recent`, newest publish first). `q` (optional, control characters dropped, at most 100 characters used): title or organiser name containing it, ignoring case and accents, LIKE wildcards literal; no index (it scans one status's events). `upcoming` (`1`/`true`, `0`/`false`): only events that haven't ended (`ends_at > now()`, in progress included), or all; absent means `1` for `status=published` and `0` for every other status. `platformManaged` (`1`/`0`): only platform-managed organisers' events, or only the others; absent, both. `recent` (`1`/`true`, only with `status=published`, else 400 `fieldErrors.recent`): events whose latest approval (an admin's or the organiser's own publish) was in the last 14 days, newest first, ended ones included unless `upcoming=1` (`event_moderation_log_approved_idx`). `edited` (`1`/`true`, only with `status=published` and without `recent`, else 400 `fieldErrors.edited`): "Recently edited", events their organiser changed themselves in the last 14 days, newest first, with `organiserEditedAt` (see "Live edits"; `event_moderation_log_edited_idx`). 400 (fieldErrors on the parameter) for any other boolean value. Approve: 409 if the event's organiser isn't approved. Unpublish: optional `reason` (1–500 characters, cleaned like a message; absent, null or blank: none), logged and stored as the event's `rejectionReason`, which the organiser sees; optional `reviewFuture` (boolean; true: also turns on review of the organiser's events in the same transaction, `private.admin_unpublish_event`); 400 `fieldErrors.reason` / `fieldErrors.reviewFuture`; 409 not published (nothing changed). Items are `AdminEventRecord`s (`EventRecord` plus `organiserPlatformManaged`, `curation: { boost, excluded }`, default boost 1 / not excluded, and for published events `publishedAt` and `publishedBy`, `"organiser"` or `"sheltuh"`), so the review queue shows `ticketingMode`, `externalTicketUrl`, `externalProvider`, `ticketingLocked` and the trending curation without a request per row |
| `GET /admin/summary` | admin. `AdminSummary`, counts only (no names, titles or addresses): `reportsOpen {count, oldestAt}`, `eventsPending {count, soonestStartsAt, startingSoon, startingSoonHours: 72}` (the last three over events not ended), `organisersPending {count, oldestAt}` (oldest last update), `emailsFailed {count}` and `emailsRetrying {count}` (ticket emails: failed, or pending after a failed attempt), `doorEvents {count, windowHours: 24}` (published, Sheltüh-ticketed, platform-managed, not ended, starting within 24 hours), `eventsPublishedByOrganisers {count, windowHours: 72}` (events still published whose latest approval in the last 72 hours was the organiser's own publish; optional in the type, so a client tolerates an older server), `transfersOpen {count}` (organiser transfers `failed` or `held`: the Payouts badge; a second small read on `order_transfers_status_idx`, 0 before the delayed payouts migration is applied; optional in the type). One query plus that read; each part is served by an index |
| `POST /admin/organisers` | admin. A platform-managed organiser (see "Admin authoring"): the application's fields and rules. 201 `AdminOrganiserRecord`; 400 fieldErrors |
| `GET /admin/invites?status&cursor&limit` · `POST /admin/invites` `{kind, email, consent, organiser?}` · `POST /admin/invites/{inviteId}/resend` · `POST …/revoke` | admin (see "Account invites"). List: `Paginated<AdminInviteRecord>`, status `pending` (default), `accepted`, `revoked` or `expired` (400 otherwise), newest first. Create: 201 `{invite, emailSent}`; 400 fieldErrors (`kind`, `email`, `consent`, `organiser`, `organiser.<field>`); 409 a pending invite for the address, or its account already has an organiser; 429; 503 without `SUPABASE_ADMIN_INVITE_KEY` (nothing written). Resend: 200 `{invite, emailSent}`; 404; 409 accepted or revoked (or its inviter is no longer an admin); 429 within a minute or over the allowance; 503. Revoke: 200 the invite; 404; 409 not pending |
| `POST /invites/view` `{token}` · `POST /invites/account-link` `{token}` | public (the emailed token is the credential), private, no-store. View: `InviteView` (`account` `new` / `existing` / `unconfirmed`), read-only; 400; 404; 410 `code` `expired` / `revoked` / `used`. Account link: deletes unconfirmed accounts someone registered with the address (keeping a fresh invite account from an earlier press), then `{tokenHash}`; 400; 404; 410; 409 `code: "has_account"`; 429 (10 per link, 20 an hour per client, counting only tokens that match an invite); 503 `code: "unavailable"` (no key, Supabase Auth failed, or the address's account couldn't be made safe) |
| `GET /invites/me` · `POST /invites/accept` `{inviteId}` | verified email. Me: the pending invite for the caller's address (`MyInvite`); 404 none. Accept: 200 `{kind, organiserId?}` (idempotent); 404 unknown or another address's; 409 the account already has an organiser; 410 `code` |
| `GET /admin/organiser-links?cursor&limit` · `POST /admin/organiser-links` · `POST /admin/organiser-links/{linkId}/cancel` | admin (see "Organiser links"). List: `Paginated<AdminOrganiserLinkRecord>`, every link newest first (`status` `active`, `used`, `cancelled` or `expired`, the creator's email, the organiser's current name), never a token or its hash. Create: no body; 201 `{link, url}` (`url` = `${NEXT_PUBLIC_SITE_URL}/organisers/join#token=…`, the only response that ever carries the token); 429 over 20 an hour (this admin) or 50 a day (everyone). Cancel: 200 the link; 404; 409 not active (used, cancelled or expired) |
| `POST /organiser-links/view` `{token}` | public (the token is the credential), private, no-store; read-only. 200 `{expiresAt}`; 404 `code: "unavailable"` for a malformed, unknown, used, expired or cancelled link, or one whose creator is no longer an admin (one message for all: "This link has expired or was already used — ask Sheltüh for a new one."); 429 over 60 an hour per client (every request counts) |
| `POST /organiser-links/join` `{token, displayName?, categories?}` | verified email (any address). 200 `{organiserId, displayName}` (idempotent for the account that used the link); 400 fieldErrors `displayName` / `categories` (the application's rules, plus no control or invisible characters in the name, no name only Sheltüh may use, and at most 6 categories as sent, repeats dropped; required when the account has no organiser, ignored for a pending application); 401; 403 unverified; 404 `code: "unavailable"` (as view); 409 `code` `already_organiser` / `rejected` (rejected, taken down, or pending again after a takedown; the link stays unused) or `conflict` (an application arrived at the same moment); 429 over 10 an hour per account or 30 per client (every attempt counts) |
| `GET /admin/events/{id}` · `POST /admin/events` · `PATCH /admin/events/{id}` | admin (see "Admin authoring"). `AdminEventRecord`. The event body's `state` and `timeZone` as the organiser's (see "Events: state and time zone"; PATCH without them keeps the stored place). The body's optional `location` as the organiser's (400 / 503 as there; an admin's publish needs none). POST: the event body plus `organiserId`, `publish?`; 201; 400 fieldErrors (`organiserId` unknown; `ticketTypes` paid for a platform-managed organiser); 409 organiser not approved. PATCH: the event body with `ticketingMode` required, `expectedUpdatedAt`, `publish?`, `reason?` (≤500); 200 (unchanged if nothing changes); 400 fieldErrors (incl. `reason` to change an approved event's mode or link); 404; 409 stale version (`fieldErrors.expectedUpdatedAt`), orders on a switch to external, sold ticket types, or organiser not approved when publishing |
| `PUT /admin/events/{id}/image` · `PATCH /admin/events/{id}/image` (`{focus?, bannerFit?}`) · `DELETE /admin/events/{id}/image` | admin, any status. As the organiser's (413, 400, 503; re-encoded with no metadata, see `event_images`), but with no daily limit, logged `edited` (PATCH: nothing logged when unchanged); 404; PATCH 409 no photo |
| `POST /admin/events/{id}/photos[?description=]` · `DELETE /admin/events/{id}/photos/{photoId}` | admin, any status (see "Extra event photos"). POST: raw image bytes, the main photo's rules (400, 413, 503), `description` at most 100 characters without links; errors under `fieldErrors.extraPhotos`; 409 with 6 already, or the same image with another description (with the same one: nothing added); 503 before the migration. DELETE: nothing changes when the event hasn't that photo. Both 200 with the event, logged `edited`; 404 |
| `GET /admin/events/{id}/curation` · `PUT …/curation` `{boost, excluded, reason}` | admin, any status (see "Trending"). `{eventId, boost, excluded, updatedAt, log}` (newest 20 changes). PUT: 200 (unchanged, nothing logged, if nothing changes; logged `curated` otherwise); 400 fieldErrors (`boost` a number from 0.5 to 2, rounded to 2 places; `excluded` a boolean; `reason` 1–500 characters); 404 |
| `PATCH /admin/events/{id}/ticketing` `{ticketingMode, externalTicketUrl?, externalFree?, externalPriceFromCents?, reason}` | admin. Any status. 200 with the event (logged as `ticketing_changed`; unchanged, and nothing logged, if nothing would change); 400 fields (`ticketingMode` is required) or reason (1–500 characters); 404; 409 switching to external an event with orders |

Lists are paginated with an opaque `cursor` (`nextCursor` in the
response). It's currently a row offset, fine at this scale.

JSON request bodies over 256 KB are refused with 413. Every error response
is `cache-control: private, no-store`, and so is every admin response
(`admin.ts`, `admin-authoring.ts`, `email-outbox.ts`, `invites.ts`, `organiser-links.ts`, `reports.ts`,
`trending.ts`) and every response about the signed-in caller.
`tests/server/private-gets.test.ts` checks every authenticated GET answers
`private`, and that every GET route is listed there, as public on purpose,
or as tested elsewhere.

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
  in the pool was not given back. Never more queries are in flight than
  connections; the rest wait in line, in order, for at most 10 seconds
  (`QUEUE_MAX_WAIT_MS`). One that has waited that long leaves the line, is
  never sent, and its request answers 503 "Sheltüh is busy. Try again in a
  moment." (a 503 isn't reported to error tracking; one log line a minute at
  most says queries were turned away; `tests/db-concurrency.test.ts`,
  `tests/server/db-queue-wait.test.ts`). **TLS:** for any host that isn't this machine, TLS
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
| Going counts `GET /events/{id}/going` (`count`, `interestedCount`) and `…/external-going` | `public, max-age=0, s-maxage=15, stale-while-revalidate=45` | about 1 minute (also behind the live Who's Going names list) |
| Event page HTML `/events/{slug}` (a page, not the API: its link-preview metadata, the published event as `GET /events/slug/{slug}` sends it, and its JSON-LD; see "Search engines") | Next's ISR, `revalidate = 60` (`app/events/[slug]/page.tsx`): served from Vercel's cache, rendered again in the background once 60 seconds old; every event page is marked stale at once (`Deps.revalidateEventPages`, `revalidatePath("/events/[slug]", "page")`) by a publish, an admin's approval, edit, photo change or unpublish, a live edit that changed something and an organiser's suspension that took events down (`tests/server/event-page-cache.test.ts`) | about 1 minute when nothing marked it stale; the next visit after a change otherwise. Nothing about the visitor is in it: the HTML holds the public event only, the browser loads the event again for current availability, and Who's Going, "I'm going" and saved state all load in the browser (`components/LiveEventDetails.tsx`; `tests/EventPageCache.test.tsx`, `tests/server/event-page-render.test.ts`). A path that can't be an event's slug (`events_slug_check`, at most 200 characters; `isEventSlug`, `lib/server/share-metadata.ts`) is a 404 straight away, never the shell |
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
- **Not published, or the read failed:** the page renders the client-side
  shell alone, as it did before, and the browser's own load decides what
  shows (the "Lost?" state for a 404). Its metadata is the noindex "not
  found". Nothing of a draft, pending, rejected or taken-down event is in
  the HTML (`tests/server/event-page-render.test.ts`).
- **Time-dependent parts and hydration.** The page is rendered once and
  served for a while, so "has it ended", the refund deadline and which date
  stands for a group are read against the server's clock (`renderedAt`)
  while the browser takes over the HTML, then against the real clock
  straight after. That keeps hydration from mismatching on a cached page
  (`tests/LiveEventDetails.test.tsx`).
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
  suspended, so a cached copy could outlive a takedown.
- **`/sitemap.xml`** (`app/sitemap.ts`, `lib/sitemap.ts`,
  `lib/server/sitemap.ts`): the public static pages, every published event
  that hasn't ended and every approved organiser, rebuilt at most every 10
  minutes. Empty without `NEXT_PUBLIC_SITE_URL`. If the database can't be
  read the previous copy keeps being served; only a build falls back to the
  static pages alone.
- **`/robots.txt`** (`app/robots.ts`, `lib/robots.ts`): signed-in areas,
  checkout, emailed-link pages, search results and `/api/` are disallowed.
  The public reads and images that public pages are built from are allowed
  back (`ROBOTS_ALLOW_API`), so a rendering crawler can load them. Pages
  that rely on `noindex` to stay out of results (`/members/*`, an event's
  share page) are left crawlable so the `noindex` is read
  (`tests/seo-routes.test.ts`).

## Code map

- Pro plan: see its section; tests `tests/server/host-plan.test.ts`,
  `…/host-plan-before-migration.test.ts` and `…/insights.test.ts`.
- `lib/server/handlers/*`: one function per route. Each takes
  `(request, params, deps)`, so tests can pass a real test database and a
  fake Stripe.
- `lib/server/records.ts`: the SQL that reads each record, and the
  row → API-shape mappers.
- `lib/server/deps.ts`: the production wiring (postgres.js, Supabase Auth,
  Stripe, SMTP), read from env.
- `lib/api/*`: the browser-side client for the same routes.
- Usernames: rules `lib/username.ts` (browser-safe) and
  `lib/server/username-input.ts`, handlers `lib/server/handlers/usernames.ts`
  (routes `app/api/me/username/route.ts`, `…/check/route.ts`), client
  `setMyUsername`, `clearMyUsername`, `checkUsername` in `lib/api/me.ts`,
  schema `supabase/migrations/20261201000100_member_usernames.sql`; tests
  `tests/server/usernames.test.ts`, `tests/username.test.ts`.
- Account summary (`GET /api/me`): `lib/server/handlers/me.ts` (`getMe`),
  route `app/api/me/route.ts`, client `lib/api/me.ts`, type `AccountSummary`
  in `lib/api/types.ts`, index in
  `supabase/migrations/20261201000000_member_upcoming_index.sql`; tests
  `tests/server/me.test.ts`.
- Account deletion (`GET /api/me/account-deletion`, `DELETE /api/me`, and
  a host's request: `POST /api/me/account-deletion`, `POST
  /api/me/account-deletion/cancel`):
  `lib/server/handlers/account-deletion.ts` (`getAccountDeletion`,
  `deleteMe`, `requestAccountDeletion`, `cancelAccountDeletion`), routes
  `app/api/me/account-deletion/route.ts`,
  `app/api/me/account-deletion/cancel/route.ts` and `app/api/me/route.ts`,
  the admins' email `buildAccountDeletionRequestEmail` in
  `lib/server/admin-review-email.ts` (sent by `lib/server/email-outbox.ts`), the session's sign-in time
  `lib/server/token-claims.ts` (read in `lib/server/deps.ts` after
  `getUser`), client `getAccountDeletion`, `deleteAccount` in
  `lib/api/me.ts` (and `requestAccountDeletion`, `cancelAccountDeletion`),
  types `AccountDeletionState`, `DeleteAccountInput`,
  `DeleteAccountErrorCode`, `AccountDeletionRequestState`,
  `AccountDeletionRequestErrorCode` in `lib/api/types.ts`, shared with the app
  (`mobile/shared-modules.json`): `lib/account-deletion.ts` (the window,
  the confirm word, what's deleted and kept) and `lib/retention.ts`; the
  switch `lib/server/account-deletion-flag.ts`; page
  `app/(account)/account/delete/page.tsx` (`components/account/AccountDeletion.tsx`,
  `components/account/deletion/`); the note that confirms a deletion
  `lib/server/account-deleted-email.ts`; schema
  `supabase/migrations/20270101000000_account_deletion.sql`,
  `20270101000100_account_deletion_email.sql` and
  `20270101000300_account_deletion_requests.sql`; Sign in with
  Apple revocation `lib/server/apple-sign-in.ts` (`createAppleSignIn`,
  wired as `Deps.appleSignIn`; the id_token's payload through
  `unverifiedJwsPayload` in `lib/server/token-claims.ts`); tests
  `tests/server/account-deletion.test.ts` and
  `tests/server/account-deletion-requests.test.ts` (races on real Postgres
  only),
  `tests/server/apple-sign-in.test.ts` (stubbed Apple; helpers
  `tests/server/helpers/apple.ts`), `tests/server/token-claims.test.ts`,
  `tests/server/verify-access-token.test.ts`, `tests/AccountDeletion.test.tsx`,
  `tests/account-deletion-copy.test.ts`, `tests/api-me.test.ts`,
  `e2e/account-delete.spec.ts`.
- My tickets (`GET /api/me/tickets`): `lib/server/handlers/my-tickets.ts`
  (`listMyTickets`; its own file so the `issued_code` source scan covers it),
  route `app/api/me/tickets/route.ts`, client `listMyTickets` in
  `lib/api/me.ts`, types `MyTicketsPage` / `MyTicketItem` in
  `lib/api/types.ts`, index in
  `supabase/migrations/20261205000000_member_refunded_orders_index.sql`;
  tests `tests/server/my-tickets.test.ts`, `tests/api-me.test.ts`. The page:
  `app/(account)/tickets/(list)/page.tsx` over `components/tickets/MyTicketsList.tsx`
  (cards' words in `lib/my-tickets.ts`, demo `sampleMyTickets` in
  `lib/sample-order.ts`); tests `tests/my-tickets.test.ts`,
  `tests/MyTicketsList.test.tsx`, `e2e/my-tickets.spec.ts`.
- Organiser dashboard summaries (`GET /api/organisers/me/overview`,
  `GET /api/organisers/me/events/summary`):
  `lib/server/handlers/organiser-summary.ts` (`getMyOverview`,
  `getMyEventsSummary`; reuses `organiserPeriod` and `viewsTrackedSince` from
  `handlers/analytics.ts`), routes `app/api/organisers/me/overview/route.ts`
  and `app/api/organisers/me/events/summary/route.ts`, client
  `lib/api/organiser-summary.ts`, types `OrganiserOverview`,
  `OrganiserEventSummaryPage`, `OrganiserEventSummary`,
  `OrganiserEventPerformance`, `OrganiserEventStage` in `lib/api/types.ts`;
  tests `tests/server/organiser-summary.test.ts`.
- Delayed payouts: `supabase/migrations/20261119000000_delayed_payouts.sql`;
  `lib/server/order-transfers.ts` (the job), `lib/server/handlers/payouts.ts`
  (cron, organiser and admin routes), the session shape in
  `lib/server/checkout-attempts.ts`, the refund handling in
  `lib/server/handlers/orders.ts`; `getMyPayouts` in `lib/api/organisers.ts`,
  `adminListTransfers` and `adminTransferAction` in `lib/api/admin.ts`; tests
  `tests/server/order-transfers.test.ts`.
- Promo codes: `lib/promo-codes.ts` (the code's form and the price maths,
  client-safe), `lib/server/promo-codes.ts` (the read, the lines' prices, the
  try limit, the one refusal), `lib/server/handlers/promo-codes.ts` (the lookup
  and the host's routes), `createCheckout` in `lib/server/handlers/orders.ts`,
  schema `supabase/migrations/20261228000000_promo_codes.sql`; tests
  `tests/promo-codes.test.ts`, `tests/server/promo-codes.test.ts`.
- Before you go: `lib/before-you-go.ts` (limits and checks, client-safe),
  `parseBeforeYouGo` in `lib/server/event-input.ts`, `beforeYouGoOf` in
  `lib/server/records.ts`, schema
  `supabase/migrations/20261204000000_event_before_you_go.sql`; tests
  `tests/server/before-you-go.test.ts`.
- Text direction in event text: `lib/text-direction.ts` (the bidi controls,
  pure), `parseEventInput` in `lib/server/event-input.ts`,
  `requireTicketTypes` in `lib/server/validation.ts`, `shownText` in
  `lib/server/records.ts`; tests `tests/text-direction.test.ts`,
  `tests/server/event-text-direction.test.ts`.
- Support Sheltüh: `lib/support.ts` (amounts, label and copy, client-safe),
  `parseSupportCents` in `lib/server/order-input.ts`, the session line in
  `lib/server/checkout-attempts.ts`; tests
  `tests/server/support-sheltuh.test.ts`.
- Embedded checkout: `lib/server/handlers/orders.ts` (`createCheckout` and
  its seated branch create the embedded sessions; `getOrderPayment` serves
  `GET /api/orders/by-session/{orderId}/payment`, route
  `app/api/orders/by-session/[sessionId]/payment/route.ts`);
  `lib/server/stripe-keys.ts` (the publishable key must match the secret
  key's mode), wired as `Deps.stripePublishableKey` in `lib/server/deps.ts`;
  `lib/api/orders.ts` `getOrderPayment`; the payment page
  `app/checkout/pay/page.tsx` with its client components and the Stripe.js
  loader (`components/checkout/*`, `lib/stripe/*`); tests
  `tests/server/order-payment.test.ts` and `tests/server/stripe-keys.test.ts`.
- Checkout pay deadline: `CHECKOUT_PAY_MINUTES` in `lib/checkout-window.ts`
  (re-exported, with `SEAT_HOLD`, by `lib/api/types.ts`); `getOrderPayment`,
  `closePendingCheckout` and `closeStripeSession` in
  `lib/server/handlers/orders.ts`; the sweeper
  `lib/server/handlers/checkout-expiry.ts`, route
  `app/api/cron/checkout-expiry/route.ts`, scheduled in `vercel.json`;
  `supabase/migrations/20261123000000_checkout_pay_deadline.sql`; tests
  `tests/server/checkout-expiry.test.ts`.
- Buyer email checks: `lib/email-typos.ts` (typo list, known providers, the
  one-edit hint; client-safe); `lib/server/email-domain.ts` (the checks) over
  `lib/server/mail-domain.ts` (`Deps.mailDomain`, `Deps.emailDomainChecks`);
  `lib/server/order-access.ts` (the token); `lib/server/order-email-view.ts`
  (what the confirmation page sees); `lib/server/handlers/order-email.ts`
  (`changeOrderEmail`, `adminChangeOrderEmail`; routes
  `app/api/orders/by-session/[sessionId]/email/route.ts` and
  `app/api/admin/emails/[jobId]/change-email/route.ts`);
  `supabase/migrations/20261130000000_order_email_changes.sql`;
  `changeOrderEmail` and `getOrderBySession(id, orderAccess)` in
  `lib/api/orders.ts`, `adminChangeOrderEmail` and
  `adminListEmailJobs(…, reference)` in `lib/api/admin.ts`; tests
  `tests/email-typos.test.ts`, `tests/server/email-domain.test.ts`,
  `tests/server/order-access.test.ts`, `tests/server/buyer-email-checks.test.ts`
  and `tests/server/order-email-change.test.ts`.
- Account invites: `lib/server/handlers/invites.ts`; `lib/server/auth-admin.ts`
  (the only reader of `SUPABASE_ADMIN_INVITE_KEY`), wired as `Deps.authAdmin`;
  `lib/server/invite-email.ts`; `lib/api/invites.ts` and the invite functions
  in `lib/api/admin.ts`; the pages `app/admin/invites/page.tsx` →
  `components/admin/InvitesAdmin.tsx` (`InviteForm.tsx`, `InviteQueue.tsx`)
  and `app/invite/page.tsx` → `components/invites/*` (`InviteFlow.tsx`,
  `InviteCreateAccount.tsx`, `InviteJoin.tsx`, `invite-problems.ts`); tests
  `tests/server/invites.test.ts`, `tests/server/auth-admin.test.ts`,
  `tests/server/invite-email.test.ts`, `tests/InviteFlow.test.tsx`,
  `tests/InvitesAdmin.test.tsx`, `e2e/invite.spec.ts`.
- Organiser links: `supabase/migrations/20261111000500_organiser_invite_links.sql`;
  `lib/server/handlers/organiser-links.ts`; `lib/api/organiser-links.ts` and
  the link functions in `lib/api/admin.ts`; `lib/invites.ts` (the 7 days,
  the join path, the unavailable copy); `components/admin/OrganiserLinksAdmin.tsx`
  (on `/admin/invites`); `app/organisers/join/page.tsx` with
  `components/organisers/OrganiserJoinFlow.tsx`; the welcome in
  `components/dashboard/JoinedWelcome.tsx` (on the Overview); tests
  `tests/server/organiser-links.test.ts`, `tests/OrganiserLinksAdmin.test.tsx`,
  `tests/OrganiserJoinFlow.test.tsx`, `e2e/organiser-links.spec.ts`.
- `lib/auth/AuthContext.tsx`: Supabase Auth in the browser. Supabase's SDK
  isn't in every page's JavaScript (only `lib/supabase/browser.ts`,
  `lib/auth/end-every-session.ts` and `lib/auth/oauth-exchange-error.ts`
  import it in the browser, and nothing every page loads imports them):
  `lib/supabase/lazy-browser.ts` loads the client at once when this
  browser's session key is in localStorage, and otherwise on the first
  account action, on the sign-in forms (`usePreloadAuth`), or when another
  tab stores a session (the `storage` event; also checked on `pageshow` and
  when the tab is shown again). `lib/auth/end-every-session.ts` downloads
  with it, and Sign out's 15-second limit starts before either. A failed
  download is `AuthConnectionError` (`lib/auth/connection-error.ts`, "Couldn’t
  connect…"); for a stored session the person isn't shown signed out but
  `accountLoadFailed` (`components/auth/AccountLoadFailed.tsx`, Try again;
  retried when back online). ESLint keeps `getSupabaseBrowserClient` to
  `lazy-browser.ts`. A signed-out visitor browsing never downloads the SDK.
  Tests `tests/AuthLazyClient.test.tsx`, `tests/AccountLoadFailed.test.tsx`.
- Human check (see that section): `lib/auth/turnstile.ts` (the site key,
  the script loader, the captcha-failure copy), `lib/auth/useHumanCheck.ts`,
  `components/auth/HumanCheckField.tsx`; tests `tests/HumanCheck.test.tsx`,
  `tests/AuthContextCaptcha.test.tsx`, `tests/turnstile.test.ts`,
  `e2e/turnstile.spec.ts`.
- Sign in with Google and Apple (see that section): `lib/supabase/browser.ts`
  (`flowType: "pkce"`, `detectSessionInUrl: false`); `lib/auth/oauth.ts`
  (the provider flag, the callback URL and safe `next`, callback parsing,
  the error copy); `lib/auth/AuthContext.tsx` `signInWithProvider` and
  `completeOAuthSignIn`; `components/auth/OAuthButtons.tsx` on `/login` and
  `/signup`, with `lib/auth/in-app-browser.ts`; `app/auth/callback/page.tsx`
  → `components/auth/OAuthCallback.tsx`; the `/auth/:path*` headers in
  `next.config.ts`; `scripts/apple-client-secret.ts` (run as
  `npm run apple-client-secret`); design `docs/design/social-sign-in.md`;
  tests `tests/oauth.test.ts`, `tests/AuthContextOAuth.test.tsx`,
  `tests/OAuthCallback.test.tsx`, `tests/supabase-pkce.test.ts`,
  `tests/apple-client-secret.test.ts`. In the app: `mobile/src/auth/`
  `social-sign-in.ts` (the SDKs), `google-sign-in-module.ts` (the dynamic
  import), `AuthProvider.tsx` `signInWithProvider`, `useOfferedProviders.ts`,
  `ProviderButtons.tsx`, `GoogleButton.tsx`, `provider-copy.ts`,
  `auth-errors.ts` `socialSignInErrorCopy`; `mobile/src/config/env.ts` (the
  flag and client IDs, and the build's checks on them);
  `mobile/app.config.ts` (`signInPlugins`, `assertReleaseEnv`,
  `privacyManifest`); tests `mobile/__tests__/social-sign-in.test.ts`,
  `provider-buttons.test.tsx`, `provider-sign-in-routes.test.tsx`,
  `auth-provider.test.tsx`, `app-config.test.ts`, `env.test.ts`.
- Publishing events (see that section): `lib/server/handlers/event-publish.ts`
  (route `app/api/events/[eventId]/publish/route.ts`; kept free of the suburb
  table), `lib/server/payouts-refusal.ts` and `lib/server/location-refusal.ts`
  (the 409s), the review switch, unpublish reason, `recent` list and summary
  count in `lib/server/handlers/admin.ts`, `buildEventPublishedEmail` in
  `lib/server/admin-review-email.ts`, `sendSelfPublishEmailsSoon` in
  `lib/server/email-outbox.ts`; clients `publishEvent` / `publishConflictCode`
  in `lib/api/events.ts` and `adminSetEventReviewRequired` /
  `adminUnpublishEvent` in `lib/api/admin.ts`; tests
  `tests/server/event-publish.test.ts` (fixture `selfPublishedEvent`).
- Venue location (see that section): `lib/server/places.ts` (the Google
  Places client, wired as `Deps.places`), `lib/server/handlers/places.ts`
  (routes `app/api/places/{autocomplete,details}/route.ts`, and
  `verifyVenuePlace` for event saves), `parseLocation` in
  `lib/server/event-input.ts`, `isPinNearLocality` in `lib/location.ts`,
  `lib/maps.ts` (the Google and Apple links), `lib/api/places.ts`,
  `components/dashboard/VenuePinMap.tsx`, `components/events/EventLocation.tsx`;
  tests `tests/server/places.test.ts`, `tests/server/event-location.test.ts`
  (`FakePlaces` in `tests/server/helpers/api.ts`), `tests/maps.test.ts`,
  `tests/VenuePinMap.test.tsx`, `tests/EventLocation.test.tsx`.
- `tests/server/*`: API tests against a real Postgres. By default that's
  PGlite in-process. With `TEST_DATABASE_URL=postgres://…` set, they run
  against a real server through the production driver.
- `journey/`: the opt-in journey harness (`npm run test:journey`): the real
  route modules over HTTP with local stand-ins for Supabase Auth, SMTP and
  Stripe. What each test layer covers: `docs/testing.md`.
- `app/dashboard/[eventId]/check-in/page.tsx` → `components/check-in/*`: the
  door scanner (`DoorConsole` wires the summary, `useDoorScan`'s scan rules,
  the camera, `ResultPanel`, `RecentScans` and `UndoCheckInDialog`).
  `lib/check-in/*`: its framework-free parts (QR detection, decode
  de-duplication, typed-code parsing, words, timings, sound and vibration,
  wake lock). `public/vendor/zxing-wasm/<version>/`: the vendored ZXing
  WebAssembly decoder and its licences.
- `lib/seating/*`: reserved seating's pure modules, shared by the browser
  and the API: `template.ts` (the map's shape and validator), `availability.ts`
  (the bitmap), `format.ts` (how a seat is said). `lib/sample-seat-maps.ts`:
  the demo's seated sample.
- Wallet passes (see that section): `lib/server/handlers/wallet.ts` (routes
  `app/api/orders/by-session/[sessionId]/wallet/{google,apple}/route.ts`);
  `lib/server/wallet/` (`config.ts`, the only reader of the wallet variables,
  wired as `Deps.googleWallet` / `Deps.appleWallet`; `pass-content.ts`;
  `google.ts`; `apple.ts`; `brand.ts`; `images.ts`, generated);
  `lookupCustomerOrder` and `walletEligible` in `lib/server/handlers/orders.ts`;
  `lib/api/orders.ts` `walletPassUrl`; `components/tickets/WalletButtons.tsx`;
  `scripts/render-wallet-images.ts` → `public/wallet/`; tests
  `tests/server/wallet-passes.test.ts`, `wallet-google.test.ts`,
  `wallet-apple.test.ts` (helpers `tests/server/helpers/wallet.ts`) and
  `tests/WalletButtons.test.tsx`.
- Member photos (see that section): `lib/server/handlers/profile-photos.ts`
  (routes `app/api/profiles/me/photos/route.ts`,
  `app/api/profiles/me/photos/[photoId]/route.ts`,
  `app/api/profiles/[profileId]/photos/[photoId]/route.ts`);
  `encodeMemberPhoto` in `lib/server/avatar.ts`; `photosOf`, `photoUrls` and
  `toMemberPhotos` in `lib/server/records.ts`; `parsePhotoDescription` in
  `lib/server/member-profile-input.ts`; `lib/member-photo-rules.ts` (limits);
  `lib/member-photos-flag.ts` (`NEXT_PUBLIC_MEMBER_PHOTOS`);
  `uploadMyPhoto`, `describeMyPhoto` and `deleteMyPhoto` in
  `lib/api/profiles.ts`; tests `tests/server/profile-photos.test.ts`.
- `components/tickets/TicketQr.tsx` / `lib/ticket-qr.ts`: the ticket QR,
  as inline SVG on `/checkout/success` and as a PNG in the ticket email.
- Event QR codes (see "Event QR codes"): pages
  `app/dashboard/events/[id]/qr/page.tsx` and `…/qr/sign/page.tsx` over
  `components/dashboard/EventQrCode.tsx` and `EventQrSignPage.tsx` (shared
  `EventQrFrame.tsx`, `useEventQr.ts`, `LinkQrImage.tsx`, the sheet
  `EventQrSign.tsx`); `lib/link-qr.ts` (symbol, SVG, PNG layout, file name,
  short address), `lib/link-qr-png.ts` (browser PNG), `lib/qr-sign.ts` (the
  sign's words), `ensureQrTrackingLink` in `lib/api/analytics.ts`, `.qr-sign`
  and the print rules in `app/globals.css`; tests `tests/link-qr.test.ts`,
  `tests/link-qr-decode.test.tsx`, `tests/qr-sign.test.ts`,
  `tests/api-qr-tracking-link.test.ts`, `tests/EventQrCode.test.tsx`,
  `e2e/organiser-qr.spec.ts`.
- Organiser profile cover and categories: covers in
  `supabase/migrations/20261128000000_organiser_covers.sql`,
  `lib/server/organiser-cover.ts` (re-encoding, sharing `decoder` and
  `inEncodeSlot` from `lib/server/avatar.ts`),
  `lib/server/handlers/organiser-covers.ts` and `adminRemoveOrganiserCover`
  in `lib/server/handlers/admin.ts`; categories in
  `supabase/migrations/20261128000100_organiser_tags.sql`,
  `lib/api/organiser-tags.ts` (the list and rules, shared with the
  dashboard), `lib/server/handlers/organiser-tags.ts` and
  `adminRemoveOrganiserTags`; client wrappers in `lib/api/organisers.ts`
  and `lib/api/admin.ts`. Tests: `tests/server/organiser-covers.test.ts`,
  `tests/server/organiser-tags.test.ts`, `tests/organiser-tags.test.ts`,
  `tests/organiser-cover-url.test.ts`.
- Formatted text (see that section): `lib/formatted-text.ts` (syntax,
  `formatRuns`, `plainText`, `hasFormatting`, `visibleChars`, `toggleFormat`),
  `components/ui/FormattedText.tsx` (rendering),
  `components/dashboard/FormattingToolbar.tsx` (`useTextFormatting` and the
  toolbar); tests `tests/formatted-text.test.ts`,
  `tests/FormattedText.test.tsx`, `tests/FormattingToolbar.test.tsx`,
  `tests/server/formatted-text.test.ts`, `e2e/dashboard-editor.spec.ts`.
- Link previews: `lib/share-metadata.ts` builds title, description,
  canonical, Open Graph and Twitter/X metadata from public fields only;
  `lib/server/share-metadata.ts` is live mode's server-side read for
  `generateMetadata` on `/events/[slug]` (`status = 'published'`, as
  `GET /api/events/slug/{slug}`) and `/organisers/[organiserId]`
  (`status = 'approved'`). Anything
  not public gets one noindex "not found"; a database error gets a generic
  title, never a 500. Absolute URLs come from `NEXT_PUBLIC_SITE_URL`, never
  the Host header. `next.config.ts` sets `htmlLimitedBots: /.*/`, so every
  user agent gets the metadata in `<head>` (Next otherwise streams it into
  the body for agents outside its bot list, which most messaging apps are).
  Event and organiser pages set no `images` in their metadata: Next uses a
  segment's own `opengraph-image` / `twitter-image` file only when the page
  has no `images` property at all. Those files draw a 1200 x 630 card
  (`lib/server/share-card-render.tsx`): an event's cover photo under an ink
  scrim with its title, date and place and the wordmark, or Signal Orange
  without a photo; an organiser's name and logo on Signal Orange. The photo
  or logo is read from the database (`lib/server/share-card-data.ts`; sharp
  re-encodes it, since Satori can't draw WebP), under the same visibility
  rule as the metadata; anything else gets the plain brand card. The
  image's `id` (`generateImageMetadata`) is a hash of what the card shows,
  so its URL changes when the card does. Pages with nothing of their own
  inherit the site's `app/opengraph-image.tsx`.
- Story card ("Story card"): rules `lib/story-card.ts` (browser-safe), photo
  work `lib/server/story-card-photo.ts`, drawing
  `lib/server/story-card-render.tsx`, live read
  `lib/server/story-card-data.ts`, handlers
  `lib/server/handlers/story-card.ts` (`getStoryCard`, `getDemoStoryCard`,
  `storyCardRoute`), route `app/events/[slug]/story-card/route.ts`, fonts
  `app/fonts/og/InstrumentSans-*.ttf`, tracing `next.config.ts`
  `outputFileTracingIncludes`, previews `scripts/preview-story-cards.ts`;
  tests `tests/story-card.test.ts`, `tests/server/story-card-render.test.ts`,
  `tests/server/story-card.test.ts`.
- App links ("App links"): handlers `lib/server/handlers/app-links.ts`
  (`appleAppSiteAssociationRoute`, `assetLinksRoute`), routes
  `app/.well-known/apple-app-site-association/route.ts` and
  `app/.well-known/assetlinks.json/route.ts`; tests `tests/app-links.test.ts`.

## Event clips

One optional silent H.264 MP4 per event (at most 15 s, 10 MB and 1080p, no
audio track), in the private Supabase Storage bucket `event-clips`. The
bucket has no `storage.objects` policies, so only the API reaches it, using
`SUPABASE_CLIP_STORAGE_KEY`, read only by `lib/server/clip-storage.ts`.
That key is a **full Supabase secret key** (Supabase can't scope them):
service-role powers over the whole project (the Data API without RLS,
Supabase Auth admin including setting the admin role, every bucket). It's
separate only so it can be revoked alone; set it in Vercel's Production
environment only, unless Preview uses a separate Supabase project. Check
`select policyname from pg_policies where schemaname = 'storage'` returns
0 rows and the bucket is private (`docs/supabase-setup.md`).
Design: `docs/design/event-clips.md`.

- Upload: `POST /events/{id}/clip/uploads` returns a signed upload URL for
  `uploads/{event}/{account}/{upload}.mp4` (20 a day per account) and
  records the upload id with its event and account in
  `private.event_clip_uploads`. The browser PUTs the file there (the
  second exception in "Design principles"). `PUT /events/{id}/clip
  {uploadId, description, rightsConfirmed: true}` claims the upload id
  (one `update … where consumed_at is null … returning`: an upload is
  attached at most once, a second claim is a 410; ids over a day old are
  410 too; 20 claims a day per account, `take_rate_limit`
  `event_clip_attaches`), checks the size, downloads with a cap, checks
  and neutralises metadata with `lib/server/mp4.ts` (location, device and
  XMP boxes, capture times, handler names), writes
  `clips/{event}/{upload}.mp4` itself, and records it with
  `private.put_event_clip` under the event row lock. A Storage failure
  (503) gives the claim back so the same upload can be retried. A replay
  of the attached clip's upload id is a description-only change.
  `rightsConfirmed: true` is required only with an `uploadId`;
  `rights_confirmed_at` records the attach and isn't changed by
  description-only edits or replays (`PUT … {description}` without an
  `uploadId` ignores `rightsConfirmed`).
- Uploads are off unless `NEXT_PUBLIC_EVENT_CLIPS=1`, and the server
  enforces it (`clipUploadsEnabled`): upload URLs and attaching an upload
  are a 503 (`fieldErrors.clip`). Description changes, removal, preview and
  playback keep working.
- Organisers can do this on their own draft or rejected events; admins on
  any event (`/admin/events/{id}/clip…`), logged `edited` with `clip` /
  `clipDescription`. The staged object and any replaced clip are deleted
  after the response. A final object is never deleted on a refusal or an
  error (only the staged one is). The trending cron's after-response sweep
  deletes staged uploads, unreferenced final clips and issued upload ids
  older than a day.
- Playback: `GET /events/{id}/clip?v=` returns a 302 to a 1-hour signed URL,
  for published events only, cached 5 minutes, at the clip's current
  version only. Any other `v` (or none) is a 307 to `?v={current}`
  (`no-store`), as for seat maps, so made-up versions can't each mint a
  signed URL past the CDN. `GET …/clip/preview` gives the owner or an
  admin a 10-minute URL. Payloads carry
  `clip?: {url, durationMs, width, height, description}`, absent without a
  clip.
- Accepted limits: after a takedown, new plays stop within 5 minutes and
  URLs already handed out work for up to an hour; Storage isn't
  transactional with the database (deferred deletes and the sweep cover
  the gap); no `expectedUpdatedAt` on clip writes, as for photos.
- UI: a Play button on the image of any card or event page whose event has
  a clip (`components/events/ClipPlayButton.tsx`), opening the page's one
  viewer (`components/events/ClipViewer.tsx`, mounted in `app/layout.tsx`;
  SeatDialog with a muted inline `<video>` mounted only while open, no
  autoplay under reduced motion; the home's featured carousel holds still
  while it's open). Uploads are behind `NEXT_PUBLIC_EVENT_CLIPS=1`: the editor's
  `EventClipField` (browser pre-checks in `lib/clip-precheck.ts`, upload
  after the event save, `useEventClip`) and the admin queue's clip row.
  Playback needs no flag.
- Not built: captions/WebVTT, transcoding (HEVC is refused), faststart,
  WebM.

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

## Location (near you)

Search can order results by how close they are to a suburb (owner round,
24 Oct 2026). Phase 1 is **browser-only**: no table, route, handler,
`lib/api` or migration change, and the API never receives a location.

- `components/search/LocationPicker.tsx` (the search bar's Where
  segment and its location menu): "Use my location" calls `navigator.geolocation` only
  on that click, never on load (coarse, 10 s timeout, 10 min cache:
  `lib/geolocation.ts`, shared with `/map`, below). The
  position is matched to a suburb anywhere in Australia (`lib/location.ts`
  `nearestLocality`: of the localities whose boundary could reach it, the
  one with the nearest centre; "outside" overseas or out at sea) and
  dropped. Or the visitor picks a Recent or Suggested place in the menu
  (the saved suburb; Melbourne, Sydney, Brisbane, Perth), which is
  remembered straight away, or types a suburb (suggestions start at two
  letters), which is remembered when they search.
  The table has one centre per locality, not boundaries, so near a border
  the position can be named for the neighbouring suburb (about 1 in 5
  random points inside localities, checked against the ABS polygons).
- In-app browsers (Instagram, Facebook, TikTok… opening a link in their own
  WebView) often can't share a location, especially on iOS. "Use my
  location" and the map's "Near me" stay as they are; when one fails (denied,
  unavailable, timed out, or the suburb table won't load) and the user agent
  is one of those apps (`lib/in-app-browser.ts` `inAppBrowserName`; the
  sign-in notice's `lib/auth/in-app-browser.ts` answers a different question),
  the search bar's message becomes "{App}’s browser can’t share your
  location. Type your suburb, or open Sheltüh in Chrome." with an "Open in
  Chrome" link (an `intent:` URL) on Android. On iOS, http or an unknown
  platform there's no link and it ends "…Type your suburb, or open Sheltüh in
  your browser from the ••• menu.": Instagram's iOS browser ignores
  `x-safari-https://` (tested by the owner), so nothing uses it. The link is
  built from the https address without its fragment.
  The map's "Near me" shows the location card instead (below).
  A position that read fine but is outside Australia keeps its own message.
- Only the suburb's name (and its state) leaves that function: localStorage
  `sheltuh:near:v1` = `{"suburb": …, "state": …}` (`lib/near-storage.ts`;
  the state is for the home's order, above), and the
  `/search?near=` parameter (≤ 60 characters). Coordinates never reach
  storage, the URL, the API or logs. An empty `near` is dropped on submit
  and forgets the stored suburb (and `/search` redirects `near=` away for a
  search sent before hydration or without JS). `/search` with no `near` at
  all prefills the bar's location from storage without changing the results,
  and shows "Press Search to update results." until the visitor searches.
- `/search` sends `Referrer-Policy: strict-origin` (`next.config.ts`) and
  `apiFetch` sets `referrerPolicy: "strict-origin"`, so the suburb in the
  page address doesn't reach the API in the Referer header.
- `/search` resolves `near` against the suburb table (`lib/localities.ts`)
  on the server and passes the `Locality` down; `EventFeed` →
  `EventBrowser` (demo) / `LiveEventFeed` (live) → `NearbyResults` order the
  results with `orderByNearness`: bands (In {Suburb, STATE}, Within 5 km,
  5–15 km, 15–100 km, Over 100 km (owner decision D8),
  Location not on file), soonest first within each. Each event's suburb is
  looked up with its state (`lib/place.ts` `placeQuery`: "Perth WA",
  "Richmond NSW", never doubled; the suburb alone for an event without one).
  Live near mode reads at most 4 pages of 50 (the 200 soonest matches) and
  says so when more matched. Distances are suburb centre to suburb centre,
  labelled approximate.
- The suburb table: every ABS Suburb and Locality (ASGS Edition 4 (2026),
  CC BY 4.0, credited on `/about` as modified), 15,351 rows, without the
  ABS's water localities (Coral Sea and other seas and gulfs, which reach
  hundreds of km offshore) and with Melbourne's centre moved from Kings
  Domain to the Hoddle grid (`CENTRE_OVERRIDES` in the script), generated by
  `scripts/generate-localities.py` into `lib/localities.ts` (centre, state,
  and how far the boundary reaches). It's about 290 kB (155 kB gzipped), so
  client components only import `lib/location.ts` types and load the module
  with `lib/location-loader.ts` (the picker when it opens, `NearbyResults`
  when it shows, `/map`); `app/search/page.tsx` imports it on the server.
- Names shared across states ("Richmond"): the typed name alone is the
  Victorian one (Melbourne-first; with none in Victoria, the more compact,
  then the one nearest Melbourne), "Richmond NSW" / "Richmond, NSW" /
  "Richmond (NSW)" pick a state, and a suburb's `name` carries the state
  whenever the name alone would find another ("Richmond NSW"), so the stored
  and submitted `near` finds it again.
- City names the ABS doesn't use for one locality are mapped
  (`CITY_NAMES`): Brisbane → Brisbane City, Darwin → Darwin City,
  Canberra → City ACT, Gold Coast → Surfers Paradise, Ballarat → Ballarat
  Central, and a few more.
- `/map` (owner plan S9) is Australia-wide: it places an event without
  venue coordinates at its suburb's centre from the same table
  (`resolveMapCoordinates(event, findLocality)`, looking up `placeQuery`'s
  "{suburb} {state}", through `components/search/useLocationModule.ts`);
  the map waits for the table when some event has no coordinates (or a
  suburb is saved), and if it can't load says so, offers Try again, and
  falls back to the 20 hand-entered inner-Melbourne centres in `lib/geo.ts`
  (Victorian events only). Anything inside `AUSTRALIA_BOUNDS` (-45..-8,
  95..170: Norfolk, Christmas and the Cocos Islands included) is pinned,
  and the map can't be panned past it; an unknown suburb (a typo) or a
  position overseas is listed and counted as unplaced. It opens on every
  marker; with a saved "near" suburb, centred on it (below), and with
  none, on the mainland and Tasmania (`AUSTRALIA_VIEW`, minimum zoom 3, so
  it fits a 375px phone). Live, it reads up to 4 pages of 50 at a time (and
  Load more the next 4). Markers cluster by pixel distance at any zoom.
- **Nearby (`/map`, redesign PR 5) has one location and a radius** (the
  audit's P1: "near you" listed events 1,376 km away, and the page's own
  "All of Australia" suburb filter disagreed with the remembered suburb).
  - One location control: Where (`components/search/LocationPicker.tsx`,
    `standalone`), the site's remembered suburb. Choosing a place (or Use my
    location, or Enter on a typed suburb the table knows) remembers it;
    All of Australia forgets it. The old suburb filter (`suburbsByState`) is
    gone.
  - `?near=<place>` (Community's Scenes by city link to `/map?near=Sydney`;
    an older `?suburb=` is read the same way) is a place for this visit:
    Nearby measures from it and Where shows it, but it never overwrites the
    remembered suburb, and any change to that (Where, Near me, another tab)
    replaces it. A place the table doesn't know is ignored.
  - With a place, the list, the markers and the count keep only the events
    within the radius (`lib/map-near.ts` `NEARBY_RADII_KM` 5 / 10 / 25 / 50,
    default 25, `splitByRadius`, the edge included; the Distance filter;
    `?within=` unless 25): "8 upcoming events within 25 km of Caulfield
    East". The rest are summarised under Further away ("N more events
    outside 25 km — the three nearest suburbs."), with "Show all of
    Australia" (`within=all`: every event, still nearest first). Events with
    no position can't be near: within a radius they're left out and counted
    as not on the map. With nothing within the radius, the audit's empty
    state ("No events found near {place}." / "Try expanding your search
    area.", with the wider radii) replaces the list; the map stays. "Search
    this area" lifts the radius while it applies (Distance shows disabled).
    Without a place, the list is every event soonest first, as before, with
    "Set Where to see what's near you." Live, while more pages remain and the
    radius holds fewer than 12 events, Nearby reads one more Load more's worth
    (4 pages) by itself; after that its counts and empty state say "so far"
    beside Load more.
  - Below lg the search is the site's search bar (as on the home, with Where
    inside its sheet), floated over the map in the Map view; from lg, the
    page's own search field and a standalone Where.
- **`/map` follows the visitor's location** (owner request, creator call,
  Nov 2026). The map's position is data attributes on its container
  (`data-center-lat`, `data-center-lng`, rounded to about 100 m, and
  `data-zoom`) for the e2e specs. Everything below frames the visitor (or the
  saved suburb's centre) with the nearest events, zooming in no further than
  `MAP_NEAR_ZOOM` (13; the old "markers within 50 km" framing,
  `framingTargets`, is gone, since it opened too far out) and is the map's own
  move, so "Search this area" doesn't appear for it. Details under "Nearest
  first", below.
  - Opening with a saved suburb frames its table centre with the nearest
    events, with no ask and no animation. With none saved, no refusal this session and nothing in
    the address that should win, it calls `navigator.geolocation` **once, on
    open** (`useMapLocate`, `lib/locate-me.ts`; the same coarse, 10 s, 10 min
    options as the picker, `lib/geolocation.ts`): a position frames the map on it
    and the nearest events (it flies there, or jumps with `prefers-reduced-motion`) and its suburb
    is matched with `nearestLocality` and saved with `writeStoredNear`, so
    the home and search use it and the next visit doesn't ask. Denied,
    error, timeout, or a position outside Australia: the default view stays,
    silently, and `sessionStorage` `sheltuh:map-locate-refused:v1` stops it
    asking again that browser session.
  - An address with `q`, `cat`, `time`, `date`, `suburb`, `price` or `sel`
    (or a `near`) means no ask on open. It still measures from the saved
    suburb (one location for the site); a selected event in it that lies
    outside the radius opens with `within=all`, so the link's event shows.
  - "Near me" (44px; on phones in the map's lower-left corner, from 1024px
    under the zoom buttons; only where the browser has geolocation) runs the
    same flow on demand, ignoring the refusal. It's busy ("Locating…") while
    it looks, and a success is announced. A refusal or failure shows the
    **location card** above it (owner's mockup, 8 Nov 2026;
    `components/map/LocationCard.tsx`, `lib/in-app-browser.ts`
    `locationPrompt`): "Share your location?" and "To see events near you,
    allow location access in {Safari | Chrome | your browser settings}."
    In an Android in-app browser it has "Open in Chrome" (the `intent:` link).
    In an iOS in-app browser "Open in Safari" copies the page's https address
    (no fragment or user info; `shareablePageAddress`) and the sentence
    becomes "Link copied. Tap ••• at the top, then Open in external
    browser." (just the steps when there's no https address or the clipboard
    refuses). A position outside Australia keeps "Couldn’t find your
    location.", in the same card. The card's words are the always-mounted
    polite status; it never takes focus, stays 20 seconds (and while focus is
    in it, counted afresh after the steps appear), and its ✕ closes it and
    returns focus to Near me.
  - The saved suburb changing while on the page (Where, or another tab:
    `subscribeStoredNear` in `lib/near-storage.ts`) frames that suburb's
    table centre with the nearest events; forgetting it drops the origin.
  - **Nearest first** (owner report, Nov 2026: a Sydney event headed a
    Melbourne visitor's list, and zoom 13 could show no event at all). Once the
    visitor is located (Near me, or the ask on open), or from the start with a
    saved suburb (or `?near=`), the origin is the position (a dot on the map)
    or the place's centre (`useMapLocate`'s `origin`, `components/SceneMap.tsx`).
    - **The list** is the filtered events (date, category, price, search
      and "Search this area" all apply as before), within the radius, sorted by
      `lib/map-near.ts` `sortNearestFirst`: distance from the origin to the
      event's pin, or its suburb's centre (so approximate), then soonest;
      events with no position last. Each row says how far ("Live music · 2.3
      km", read "away"; "< 1 km", "14 km", "2,712 km"). Without an origin the
      list is soonest first, as before; the map's own order (which event leads
      a cluster) stays soonest first.
    - **The frame** (`nearestToFrame`, `SceneMapPanel` `frameAround`): the
      origin plus the nearest 4 events inside 25 km, fitted with 48px of
      padding and no closer than `MAP_NEAR_ZOOM` (so a few events next door
      still show the neighbourhood). With none inside 25 km, the single
      nearest within 100 km; with none within 100 km, just the origin at
      `MAP_NEAR_ZOOM`, as before. A re-fit after a filter changes the
      markers does the same while something is near the origin, else fits
      them all.
    - **Near me opens the nearest event** (`nearestWithin`, owner request): a
      successful press of Near me (not the silent ask on open, which would put
      a card or a phone's sheet over the map and take focus before the visitor
      asked for anything) selects the nearest of the events the filters leave,
      within 100 km (the framing's reach; none within it: nothing opens, as
      before), as a pin tap does: the desktop card on the map, the phone's
      bottom sheet. It replaces any earlier selection and clears "Search this
      area". The map does *not* fly in on it (`recentreOnSelect` false for that
      one selection): it keeps the framing above, which contains that event.
      Announced in the Near me status ("Nearest: {title}, 2.1 km. Showing events
      nearest you."), with the usual "Selected …" line after it. Focus stays on
      Near me (the pin-tap rule: opening a card doesn't move focus), and Dismiss
      returns it there. `?sel=` carries the event's id as for any selection,
      never the position.
    - **Not fighting the visitor.** Nothing re-frames on its own: the map
      moves only on a new request (Near me, the saved suburb changing), on
      the first framing, or when the filters change the markers. The
      visitor's own pan or zoom stays, and "Search this area" then appears.
      While an area search applies, the map frames its results (not the
      origin), the list keeps its order; Near me clears the area search.
  - The position's coordinates live in `useMapLocate`'s state for as long as
    the page is open, to order the list and mark the dot (the request that
    moves the map drops them once it is applied, but the origin keeps them):
    never storage (only the suburb's name and state), a URL, the API or a
    log, and gone with the page. The map's centre is in the DOM as the
    attributes above.
- Disclosed at `/privacy#location` (draft) and in the popover.
- Venue pins now exist for events with a confirmed location (the
  organiser's own pin, never Google's coordinates; see "Venue location"):
  `/map` and the event page's map place those exactly. Nearness ordering
  here still goes suburb centre to suburb centre.
- Phase 2 (not built): a server-side `GET /api/events?near=<suburb>`
  checked against the same table (and, later, the venue pin where there is
  one).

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

## Sign in with Google and Apple

People can create an account or sign in with Google or Apple as well as
with an email and password. On the website it's Supabase Auth's own hosted
OAuth, and it's **browser-only**: no route, handler, `lib/server`, migration,
RLS or grant changed. The native app uses the providers' SDKs instead ("In
the app (native ID tokens)" below), with no server change either. The API
already accepts any Supabase access token (`lib/server/deps.ts`
`verifyAccessToken` → `getUser`). A Google or Apple user whose provider
email is verified (the normal case) arrives with `email_confirmed_at`
already set, so `requireVerifiedCaller`, Who's Going,
the waitlist and follows work for them at once. An unverified provider email
gets Supabase's confirmation email and the callback's "Verify your email
first" copy (`provider_email_needs_verification`) instead of a session.

**Off by default.** The buttons render only when Supabase is configured
**and** `NEXT_PUBLIC_AUTH_PROVIDERS` lists the provider (`google`,
`apple`, or `google,apple`; `lib/auth/oauth.ts` `enabledOAuthProviders`).
Demo mode, previews and providers not yet set up show none. The flag must
list only providers enabled in the Supabase project, or Supabase answers the
redirect with a raw JSON error page. It's baked in at build time: set it for
**Production only**, then redeploy.

### The flow (redirect + PKCE)

1. `/login` or `/signup` → "Continue with Google" / "Continue with Apple"
   (`components/auth/OAuthButtons.tsx`) → `AuthContext.signInWithProvider`
   → `supabase.auth.signInWithOAuth`. The browser client uses
   `flowType: "pkce"` (`lib/supabase/browser.ts`): auth-js keeps a code
   verifier in **this origin's** localStorage and sends only its S256
   challenge. `redirectTo` is `${window.location.origin}/auth/callback?next=…`
   (`oauthCallbackUrl`), from the tab's own origin, not
   `NEXT_PUBLIC_SITE_URL`, because that's where the verifier is. Google also
   gets `prompt=select_account`: signing out of Sheltüh doesn't sign anyone
   out of Google, so on a shared device the next person would otherwise get
   the last person's account without being asked.
2. Full-page redirects: Supabase's `/auth/v1/authorize` → Google or Apple →
   Supabase's `/auth/v1/callback` (the only return URL registered with
   Google and Apple) → our `redirectTo` with `?code=…`, or with an error in
   the query or the fragment.
3. `/auth/callback` (`app/auth/callback/page.tsx` →
   `components/auth/OAuthCallback.tsx`, a client page) reads the URL once
   (in an effect behind a ref, because React Strict Mode runs effects twice
   in development and a code works once), strips it from the address bar
   (`history.replaceState`), calls `exchangeCodeForSession` once, then
   `router.replace`s to `next`, or `/dashboard` (as LoginForm and
   VerifyForm). `detectSessionInUrl` stays off, so no other page ever
   exchanges a code.
4. A failure shows only our own copy (`OAUTH_ERROR_COPY`), per Supabase
   `error_code` (cancelled, banned, sign-ups disabled, unverified provider
   email, started in another browser, expired or used, network). The URL's
   `error_description` is never rendered: anyone can put any text in a link.
   There's no retry button (auth-js deletes the verifier after a failed
   exchange): "Back to sign in" (carrying `next`) and "Use email instead".

Why a client page and not a `route.ts`: the verifier and the session live
in localStorage, which a server route can't read or write without moving
sessions to cookies (`@supabase/ssr`), a rewrite of working auth the
bearer-token API doesn't need. Popups and the providers' own JavaScript
(Sign in with Apple JS, Google Identity Services with `signInWithIdToken`)
were rejected for v1: popups fail on phones and in the iOS home-screen app,
and the scripts would run third-party code on the auth pages. The ID-token
flow stays the fallback if the Apple secret's rotation becomes a burden.

**The email flows changed too.** With PKCE, `signUp`, `resend` and
`resetPasswordForEmail` also send a code challenge (leaving an unused
verifier). The typed codes are still checked with `verifyOtp`, which PKCE
doesn't affect (`tests/supabase-pkce.test.ts`), but smoke-test email
sign-up and password reset on the real project after deploying.

### `next`: no open redirect

- `next` is checked with `safeNextPath` (`lib/safe-next-path.ts`) both when
  the sign-in starts and again on the callback, because anyone can craft a
  callback URL. `/auth/*` is refused too (`oauthReturnPath`). Unsafe means
  dropped, so the person lands on `/events` (DEFAULT_AFTER_SIGN_IN).
- Supabase accepts a `redirect_to` on the **Site URL**'s host without a
  Redirect URLs entry (path and query aren't checked); anything else must
  match an entry, or Supabase **silently falls back to the Site URL**.
  **Exactly what it compares is unverified**: it may be the hostname only
  (not scheme or port), in which case `http://` or another port on our host
  would be accepted too. The guidance doesn't depend on it: production needs
  no Redirect URLs entries; add exact entries only for HTTPS hosts we own
  (e.g. `https://staging.sheltuh.com.au/auth/callback**`), and **never** a
  `*.vercel.app` wildcard (see "Accepted risks" below).
  **Owner check** on the test project (`DEPLOYMENT.md`, smoke tests): start
  a sign-in with `redirect_to` set to `http://<site host>/auth/callback` and
  to `https://<site host>:8443/auth/callback`, note whether Supabase sends
  the code there or falls back to the Site URL, and update this bullet. If
  they're accepted, the exposure is small: we control the host, nothing of
  ours listens on other ports, and the code is useless without the verifier
  in the starting tab's storage. HSTS covers the `http://` case for anyone
  who has visited before: the app sends
  `Strict-Transport-Security: max-age=63072000` (two years;
  `next.config.ts`). `includeSubDomains` and `preload` are a later option,
  once every `sheltuh.com.au` subdomain (the landing page included) is
  confirmed HTTPS-only; preload is slow to undo.
- PKCE also stops login CSRF and code injection: a code from a flow someone
  else started can't be exchanged in the victim's browser, which doesn't
  hold that flow's verifier.
- `/auth/:path*` sends `Referrer-Policy: no-referrer` and
  `X-Robots-Tag: noindex, nofollow` (`next.config.ts`), and the page sets
  the same in its metadata, so the code never leaves in a Referer header.

### Accounts and automatic linking (the trust model)

- **Linking is automatic, by verified email.** When a Google or Apple
  identity's verified email matches an existing account, Supabase adds the
  identity to that account: the password keeps working, nothing is emailed,
  and the provider's details are merged into `user_metadata`. If the
  existing account was never confirmed, Supabase links it but clears its
  password and removes its other identities, so someone who pre-registered
  a victim's address loses it. An unverified provider email is never linked,
  **as long as "Confirm email" stays on** (with auto-confirm on, Supabase
  treats every email as verified): another reason that setting is a
  security setting.
- **Manual linking stays off** (`linkIdentity` isn't used; it needs a
  security-sensitive Supabase setting). Someone who uses Apple's Hide My
  Email gets a separate account; there's no merge tool.
- **First sign-in creates no profile row.** Nothing triggers on
  `auth.users`; a Who's Going profile is still made only by
  `PUT /api/profiles/me` with the 18+ confirmation. The display name isn't
  prefilled from the provider: it's public on Who's Going.
- **`user_metadata` is never used for authorisation.** Google, Apple and the
  user themselves (`updateUser`) can all write it. Admin is
  `app_metadata.role` only (which survives linking), ownership comes from the
  user id, and `app_metadata.providers` is a display hint (the
  `providers` field in AuthContext). The app reads no `user_metadata` today;
  keep it that way.
- Organisers are unaffected: their contact email is typed into the
  application, and Stripe Connect uses `contact_email`. `promote-admin`
  matches the account email, which for an Apple user hiding their email is
  the relay address.

### In the app (native ID tokens)

The Expo app (`mobile/`) has "Continue with Apple" and "Continue with
Google" on the fan sign-in and create-account screens and on the sign-in
prompt sheet. The door's sign-in has none (a pointer line to "Forgot
password?" instead). Everything happens in the app: no `signInWithOAuth`,
no browser hand-off, no in-app browser.

1. **The provider's SDK signs the person in** (`mobile/src/auth/social-sign-in.ts`):
   - Apple: `expo-apple-authentication`, iPhones only (it has no Android
     side), the email scope only (no name). A random 32-byte nonce: Apple
     gets its SHA-256 (hex), Supabase the raw value, and Supabase checks
     one against the other.
   - Google: `@react-native-google-signin/google-signin` (free edition),
     loaded only by a dynamic `import()` because Expo Go doesn't have its
     native module. Android shows Google's own account picker. iOS shows
     Google's page in the system sign-in sheet: not Safari or an in-app
     browser, but a web page (Google's iOS SDK has no native picker). The
     app signs out of Google's SDK before the sheet (so the chooser always
     shows, like the web's `prompt=select_account`) and after it (the app
     keeps no Google session; it waits at most 3 seconds for that). No
     offline access is asked for.
2. **The ID token goes to Supabase**: `auth.signInWithIdToken({ provider,
   token, nonce })` in `AuthProvider.signInWithProvider`. The sheet runs
   outside the auth queue, so it never holds up a sign-out. The exchange
   runs in the queue, like a password sign-in. Supabase checks the token's
   signature and that its audience is one of the provider's Client IDs.
   It then signs in, creates the account, or links it by verified email,
   with the same rules as the website ("Accounts and automatic linking"
   above).
3. **Google needs "Skip nonce check" on in Supabase, Apple doesn't.** The
   free Google library can't send a nonce, and Google's iOS SDK puts its
   own nonce in the token, which Supabase would then refuse. The setting
   is read only by the ID-token sign-in, so the website's redirect flow
   is unchanged. Apple's stays off.
4. **An emailless session is never shown.** An Apple account can share no
   email, and Supabase's ID-token sign-in would still create a confirmed
   account with no email (read in GoTrue's source, 9 Dec 2026). That's a
   dead end: the API needs a confirmed email, and there's no code to send.
   So the app reads the token's `email` claim (not verified: Supabase does
   that) and, without one, never calls Supabase, so no account is made.
   A session that still lands without an email (an older emailless
   account, found by its Apple ID) is ended on the phone before it's
   shown. Any emailless session from a refresh or at launch shows as
   signed out too (`stateOf`). The person sees "Apple didn't share an
   email for this account. Use … instead."
5. **A recent sign-in for account deletion.** Supabase records an
   ID-token sign-in in the access token's `amr` as `oauth` (GoTrue's
   source), which account deletion's "signed in within 10 minutes" check
   counts as a sign-in (`SIGN_IN_AMR_METHODS`). The deletion's smoke test
   decodes each sign-in path's `amr` on the real project, the app's
   included.
6. **Off by default: `EXPO_PUBLIC_AUTH_PROVIDERS`** (an EAS environment
   variable), the app's copy of the web's `NEXT_PUBLIC_AUTH_PROVIDERS`,
   read with the same shared `parseAuthProviders`. A provider shows only
   when all of these hold: the flag lists it; its config is there (Google
   needs both client IDs, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` and
   `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`); the platform has it (Apple: iOS,
   and the device says yes); it isn't Expo Go; Supabase is configured; and
   the Supabase address is https (plain http only to a local address in a
   development build). `app.config.ts` refuses to build with an unknown
   name, Google without both client IDs, a malformed client ID, or a
   production build that offers Google without Apple (App Store
   guideline 4.8). Google's config plugin and its iOS URL scheme are added
   only when the iOS client ID is set. Apple's plugin (the Sign in with
   Apple entitlement) is always added.
7. **Development builds use a separate Google Cloud project.** A
   development build runs whatever project a link opens in it, so its
   Google tokens must be ones only the test Supabase project accepts. Its
   EAS environment has the test Google project's clients, and the
   production Google project never registers `au.com.sheltuh.app.dev`.
   With `GOOGLE_PRODUCTION_WEB_CLIENT_ID` set (production's web client ID,
   not `EXPO_PUBLIC_`), `app.config.ts` refuses a development build whose
   Google client IDs come from production's project (it compares the
   project numbers). Apple's audience is the bundle ID, and
   `au.com.sheltuh.app.dev` is only in the test Supabase project's Apple
   Client IDs.
8. **Public and secret.** Client IDs, bundle IDs and the Services ID are
   public. The Google web client's secret (`GOCSPX-…`), Apple's `.p8` key
   and any Apple client-secret JWT never go in the app:
   `mobile/scripts/secret-patterns.json` and `scan-bundle.mjs` (an Apple
   client-secret JWT by its `aud`) fail the build if one turns up. Nothing
   logs a token, nonce or email. Google's iOS return URL
   (`com.googleusercontent.apps.…`) never navigates while the app is
   running (`+native-intent.tsx`).

Account deletion with these accounts is a store blocker until two things
are live: Apple's token revocation on `DELETE /api/me` (Supabase doesn't
revoke; not part of the website's account deletion) and the app's delete screen with a
Google or Apple re-authentication (an account made with one has no
password; not built yet).

Setup: `supabase-setup.md`, "Sign in with Google and Apple in the app".
EAS values: `DEPLOYMENT.md`. Store answers: `app-store-setup.md`.

**Accepted risks in the app**

- **A Google ID token is a bearer credential for about an hour.** With
  "Skip nonce check" on, Supabase accepts a Google ID token for one of our
  client IDs without a nonce, so anyone who got hold of one could sign in
  as that person until it expires (about an hour). The audience is bound
  to our client IDs, the app never logs or stores the token, and the
  website's flow is unaffected. Accepted. The paid edition of the Google
  library can send a nonce, which would let the setting go back off.
- **Apple relay duplicates** (as on the website, above). In the app the
  second account has its own Saved and follows. On Android there's no
  Apple button: an Apple account sets a password with "Forgot password?"
  (the code reaches the relay address only if our senders are registered
  with Apple), or signs in on an iPhone or the website.
- **Shared door phones.** The door's sign-in is email and password only.
  An organiser who signs in with Google from Me on a shared phone may
  leave their Google account on it: Android can add it to the device, and
  the iOS sheet may keep Google's cookie in Safari (not checked). The session
  is shared, so that reaches the door too. `mobile/README.md` tells them
  to remove their Google account after the event.
- **Google on iOS is a web page** in the system sheet (above). Google's
  free Android library uses Google's legacy Sign-In API, which Google has
  deprecated; the migration is the paid edition or another Credential
  Manager wrapper.
- **The emailless refusal is the app's, not the server's.** Only a
  Supabase "before user created" hook would refuse an emailless account
  for every client (not built; optional).

### Accepted risks (Google and Apple sign-in)

- **Stale Google accounts on custom domains.** Whoever controls a Google
  account for an address gets into the Sheltüh account with that address.
  For Gmail and live Workspace addresses that's the owner. For a custom
  domain (an ex-employee's still-open Google account, a lapsed domain
  re-registered by someone else) it's a takeover path, and Supabase doesn't
  check Google's `hd` (hosted-domain) claim. Accepted. Admins use
  `@sheltuh.com.au` Workspace accounts with 2-Step Verification.
- **Apple relay duplicates.** With Hide My Email the account's email is
  `…@privaterelay.appleid.com`, which never matches an existing account, so
  the person gets a second account; Who's Going needs tickets booked with the
  relay address (the existing "booked with {email}" copy says so); our
  emails reach it only if our senders are registered as Apple email sources
  (`supabase-setup.md`); Stripe's own receipts probably won't (unverified).
  Apple's user IDs and relay addresses are **per developer team**: moving to
  a different Apple team later (e.g. the Pty Ltd's) breaks matching for
  hidden-email users (the owner's private notes).
- **Apple secret expiry.** Supabase's Apple provider needs a client secret
  JWT that Apple caps at 15,777,000 seconds (about 6 months). When it
  expires, Apple sign-in fails for everyone (Google and email keep working).
  Rotate it about every 5 months with `npm run apple-client-secret`
  (`supabase-setup.md`).
- **Off on previews.** Vercel previews share the production Supabase
  project, and their URLs can't be registered ahead of time, so the flag is
  Production only. **Never add a `*.vercel.app` wildcard (e.g.
  `https://*-<team>.vercel.app/**`) to Supabase's Redirect URLs**: anyone
  can create a Vercel project whose URL matches it, and a crafted link would
  then send a victim's code to their site (PKCE doesn't help: the attacker
  started that flow). Add exact entries only for hosts we own, e.g.
  `https://staging.sheltuh.com.au/auth/callback**`.
- **In-app browsers and the iOS home-screen app.** Google refuses sign-in in
  embedded webviews (Instagram, Facebook): OAuthButtons shows an "open in
  your browser, or use Apple or email" notice instead
  (`lib/auth/in-app-browser.ts`). Apple in webviews, and whether the iOS
  home-screen app keeps the verifier across the round trip, are unverified:
  real-device smoke tests are a launch gate (`DEPLOYMENT.md`).
- **The provider's access token** (Google's) sits in the localStorage
  session until its first refresh. Low value; accepted.
- **The consent screens show `<ref>.supabase.co`** until there's a Supabase
  custom domain or Google brand verification.
- Two tabs signing in at once: the second wins, the first gets "try again".
- **Signing back in from an expired-session message with Google or Apple**
  (`components/auth/InlineReauth.tsx`). Those accounts have no password, so
  the message links to `/login` in a new tab, and the session that tab
  creates reaches this one (Supabase shares one session per origin across
  tabs). Intended behaviour: the recovery only completes after the person
  has opened that link from this message (a sign-in in some other tab
  doesn't silently complete it), and only a new session for the expected
  account counts. It **never signs anyone out**: if the new tab signed into
  a different account, this tab says so and saves nothing, rather than
  signing that account out (with the shared session, that would sign the
  other tab out too). Accepted: someone who switches accounts in the new
  tab stays signed in as that account and has to sign back in as the
  expected one to save; and in the iOS home-screen app the new tab opens in
  Safari, whose storage is separate, so the link can't complete the
  recovery there (the password form still works for password accounts).
- **A draft stays on screen after its session ends by itself**
  (`lib/auth/useKeptWhileSignedOut.ts`). When a session expires, its
  refresh token is revoked (a sign-out on another device, a password
  reset), or a recovery refuses a wrong-account sign-in, the event editor,
  organiser application and public profile form stay on screen, signed out,
  with what was typed, so the person can sign in again in place and finish.
  Accepted: until they do (or leave the page), anyone at that device can
  read their own unsaved draft there. It's never sent as anyone else: every
  request those forms (and the message, request and report forms) make uses
  a token getter bound to the draft's owner, which reads the session when
  it's called and refuses anyone else's (`useAccountOwner`'s
  `getOwnerToken`, over AuthContext's `getAccessTokenFor`), and once another
  account's data has loaded (or failed to) the page shows that account its
  own, with a new form (keyed by account), so the draft is gone. The admin
  pages and the messages pages are keyed by account the same way, so a
  direct switch to another account remounts them. The person's **own Sign
  out** isn't an expiry: once Supabase Auth has ended every session of the
  account, and before this browser's own session goes, it records, for every
  tab here, that it was deliberate (`lib/auth/sign-out-signal.ts`: localStorage, read
  when Supabase's sign-out reaches a tab, and a BroadcastChannel for a tab
  that heard Supabase first; the `storage` event where there's no
  BroadcastChannel), AuthContext reports `signedOutBy: "user"`, and every
  tab drops the kept form for the ordinary signed-out page. Not covered: a
  Sign out on another device (this browser only sees its refresh token
  revoked, as for an expiry), and a tab where storage is blocked and there's
  no BroadcastChannel. Requests outside those forms (admin actions, Who's
  Going, the organiser logo) use the session's token when they're made; an
  admin action already in flight at the moment another admin signs in
  could go as them (the admin pages remount as soon as React hears of it).
- **Signing out everywhere can fail.** The person's own Sign out (and the
  sign-out that ends a password reset) first ends every session of the
  account on Supabase Auth (`/logout?scope=global`, with this session's
  token: `auth.admin.signOut`, which needs no service key), and only then
  this browser's (`scope: "local"`, not waited for: its answer doesn't
  matter). auth-js's own `signOut({ scope: "global" })` isn't used for it:
  when its request fails (offline, a 5xx) it still removes this browser's
  session, leaving the person signed out here but not on their other
  devices, with no session left to try again from; and it counts any 401,
  403 or 404 as done, which can report success with nothing revoked. Only
  Supabase Auth's "done" counts (no error, or `user_not_found`: the account
  is gone), keyed on the error's code (`lib/auth/AuthContext.tsx`,
  `endEverySession`):
  - `bad_jwt` (say, this device's clock is behind): the session is
    refreshed and the request tried once more;
  - `session_not_found`, a refresh token that's gone, or no session here:
    this browser's session is already dead (revoked, perhaps by another
    device's "sign out other sessions"), so nothing else can be signed out
    from it. It's ended here too and `signOut()` rejects with
    `SessionAlreadyEndedError`: "You were already signed out on this device,
    so we couldn’t sign out your other devices. Sign in again, then sign out
    to end them." (Whether they're still signed in isn't known: another
    device may have ended them.) Its button is gone by then (signed out), so the page's
    sign-out notice says it, with Sign in back to the page
    (`components/auth/SignOutNotice.tsx`, `lib/auth/sign-out-notice.ts`: in
    the flow at the top of the page's main content, never over it; focus
    moves to its words, and Escape or Dismiss gives focus back to the
    button pressed, or the page's heading);
  - anything else (a 5xx, a 429, offline, no answer in 15 seconds):
    `SignOutEverywhereError`. Nothing is recorded or forgotten and this
    browser stays signed in: "Couldn’t sign out everywhere. You’re still
    signed in on this device. Try again in a moment.", with the button to
    press again and "Sign out of this device only" (`signOutThisDevice`:
    the person's own sign-out, here only) (`lib/auth/useSignOutEverywhere.ts`).
    Only the latest attempt's failure shows (inline or in the page's
    notice), so pressing another Sign out button doesn't leave the same
    words in several places. After the 15 seconds nothing more is sent or
    refreshed (a late answer doesn't lead to a refresh or a retry); a
    request already sent may still have been done, which the words don't
    deny. One at a time: a second Sign out button pressed while one is
    under way (the rail, then the drawer) shares its outcome, rather than
    making its own attempt that would find the session the first just
    ended and report "already signed out".
  - It's **bound to one account**: the one the tab shows, and the session
    read first (whose token is sent). If another tab signs in as a
    different account meanwhile, that session is never signed out: a
    `bad_jwt` retry only goes ahead if the refreshed session is the same
    account's, and afterwards this browser's session is only ended (and
    the sign-out announced to other tabs) if it's still that account's
    (read from storage, not React state). Otherwise nothing more is sent
    and it rejects with `SessionAlreadyEndedError` (or resolves, if every
    session of the first account had already been ended). With no account
    shown in the tab (none seen), nothing is sent. The reset's sign-out is
    bound to the account whose password changed (forgotten once it's
    done), so Try signing out again after another account signs in sends
    nothing. "Sign out of this device only" is bound the same way, to the
    account whose sign-out failed (`signOutThisDevice(account)`, and
    `finishPasswordResetHere` after a reset): another account here by then
    is left alone and nothing is announced. A failure's words (inline, or
    the page's "still signed in" notice) go once another account is signed
    in here. Accepted: auth-js has no "sign out only if it's still this
    session". Its local sign-out reads the session again, sends its own
    `/logout`, and only then removes whatever is stored, so a sign-in that
    lands in storage from our check until that `/logout` answers (about
    one network round trip) is removed here too: that account is signed
    out of this browser, not elsewhere. The removal also clears auth-js's
    PKCE verifiers, so a Google or Apple sign-in under way in another tab
    fails its code exchange and has to be started again. Both fail safe
    (signed out, never signed in as someone else), and need two accounts
    in two tabs within that round trip.
  - The forced refresh after `bad_jwt` answering 429 is for a while
    (`SignOutEverywhereError`), not a dead session: auth-js keeps the
    stored session while its access token hasn't expired.
  An "already signed out" notice goes once the person signs in again, by
  any way in. A failed reset sign-out replaces the reset form (the code and new
  password leave the screen) with "Password changed." and what's left,
  focused, then Try signing out again (`finishPasswordReset`, which,
  unlike Sign out, keeps an accept link kept in the tab) and "Sign out of
  this device only". This matters for organisers: the website's sign-out is
  how they sign a lost door phone out (`mobile/README.md`). A local
  sign-out (a refused wrong-account sign-in, Switch account, "Not you?")
  never rejects and shows signed out at once; auth-js removes this
  browser's stored session even when its request fails, except when the
  access token has expired and can't be refreshed (offline): then it
  returns early, the stored session stays and a reload shows it signed in
  again (accepted: no public auth-js call removes it).

## Human check

Cloudflare Turnstile guards the email forms against bots: password sign-in
(`LoginForm`, and `InlineReauth`, the "sign in again" box on an expired
session), sign-up (`SignupForm`), "Send reset code" (`ForgotPasswordForm`)
and "Resend code" (`VerifyForm`). Those are the four Supabase Auth calls
its CAPTCHA protection guards that this app makes (`signInWithPassword`,
`signUp`, `resetPasswordForEmail`, `resend`); confirming an emailed code
(`verifyOtp`), setting a password (`updateUser`), token refresh, sign-out
and Google/Apple sign-in aren't guarded, and get no token. **Browser-only,
like Google and Apple sign-in**: no route, handler, migration or secret in
this app. The widget's token goes to Supabase as `captchaToken`
(`AuthContext`), and Supabase verifies it with Cloudflare using the secret
key set in its dashboard.

**Off by default.** Only with `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
(`lib/auth/turnstile.ts` `turnstileSiteKey`; baked in at build time). Off,
or in demo mode (the forms aren't shown), nothing is loaded or rendered and
the Supabase calls are exactly as before (no `options`). Setup order and the
lock-out warning: `supabase-setup.md`, "Human check on email sign-in".

- **Loading.** Cloudflare's `api.js?render=explicit`, added once
  (`loadTurnstile`) when a guarded form is on the page, never from our
  origin. Its iframe is Cloudflare's. On `/verify` it's added only once
  "Resend code" is pressed (confirming the code isn't guarded), and the
  page takes the `?email=` it was sent with out of the address bar once it's
  in the field. The sign-in pages served on their own have no script
  policy, just `frame-ancestors 'none'`, which doesn't restrict the script
  or the iframe (`e2e/checkout-csp.spec.ts`). The signed-in areas and
  `/checkout/pay` have one (`proxy.ts`, `lib/csp.ts`; "Content Security
  Policy"), and a policy stays with its document: after a client-side
  navigation from there to `/login` (or to a page with an expired-session
  sign-in box) that policy still applies. So it allows
  `https://challenges.cloudflare.com` (`TURNSTILE_ORIGIN`) in `script-src`
  and `frame-src`.
- **The widget** (`useHumanCheck`, `HumanCheckField`, under the submit
  button): managed mode, `appearance: "interaction-only"` (invisible unless
  Cloudflare wants a tap), the site's Light or Dark theme (rendered again on
  a change), `flexible` width, or `compact` below Turnstile's 300px minimum
  (a 320px phone). Each form passes an `action` (`sign-in`, `sign-up`,
  `reset-password`, `resend-code`, `reauth`) for Cloudflare's analytics.
  Its container is a labelled group, and a `role="status"` line says
  "Checking you're human…", asks for the tap, or names a problem. A line
  says "Protected by Cloudflare Turnstile" and links Cloudflare's privacy
  notice (new tab).
- **Tokens are single use.** A submit takes the current token, or waits for
  one (`HUMAN_CHECK_WAIT_MS`, 15s; no deadline while the widget is asking
  for a tap). After every attempt that got past the form's own checks,
  success or failure, the widget is reset for a fresh token. Expired tokens
  refresh by themselves.
- **Never blocks on its own.** If no token can be had (the script is
  blocked, Cloudflare errors, the browser is unsupported, the wait runs
  out), the request goes without one and Supabase decides. That keeps email
  sign-in working between deploying the key and turning on Supabase's
  setting, and leaves enforcement to the server. Supabase's refusal
  (`captcha_failed`) becomes `HumanCheckError`, "Couldn't confirm you're
  human. Try again.", which marks no field (`fieldsForAuthError`); the next
  submit retries the check (and reloads a script that failed).
- **Privacy.** Cloudflare collects browser and device signals on those
  pages. The Privacy Policy must list Cloudflare as a service provider
  (owner's legal to-do, `DEPLOYMENT.md`).

### Accepted limits (human check)

- **Not covered end to end with a key.** The e2e dev server runs without a
  site key (as production does until the owner adds one), so e2e checks the
  off state. The widget, its token in each Supabase request body and its
  failure handling are covered in jsdom with a stand-in `window.turnstile`
  and the real supabase-js client (`tests/HumanCheck.test.tsx`,
  `tests/AuthContextCaptcha.test.tsx`). Cloudflare's real widget is first
  exercised on the deployed site (`supabase-setup.md`, step 2).
- **A third-party script on the password pages.** With the key set,
  Cloudflare's `api.js` runs in our origin on the pages where people type
  their password, as Stripe.js does on the payment page: a compromised
  Cloudflare script could read what's typed. Accepted for the bot
  protection, from a provider already trusted with the site's DNS. It's
  never self-hosted or proxied (Cloudflare requires the live URL), and it
  loads only on the guarded forms (and on `/verify` only after "Resend
  code"), never site-wide.

## App links

The store app (`mobile/`, bundle id and package `au.com.sheltuh.app`) opens
sheltuh.com.au event and organiser links itself, through two files the web
serves (`lib/server/handlers/app-links.ts`; owner setup
`docs/DEPLOYMENT.md`, Vercel step 1). Only the store id, never the
development build's (`…app.dev`).

- `GET /.well-known/apple-app-site-association` (iOS universal links; no
  extension, `application/json`, no redirect, as Apple requires) lists
  `{APPLE_TEAM_ID}.au.com.sheltuh.app` with these components, in order
  (Apple: the first match wins; an `exclude` match leaves the link on the
  web):
  1. `/events/*` with the query item `ref` of one or more characters
     (`"?": {"ref": "?*"}`), excluded: a tracking link
     (`/events/{slug}?ref={code}`) stays on the web, which records the
     `ref`. `?*`, not `*`: Apple doesn't document how a query item missing
     from the URL meets `*`, and if it counted as an empty value, `*` would
     exclude every event link.
  2. `/events/*/*`, excluded: an event's subpaths (`calendar.ics`, `seats`,
     `story-card`) stay on the web.
  3. `/events/?*`: the event page, with a non-empty slug.
  4. `/organisers/` followed by a UUID-shaped id only, so
     `/organisers/apply`, `/organisers/join` (an invite's token) and
     `/organisers/submit` stay on the web.

  No `webcredentials` yet. Everything else (sign-in, checkout, tickets,
  invites, waitlist, unsubscribe and stop links, account, dashboard, admin,
  the API) is matched by nothing, so it stays on the web.
- `GET /.well-known/assetlinks.json` (Android App Links) lists the package
  `au.com.sheltuh.app` with every valid fingerprint in
  `ANDROID_APP_CERT_SHA256` (comma-separated, each 32 hex pairs joined by
  colons, served upper case without duplicates). **In Production, list only
  the Play App Signing key**, the certificate store installs are signed
  with. Not the EAS upload key: preview builds share the store package, so
  listing the upload key would let any APK signed with it (a leaked key
  included) verify as Sheltüh for these links. The trade-off: links on a
  preview build aren't verified and open in the browser. Verified links on
  preview builds would need their own package id (and its own entry); until
  then, keep the upload key protected (EAS-managed credentials) all the
  same, since it signs every upload to Play.

**Android's scope is the app's intent filters, not this file** (they can't
exclude a subpath or match a query), so the app half (B1.4, `mobile/`) must
keep it to:

- events: `android:pathPrefix="/events/"`;
- organisers: `android:pathPattern="/organisers/........-....-....-....-............"`.
  **Never** `pathPrefix="/organisers/"`: it would capture
  `/organisers/join#token=…` (an invite), `/organisers/apply` and
  `/organisers/submit`.

Every incoming link goes through an allowlist (expo-router `+native-intent`,
`redirectSystemPath`), so only `/events/{slug}` and `/organisers/{uuid}`
reach a screen. On Android an event's subpath (`calendar.ics`, `seats`,
`story-card`) is captured by the `/events/` filter, so the app shows that
event's page rather than opening it in a browser, which could hand the
verified link straight back to the app (a loop). Any other sheltuh.com.au
link that reaches the app is opened in the browser through expo-web-browser,
never `Linking.openURL` (the same loop), and the app lands on its home
screen. A tracking link (`?ref=`) also opens the app on Android: the app
keeps a valid `ref` and passes it on to checkout, as the web does. The app half pins its generated intent filters in a test, with
negative cases that no filter matches: `/auth/callback`, `/checkout/*`,
`/tickets/accept`, `/invite`, `/organisers/join`, `/organisers/apply`,
`/organisers/submit`, `/waitlist/*`, `/following/unsubscribe`,
`/holder-messages/stop`, `/account`, `/admin`, `/dashboard`, `/door/*` (the
app's own door screens: no web link may reach them), `/api/*`. **`ANDROID_APP_CERT_SHA256` stays unset in Production until
that app half has been reviewed**: until then assetlinks.json is a 404 and
no Android link is verified.

No database and no caller: the same file for everyone, in demo and live
mode, as the bare GET export (like `eventCalendarRoute`). **Off by
configuration**: until its variable is set and valid each answers 404
`private, no-store`; then a 200 with `public, max-age=3600`. A malformed
`APPLE_TEAM_ID`, or a fingerprint entry in any other shape (left out; with
none left, the 404), is logged once per instance by the variable's name,
never a value. Neither value is a secret, but both are server-only (never
`NEXT_PUBLIC_`). No redirect reaches either path: the URLs have no trailing
slash, so Next's default trailing-slash redirect (which strips one) doesn't
apply (its `.well-known/` exemption is for `trailingSlash: true`, which this
app doesn't set), the analytics slash redirect in `next.config.ts` matches
only paths ending in `/`, and `proxy.ts` matches neither path. The paths are
fixed in code: adding app paths later needs a web deploy and an app update
(devices fetch the file, through Apple's CDN, when the app is installed or
updated). Tests: `tests/app-links.test.ts` (the exact file, and a model of
Apple's documented matching over allowed and refused URLs);
`tests/server/private-gets.test.ts` lists both as public.

## Wallet passes

"Add to Google Wallet" and "Add to Apple Wallet" put one ticket in the
buyer's phone wallet (`lib/server/wallet/*`, `lib/server/handlers/wallet.ts`,
`components/tickets/WalletButtons.tsx`; owner setup `docs/wallet-setup.md`).

**On by configuration, nothing else.** Each wallet is on only when all of its
server-only variables are set and valid (`lib/server/wallet/config.ts`, the
only reader, wired as `Deps.googleWallet` / `Deps.appleWallet`, read once per
instance, as `Deps.clipStorage`):

- Google: `GOOGLE_WALLET_ISSUER_ID` (digits), `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL`
  (`…gserviceaccount.com`), `GOOGLE_WALLET_PRIVATE_KEY` (the JSON key file's
  `private_key`: an RSA PEM of 2048 bits or more; literal `\n` escapes and
  surrounding quotes accepted, as Vercel holds a pasted value). One option
  only: no whole-JSON variable.
- Apple: `APPLE_WALLET_PASS_TYPE_ID` (`pass.…`), `APPLE_WALLET_TEAM_ID` (10
  characters), `APPLE_WALLET_CERT_PEM`, `APPLE_WALLET_KEY_PEM`,
  `APPLE_WALLET_WWDR_PEM` (base64-encoded PEMs, or raw PEMs), and
  `APPLE_WALLET_KEY_PASSPHRASE` only for an encrypted key. Checked: the
  certificate is current, the key is its key, the WWDR certificate issued it,
  and its subject's `UID` and `OU` (when present, as on Apple's) are this
  Pass Type ID and team. Then, once per instance and before Apple is
  offered, node-forge parses the certificates and key and signs a test
  manifest (`appleSignerProblem`): a value node:crypto accepts but forge
  can't use (forge reads RSA only, so an EC certificate such as WWDR G6, or
  an EC key) turns Apple off, logged naming the variable. `Deps.appleWallet`
  is async and imports the pass builder, and with it node-forge, only when
  an `APPLE_WALLET_*` variable is set. Off from the moment the first of the
  two certificates (the Pass Type ID one or WWDR) expires, logged once
  naming it (`appleWalletGetter`).

All of a wallet's variables unset is quietly off; anything set but missing
or invalid is off and logged once, naming the variables and what's wrong
with them, never a value. No `NEXT_PUBLIC_` flag: the ticket page learns
what's on from the order response (`CustomerOrder.wallet: {google, apple}`,
computed by `getOrderBySession` from `Deps`), so a button can't drift from
the server's configuration. `wallet` is present only when the order's
tickets could be added (`walletEligible`: `paid`, `eventListed`, at least one
ticket), with `false` for a wallet that's off.

**Where it's offered.** The ticket page (`components/CheckoutConfirmation.tsx`)
shows `WalletButtons` for each ticket, under the ticket stubs, when
`order.wallet` has a wallet on (and the event is listed); each button links
the route with the ticket's number, kept from the API's order even where
seated tickets are listed by seat. The ticket email
(`lib/server/ticket-email.ts`) puts "Add to Apple Wallet" / "Add to Google
Wallet" buttons under each ticket's card (black text buttons until the
official badge artwork is added: docs/wallet-setup.md), and after its
entry code in the plain text (`ticketWalletLinks`, `walletPassLink`): only
for a paid order of a published event (the routes' own rule) and only for
the wallets that are on, which the outbox reads on every attempt
(`{ google: !!deps.googleWallet(), apple: !!(await deps.appleWallet()) }`),
so a resend follows the configuration and the event as they stand then.
Tests: `tests/CheckoutConfirmation.test.tsx`, `tests/server/ticket-email.test.ts`,
and `tests/server/wallet-passes.test.ts` ("the ticket email's wallet links"),
which follows each emailed link into the route and checks the pass is the
ticket the email shows under that number.

**The capability and the rules are the ticket page's.**
`GET /api/orders/by-session/{orderId}/wallet/google?ticket={n}` and
`…/wallet/apple?ticket={n}` read the order with the page's own lookup
(`lookupCustomerOrder`, shared with `getOrderBySession`), so a pass is only
ever a ticket the page shows. In order, every answer `private, no-store`:

1. an id not shaped like an order id: 404, no query;
2. the wallet is off: 404 (`"Google Wallet passes aren't available."` /
   `"Apple Wallet passes aren't available."`), no query. A 404 rather than a
   503: the route simply isn't there until it's configured, and the page never
   links to it;
3. `ticket` missing or not 1–9999 (no leading zero): 400 `fieldErrors.ticket`;
4. one hit on the client's allowance (`WALLET_RATE_LIMITS.perClient`: 30 a
   minute, bucket `wallet_pass` on `take_client_rate_limit`, keyed and failing
   open as the payment page's limit: see "Payment flow"; no migration), for
   every well-formed request, unknown orders included; over it, 429;
5. unknown, not `paid` (pending, failed, refunded, refund pending: a refunded
   order's tickets are void), or the event not published (unpublished, in
   review, rejected, removed: the page's "no longer listed"): 404 `"Order not
   found."`. Free orders are the same: a member's is `paid` at once, a
   guest's once its emailed link is confirmed (`pending`, so 404, until
   then);
6. one hit on the order's allowance (`WALLET_RATE_LIMITS.perOrder`: 60 a
   minute however many clients ask, bucket `wallet_pass:order`, keyed on an
   HMAC of the order id as the payment page's `paymentPerOrder`), only for an
   order that's found; over it, 429. It bounds the passes signed for one
   order id spread across many addresses;
7. a `ticket` past the order's last: 404 `"Ticket not found."` (the holder
   of the order id already knows how many tickets it has). `n` is the
   ticket's number on the page and in the email (ticket type, then code,
   1-based), never its code, so the code isn't in these routes' URLs. It
   *is* in the URL the Google route redirects to: the save link's JWT
   carries the object, barcode included, signed but not encrypted. That URL
   goes from our 302 to the browser and Google only (`no-referrer`). Inserting
   objects with Google's REST API first and sending a "skinny" JWT of ids
   would remove it (not built: it needs an OAuth token exchange);
8. then one read of the ticket's `wallet_serial` and the event's id,
   current title and street address (the page's response leaves the address
   out; the email shows it), again only while it's published.

Writes nothing but the counters; logs nothing about the order. The order id
is in the path, as for every `/orders/by-session` route (the page's own
URL); the routes are linked from `/checkout/*` pages (`no-referrer`), and
the Google redirect sets `Referrer-Policy: no-referrer` itself, so Google
never gets the URL as a Referer.

**What a pass shows** (`lib/server/wallet/pass-content.ts`, built once per
request so the two can't disagree): the event's current title (as the
email; Google's class is shared by every ticket for the event, so it can't
be one order's snapshot, and the passes are only made while the event is
published), date and time in the event's zone (`passTimeZone`: the
ticket page's `eventTimeZone`, Melbourne when absent), venue name and address, ticket type, the ticket's number ("n of N", when the order has more than one ticket), the seat, the
QR carrying exactly the existing payload (`ticketQrPayload`: `SH1:` + code;
none for a code that isn't canonical, as the email) with the code as its
alternate text, and the order's short reference. Nothing about the buyer:
no email, name or order id. Both wallets draw their own QR from the
payload, so the symbol differs from the email's (level H with the centre
ü; the wallets can't carry a logo) but scans to the same text, which
check-in already accepts. The look is the designer's 20 Nov 2026 frames: a
white pass, black values and labels, Signal Orange only in the marks
(`lib/server/wallet/brand.ts`); images in `public/wallet/`
(`scripts/render-wallet-images.ts`). What the code sets and what each
wallet draws itself, and what isn't built (the refund policy line):
`docs/wallet-setup.md`, "What the passes look like". The image band is the
event's photo, with the Sheltüh band as the fallback (below, "The image
band"). A pass is static, so one saved before a change of look
keeps the old one.

**Google** (`lib/server/wallet/google.ts`, no dependency): a "Save to Google
Wallet" JWT, RS256 over node:crypto with the service account's key, `iss`
the service account, `aud` `google`, `typ` `savetowallet`, `origins`
`[NEXT_PUBLIC_SITE_URL's origin]`, and the payload's `eventTicketClasses` and
`eventTicketObjects` inline: class `{issuerId}.sheltuh-event-{eventId}`
(`reviewStatus` `UNDER_REVIEW`, event name, venue, `dateTime` as the venue's
local time with its offset, logo and hero image URLs on the site, a
"Contact support" link, and `classTemplateInfo.cardTemplateOverride`: the
card's rows, Date, Time and Ticket, then the seat or the ticket's number,
each naming one of the object's text modules by id; unverified against Google until the owner's
test save, `docs/wallet-setup.md`), object
`{issuerId}.sheltuh-ticket-{serial}` (`serial`: the ticket's
`wallet_serial`, a random uuid stored with it, as 32 hex characters, so the
same ticket is always the same object and the id says nothing about the
code: a serial hashed from the code could be reversed by trying all 2^40
codes, and a pass's id can never change once saved; ids keep to
`[A-Za-z0-9._-]`), barcode `QR_CODE`. The route answers 302 to
`https://pay.google.com/gp/v/save/{jwt}`. **One ticket per JWT**, not the
order: the JWT travels in a URL, a typical ticket's is about 3.6 KB (a test
holds it under 5 KB at the longest field lengths; a card row's value is cut
at 40 characters for that), and a whole order's (10
seats, or more general admission tickets) could pass what browsers and
Google's front end reliably accept (the exact limit is unverified); it also
matches Apple's one pass per ticket.

**Apple** (`lib/server/wallet/apple.ts`): a `.pkpass` per ticket, built
here: `pass.json` (`formatVersion` 1, the Pass Type ID and team, the serial
above as `serialNumber`, `organizationName` "Sheltüh", `description`,
`groupingIdentifier` per event, `sharingProhibited`, the colours,
`relevantDate` and `relevantDates`, an `eventTicket` with header (date),
no primary field (nothing over the strip image), secondary (event, time),
auxiliary (venue, ticket; the ticket's number and the seat on a second
row) and back fields, and
`barcodes` with the QR payload and `altText`); the images;
`manifest.json` (SHA-1 of each file); and `signature`, a detached PKCS #7
SignedData over the manifest (SHA-256, with contentType, messageDigest and
signingTime attributes) by the Pass Type ID certificate, carrying it and the
WWDR intermediate. The zip is written by `zipStore` (stored entries, a fixed
1980 timestamp). 200 `application/vnd.apple.pkpass`, `Content-Disposition:
attachment; filename="sheltuh-ticket-{n}.pkpass"`, `nosniff`.

**The image band** (`lib/server/wallet/event-image.ts`): the event's photo
(`event_images`) in Apple's strip and Google's hero, the Sheltüh band
(`images.ts`, `GOOGLE_HERO_PATH`) otherwise. **A pass is never refused for
its picture**: every failure below falls back to the stand-in. The route's
ticket read takes the photo's version and focus point (by primary key, not
its bytes) and builds its path, `/api/events/{eventId}/image?v={version}`, as
`EVENT_COLUMNS` does; only that exact shape for the ticket's own event is
used (`walletImageVersion`), so no other host, path or event is ever read or
sent to Google.

- Apple (`appleEventStrip`, after the rate limits and the order lookup): the
  bytes are read from the database by event id and that version, while the
  event is published, never fetched over HTTP (as the preview cards read
  photos, `share-card-data.ts`), so there is no request to forge, host to
  allow or redirect to follow. Over `WALLET_IMAGE_MAX_BYTES` (5 MB; the table
  caps a photo at 2 MB) the query returns no bytes. The bytes must sniff as
  the stored `content_type` and pass `loaderFormat`, then `cropAppleStrip`
  cover-crops them around the focus point (the middle without one) to the
  stand-in's own sizes (375 × 98, 750 × 196, 1125 × 294), flattened on white,
  as 256-colour PNGs keeping only IHDR, PLTE, tRNS, IDAT and IEND, in a
  shared decode slot (`inEncodeSlot`; a full queue falls back). The read and
  crop have `WALLET_IMAGE_TIMEOUT_MS` (3 s) together, and sharp's own
  timeout. The three files replace the stand-in's in `buildApplePass`, so
  the manifest hashes and the signature cover them. Strips are kept in an
  in-memory LRU (`APPLE_STRIP_CACHE_SIZE`, 16, per instance) keyed by the
  path and focus point; failures aren't cached. A failure is logged as one
  line naming its kind only (no URL, id or error text).
- Google (`googleEventHeroUri`): the object's `heroImage` is the photo's
  absolute URL by the ticket email's rule (`eventImageEmailUrl`: same
  origin, https only), with the event title (cut at 40 characters) as its
  `contentDescription`; Google fetches it from the public image route and
  crops it to its banner. On the object, not the class: the class is per
  event, but Google keeps the first class it was given, so the class keeps
  the stand-in hero and the object's photo shows over it. If the photo would
  take the save URL over `GOOGLE_SAVE_URL_MAX` (5120 characters; only
  near-maximum field lengths), the JWT is signed again without it.

**The dependency: `node-forge`** (runtime, pinned exactly to `1.4.5`) and
`@types/node-forge` (dev).
Node can't make PKCS #7, so forge makes the signature, and nothing else of
it is used; only `lib/server/wallet/apple.ts` imports it (the configuration
is read with node:crypto). The two wallet routes import that module; every
other route reaches it only through `Deps.appleWallet`'s dynamic import, so
forge is loaded there only when an `APPLE_WALLET_*` variable is set. Chosen over `passkit-generator`, which wraps forge and adds `joi`
(five more packages), `tslib` and a zip library. forge has no dependencies,
is pure JavaScript (fine in Vercel's Node runtime), BSD-3-Clause (or GPL-2.0,
our choice), Digital Bazaar's. 1.4.5 clears every advisory `npm audit` listed
against earlier versions (December 2026). This code never asks forge to
verify a signature (the tests verify with node:crypto). Guardrails: the
version is pinned exactly, and an ESLint `no-restricted-imports` rule
(`eslint.config.mjs`) refuses `node-forge` anywhere but
`lib/server/wallet/apple.ts` and `tests/server/helpers/wallet.ts`. **Revisit**
when an advisory names this version (update the pin and re-run the wallet
tests), or if anything ever needs to verify a signature (use
node:crypto, never forge).

### Accepted limits (wallet passes)

- **No updates in v1.** No Apple web service (no `webServiceURL` or
  `authenticationToken`) and no Google REST API: a saved pass never changes.
  If the event's time or venue changes, or the order is refunded, the pass in
  the wallet still shows what it showed (its image band included: a photo
  replaced later reaches only passes added after). Google keeps a class as it was
  first saved: an event's later edits (an organiser's or a moderation edit
  by an admin, its title included) reach neither saved passes nor new saves
  of the same event's tickets (the class id is per event). The
  door is the authority: check-in refuses a refunded order's code
  (`not_admissible`) whatever a wallet shows. A later option: Apple's pass
  web service (`webServiceURL`, push updates through APNs) and Google's REST
  API (`eventTicketClass.patch`, `eventTicketObject.patch`, voiding objects
  on refund).
- **Google's save page before publishing access**: only accounts listed in
  the Pay & Wallet Console can save passes, as test passes, until Google
  approves publishing access (`docs/wallet-setup.md`).
- **Unverified against the real services** (no credentials here): that
  Google accepts the inline class and object as built (field names from
  Google's REST reference, from memory) and renders the logo and hero (the
  object's own `heroImage` shown over the class's, and how Google crops a
  photo that isn't its banner's shape); that
  iOS Wallet accepts the pass (the signature is checked against a test chain
  with node:crypto and `openssl cms -verify`, not against Apple's WWDR); the
  look of both. `docs/wallet-setup.md` has the checks to run.
- **Text buttons** until the official badges are added
  (`docs/wallet-setup.md`, "Official badges").

## Content Security Policy

`lib/csp.ts` builds the site's one Content Security Policy; `proxy.ts` sends
it with a fresh nonce per request. Where:

| Pages | Header | Notes |
| --- | --- | --- |
| `/admin`, `/dashboard` and `/messages` with everything beneath them (`SIGNED_IN_AREAS`); `/account` and `/profile` (`SIGNED_IN_PAGES`) | `Content-Security-Policy` (enforced) | `CSP_ENFORCE=off` sends it as Report-Only instead, without a code change (`docs/DEPLOYMENT.md`, "Content Security Policy"). |
| `/checkout/pay` | `Content-Security-Policy-Report-Only` | Until a run against Stripe's sandbox shows no violations ("Accepted risks (embedded checkout)"). |
| Every other page | none from `proxy.ts` | They keep `next.config.ts`'s `frame-ancestors 'none'`. Most are prerendered or cached, and a nonce needs a page rendered per request. `/tickets` and `/saved` (the same account frame) are in this group for now. |

Every response also carries `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin` (the pages whose address
carries a code or token keep their stricter rule) and a `Permissions-Policy`
(`lib/security-headers.ts`, sent by `next.config.ts`): the camera (the door
scanner) and the location ("near me") for this origin only; the microphone,
screen capture, USB, serial, HID, MIDI and the motion sensors off; everything
else, `payment` above all, left at the browser's default.

- **One policy for the whole site.** A policy stays with the document it
  came with, so after a client-side navigation from `/dashboard` to the
  home page, an event or `/login`, the dashboard's policy still applies. So
  it names what any page loads, each taken from the module that uses it:

  | Directive | Allowed, besides this origin | For |
  | --- | --- | --- |
  | `script-src` | this request's nonce and `'strict-dynamic'`; the theme script's hash; `'wasm-unsafe-eval'`; Stripe.js's hosts and Cloudflare Turnstile's (for browsers without `'strict-dynamic'`) | Next's own scripts and what they load; the inline theme script (`THEME_INIT_SCRIPT`, which can't carry a nonce); the door scanner's WebAssembly QR reader. No `'unsafe-inline'`; `'unsafe-eval'` in `next dev` only. |
  | `style-src` | `'unsafe-inline'` | React writes `style` attributes into the HTML; the maps and the emails' preview carry `<style>`. No style nonce (it would switch `'unsafe-inline'` off). |
  | `img-src` | `data:`, `blob:`; the map tiles' hosts (`lib/map-tiles.ts`: Esri, Mapbox); YouTube's still host (`lib/api/featured-video.ts`); `*.stripe.com`; `NEXT_PUBLIC_SITE_URL`'s origin | Photos picked in a form, members' photos, QR codes; the maps; an organiser's featured video; the admin's email preview on a deployment that isn't the public address. |
  | `font-src` | `NEXT_PUBLIC_SITE_URL`'s origin | The fonts are self-hosted; the emails' preview loads them from the public address. |
  | `connect-src` | `NEXT_PUBLIC_SUPABASE_URL`'s origin; `NEXT_PUBLIC_SENTRY_DSN`'s origin; Stripe's API and Checkout | Sign-in and a clip's upload; browser error reports. PostHog (`/ingest`) and Vercel's analytics are this origin. `ws:` in `next dev` only (HMR). |
  | `media-src` | `blob:`; `NEXT_PUBLIC_SUPABASE_URL`'s origin | An event clip: its address here answers with a signed Storage one. |
  | `frame-src` | Stripe's frames; Turnstile; the YouTube (no-cookie) and Vimeo players | The payment form; the human check; an organiser's featured video. The editor's and the emails' previews are `srcdoc` frames, which need no entry. |
  | `worker-src`, `manifest-src` | this origin only | The service worker, the web app manifest. |
  | `object-src`, `base-uri` | `'none'` | |
  | `form-action` | this origin only | |
  | `frame-ancestors` | `'none'` | The same rule `next.config.ts` sends everywhere. |
  | `upgrade-insecure-requests` | | Only when the page itself came over https (a local `next start` is plain http). |

- **A nonce needs a page rendered per request.** Next reads the nonce from
  the policy in the request's headers (set by `proxy.ts`) and puts it on
  its scripts while rendering. A prerendered page has none, and its scripts
  would be refused. So the signed-in areas' layouts and pages export
  `dynamic = "force-dynamic"` (`app/admin/layout.tsx`,
  `app/dashboard/layout.tsx`, `app/(account)/messages/layout.tsx`,
  `app/(account)/account/page.tsx`, `app/(account)/profile/page.tsx`), as
  `/checkout/pay` awaits `connection()`. They were shells that fetch their
  data in the browser, so nothing else changes; their HTML is `no-store`.
  The same goes for an address with no page: the not-found page is
  prerendered, so each area has a catch-all page
  (`app/(not-found)/{admin,dashboard,messages}/[...missing]/page.tsx`, a
  route group so they sit outside the areas' layouts) that calls
  `notFound()` per request: the same page and the same 404, with the nonce
  on its scripts (Next draws a not-found thrown this way in the browser, not
  in the first HTML). `/account` and `/profile` have nothing beneath them,
  so only the pages themselves are matched. **A new page under one of these paths
  must render per request too**, and a new signed-in area needs its path in
  both `lib/csp.ts` and `proxy.ts`'s matcher (`tests/proxy.test.ts` checks
  that they agree, and that every page they cover renders per request).
- **The payment page is always its own document.** Every way in to
  `/checkout/pay` is a full page load (`window.location`, a plain link), so
  it never inherits an enforced policy from a signed-in page: Stripe's form
  runs under the Report-Only copy only.
- **`proxy.ts` replaces `next.config.ts`'s policy on those responses.** Both
  set `Content-Security-Policy`; the proxy's is the one sent (it has the same
  `frame-ancestors 'none'`). With `CSP_ENFORCE=off` the proxy sets only the
  Report-Only header and `next.config.ts`'s stays.
- **A link's prefetch doesn't run the proxy** (the matcher's `missing`
  rules): only the page itself carries a policy.
- **Adding a third party.** A new script, embed, image host or API the
  browser calls directly has to be added in `lib/csp.ts` (and its test), or
  the signed-in pages refuse it, including after a client-side navigation
  from one of them to the page that uses it. Check with the browser's
  console: a refused load is logged there, naming the Content Security
  Policy ("Refused to …", or "… violates the following Content Security
  Policy directive").
- **Not done:** the public pages (they would have to give up prerendering
  and CDN caching for a nonce, or use hashes); `/tickets` and `/saved`; a
  report endpoint (violations are only in the visitor's console); enforcing
  on `/checkout/pay`.

Tests: `tests/proxy.test.ts` (the policy, the areas, the switch),
`tests/next-config.test.ts` (the site-wide headers), `e2e/signed-in-csp.spec.ts`
(the final headers, the nonce on every script, no violation on each area's
pages, after a client-side navigation and at the door scanner) and
`e2e/checkout-csp.spec.ts` (the payment page).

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
  the script bundle.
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

## Usage analytics (PostHog)

Owner decision: measure website usage and retention (active users, retention
cohorts, funnels) with PostHog, plus cookieless page views and Core Web Vitals
with Vercel Web Analytics and Speed Insights. All of it is **off unless
switched on**, and none of it runs in demo mode, in tests or on `/admin`.

- **Switch.** `NEXT_PUBLIC_POSTHOG_KEY` (a project API key, `phc_…`) and
  `NEXT_PUBLIC_POSTHOG_HOST` (`https://eu.i.posthog.com` by default, the EU
  cloud the Privacy Policy names, or `https://us.i.posthog.com`). Unset key = no PostHog code is downloaded, no
  request is made, and `/ingest` answers 404. A key of any other shape (a
  personal `phx_…` key above all), or with a key set a host that is not an
  https address, fails the build (`next.config.ts`, `assertPostHogKey` and
  `assertPostHogHost`), naming the variable, never the value. Settings are read
  in one place, `lib/analytics-config.ts`, shared by `next.config.ts`,
  `proxy.ts`, the browser and the tests. Live mode only (`isSupabaseConfigured`):
  a deploy with the key but no Supabase env (a demo preview) stays off. In
  Vercel set the key for **Production only**: previews share the production
  Supabase project, so their visits would otherwise count.
- **Start-up.** `instrumentation-client.ts` calls `initAnalytics()`
  (`lib/analytics.ts`) before hydration. `posthog-js` is a dynamic import, so
  it is in no bundle that runs without the key (nor is the error-catching
  extension, imported beside it). Events queue on the load
  promise, so they go out in order. A failed load (ad blocker) leaves
  analytics off and never breaks the page.
- **First-party proxy** (`proxy.ts`, `/ingest`). `api_host` is `/ingest`. The
  proxy relays **only** `POST /ingest/e/`, `/ingest/i/v0/e/` and
  `/ingest/batch/` (the endpoints the browser needs to deliver events with
  external loading and flags off: `ingestTarget`) to the configured PostHog
  host, with the query as the SDK sent it. Everything else under `/ingest`
  (static files, `array/<key>/config`, flags, the rest of PostHog's API) is a
  404, any other method a 405: it is not an open relay to PostHog. The request
  is relayed **without `Cookie`, `Referer`, `Origin` or `Authorization`** (the
  Referer would carry the raw address of the page, which the browser has
  already cleaned in the event), and the response gets
  `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox;
  default-src 'none'; frame-ancestors 'none'` (also set for `/ingest/:path*` in
  `next.config.ts`). `ui_host` is the PostHog app. PostHog's endpoints are
  slash-terminated (`/ingest/e/`) and Next's trailing-slash redirect would strip
  the slash before the proxy sees the request, so **while analytics is on**
  `skipTrailingSlashRedirect` is true and `redirects()` puts the redirect back
  for every other path (`/about/` -> `/about`, 308; `/ingest/...` excluded).
  Both are absent when analytics is off, so nothing changes then. No CSP
  change: the site's policy ("Content Security Policy") has `connect-src
  'self'`, which already covers `/ingest`, and PostHog loads no scripts at
  run time
  (`disable_external_dependency_loading`; remote config is not fetched). The
  service worker never intercepts it (it only handles same-origin GETs for
  build output and images).
- **Page views.** `capture_pageview` is off. `components/analytics/
  AnalyticsPageviews.tsx` (root layout) captures `$pageview` when the pathname
  changes, with the path only. Admin pages are not skipped there but dropped by
  `before_send` (below), so there is one rule, in one place.
- **Identity.** `person_profiles: 'identified_only'`. `components/analytics/
  AnalyticsIdentity.tsx` (inside `AuthProvider`) calls `identifyUser(userId)`
  with the Supabase user id and **nothing else** (it refuses anything that is
  not a uuid, so an email can never become an identity). If a different account
  was identified here before, it is forgotten first (`reset(true)`). On sign-out
  `resetIdentity()` calls `reset(true)` (new anonymous id **and** device id; only
  if someone was identified; it waits out the "loading" state so a page load is
  not mistaken for a sign-out). No `$set` person properties are sent by us.
- **Error reports** (owner decision, 18 Nov 2026). Uncaught errors and
  unhandled promise rejections are sent as PostHog `$exception` events
  (`capture_exceptions` with `capture_unhandled_errors` and
  `capture_unhandled_rejections`; **never** `capture_console_errors`, which
  would send whatever is logged). PostHog's error-catching extension is bundled
  (`import("posthog-js/dist/exception-autocapture")` beside the SDK), since
  external loading is off. It loads beside the SDK and never holds it up (a
  stalled chunk mustn't delay a purchase event): once it is in,
  `startExceptionAutocapture` (re)starts capture; if it never loads, error
  reports stay off and the rest of analytics works. A `$exception` whose cleaned list is empty is
  not sent. Breadcrumbs (`exception_steps`) and browser-extension
  errors are off. `before_send` rebuilds `$exception_list` from the fields it
  needs only (`sanitizeExceptionList`): the error's class name, its message
  through `redactErrorMessage` (web addresses and site paths cleaned like page
  addresses, with any path segment that isn't a lower-case route word or file
  name replaced by `[…]`; an escaped quote (`\"`) never ends a quotation, `/admin` addresses replaced, and emails, quoted text (greedy, so
  nested quotes are covered; an apostrophe is not a quote; a quote left open
  redacts the rest), `ord_…`, uuids, ticket codes, tokens and runs of 7+ digits
  (not dates) replaced by placeholders; 500 characters at most; PostHog's
  "Non-Error promise rejection captured with value: …" and "Primitive value
  captured as exception: …" keep only their prefix). This is best effort: a
  name written into a message without quotes can't be recognised, which is why
  the Privacy Policy says "the details we can recognise"),
  how it was caught, and each frame's file (cleaned), function, line, column,
  `in_app` and `chunk_id`. Hardening (security review, 18 Nov 2026): a value
  PostHog marks `synthetic` (a thrown string, an object's `message`) becomes
  `[redacted]` except "Script error." and PostHog's keys-only and prefix
  wordings; the type is kept only when class-shaped (`…Error`, `…Exception`,
  `DOMException`); a frame with no absolute script address (one parsed out of
  message text) is dropped, and function names are kept only in identifier
  shapes with no order reference or long digit-bearing run; the email pattern
  is bounded and the text is cut again after addresses are cleaned. Source lines, variables and every other
  `$exception_*` property are dropped; `$exception_level` is kept only as one
  of PostHog's levels. A report from an `/admin` page, or with a frame whose
  file is an `/admin` address, is dropped. Stacks are minified (no source maps
  are uploaded). Tests: `tests/analyticsPrivacy.test.ts` ("error reports") and
  the real SDK in `tests/analyticsRealPostHog.test.ts`.
- **What is never captured.** Autocapture, rageclick, dead clicks, heatmaps,
  console errors, error breadcrumbs, performance capture, session recording, surveys and
  feature-flag calls are all off; `mask_all_text` and
  `mask_all_element_attributes` are on in case any is ever enabled in the
  PostHog UI (the local config wins over remote settings). Persistence is
  `localStorage` (no cookie). Click ids and mailing ids (`gclid`, `fbclid`,
  `ttclid`, `msclkid`, `mc_cid`, `mc_eid`, `_kx`, …, `$fbc`, `$fbp`,
  `ph_keyword`: `DENIED_PROPERTIES`) are on PostHog's property denylist.
  `mask_personal_data_properties` is on with `custom_personal_data_properties`
  (`PERSONAL_QUERY_PARAMS`: `token`, `code`, `session_id`, `order`,
  `payment_intent*`, `email`, `q`, `near`, `suburb`, `next`, `sel`, `ticket`, …),
  so the addresses PostHog stores itself (`$initial_person_info` in the
  browser's storage, `$session_entry_*`, `$initial_*`) never carry their values.
  Search words, ticket codes, order ids (`ord_…`), confirmation and invite
  tokens, emails and names are not properties of any event.
- **The sanitiser** (`lib/analytics-privacy.ts`, one module for PostHog's
  `before_send` and for Vercel's `beforeSend`): `/admin` and everything beneath
  it is dropped entirely, and so is what PostHog remembers of an /admin page as
  the previous one (`$prev_pageview_*`, set even when that view was dropped);
  the fragment is always removed (also `disable_capture_url_hashes`); the query
  string is cut to `utm_*` parameters (values in our own links' shape only,
  see "Marketing analytics") on **every** route (so
  `/checkout/success?session_id=…`, `/auth/callback?code=…`,
  `/search?near=Fitzroy` and the emailed-link pages' fragments lose everything
  else); a referrer keeps only origin and path; ticket codes in a path become
  `[code]`, `/members/<id>` and `/messages/<id>` become placeholders; `ord_…` is
  removed from every string of the event (and of `$set` / `$set_once`); the page
  `title` (a member's name can be in it) is dropped; click ids and PostHog's
  copies of them are dropped, in properties, `$set` and `$set_once`. Address
  properties are found **by name** (`…url`, `…referrer`, `…pathname`, so
  `$prev_pageview_pathname`, `$session_entry_*` and any the SDK adds later are
  covered), not from a fixed list. The input event is never mutated.
  Organiser dashboard pages **are** tracked (organiser retention matters), with
  the same rules. `tests/analyticsRealPostHog.test.ts` runs the **real**
  posthog-js through page views and a capture and checks what it hands to the
  network, because tests with hand-built events cannot show a property the SDK
  adds on its own.
- **Do Not Track and Global Privacy Control.** `browserOptsOut()` (navigator
  `doNotTrack` "1"/"yes", `msDoNotTrack`, `window.doNotTrack`,
  `navigator.globalPrivacyControl`) is checked before anything starts: when it
  is on, PostHog is never loaded, and `VercelAnalytics` renders neither
  component (and its `beforeSend` re-checks, in case the setting changes).
  `respect_dnt: true` is also set as a second guard.
- **Vercel Web Analytics and Speed Insights.** `components/analytics/
  VercelAnalytics.tsx` (a client wrapper, because `beforeSend` is a function)
  renders `<Analytics>` and `<SpeedInsights>` from `@vercel/analytics/next` and
  `@vercel/speed-insights/next`, rendered by `app/layout.tsx` only when
  `isVercelAnalyticsEnabled` (`lib/vercel-analytics.ts`): live mode (not the
  demo), `VERCEL=1` (set by Vercel on every build, so local runs, CI and the e2e
  servers never load them) and not `NEXT_PUBLIC_VERCEL_ANALYTICS=0` (the off
  switch). Their `beforeSend` is `sanitizeVercelEvent`. The owner also has to
  switch both on in the Vercel project's Analytics tab (`docs/DEPLOYMENT.md`).
- **IP address and location.** Every request carries the visitor's IP address
  and user agent; PostHog and Vercel see them like any host. Vercel estimates
  country from the IP. For PostHog, **"Discard client IP data" must be ON in the
  project settings (a required owner step)**, so the address is not stored on
  events; PostHog's GeoIP enrichment may still estimate a country or city from
  it before discarding (the owner should check the project's settings and a
  sample event for `$geoip_*` properties, and turn GeoIP off if no location is
  wanted: this was not verified against a live project). The Privacy Policy
  says what the settings make true; keep the two in step.
- **Deleting a person.** A deletion request for an account also covers PostHog:
  the owner deletes the person (identified by the Supabase user id, the
  `distinct_id`) in PostHog, People, Delete (with "delete events" if asked)
  (`docs/DEPLOYMENT.md`). Anonymous visits cannot be tied to an account.
- **Privacy Policy.** `/privacy#analytics` ("Usage analytics") describes both
  tools, the IP address and user agent, and names the PostHog region (the EU
  cloud, the owner's choice). If the project ever moves region, update that
  sentence (comment in `app/privacy/page.tsx`).

### Events

All captured through `track()` in `lib/analytics.ts`, typed by
`AnalyticsEvents`, so a property can only be added by listing it there. Ids are
public event slugs or internal uuids; never an order id.

| Event | Where | Properties |
| --- | --- | --- |
| `$pageview` | `AnalyticsPageviews` (route change) | `$current_url` (origin + path), `$pathname`; session property `tracking_ref` if the visit had a valid organiser `?ref=` |
| `sign_up_completed` | `VerifyForm` (email code confirmed), `InviteCreateAccount`, `OAuthCallback` (first Google / Apple sign-in: created and signed in within a minute, `isNewAccount`) | `signup_method`: `email`, `invite` or `oauth` |
| `signed_in` | `LoginForm`, `OAuthCallback` (a returning member) | `signin_method`: `password` or `oauth` |
| `event_viewed` | `EventViewedTracker` (event page) | `event_slug`, `category`, `ticketing_mode` |
| `checkout_started` | `TicketSelector`, `SeatPicker` (the checkout request succeeded) | `event_slug`, `ticket_count`, `has_support`, `free` |
| `order_completed` | `CheckoutConfirmation` (paid order shown, **for the visit that checked out**) | `event_slug`, `value_aud` (dollars, all-inclusive, 0 if free), `ticket_count`, `has_support`, `free` |
| `favourite_added` | `FavouritesProvider` (save confirmed) | `event_slug` |
| `organiser_followed` | `FollowButton` | `organiser_id` |
| `whos_going_opted_in` | `WhosGoing`, `useBookedGoing` | `event_slug` |
| `map_near_me_used` | `useMapLocate` (the visitor's own press that found them) | none |
| `search_performed` | `SearchPerformedTracker` (`/search` with words or a place) | `has_query`, `has_location` |
| `organiser_event_created` | `EventEditor` (first save of a draft) | none |
| `organiser_event_published` | `EventEditor` (the organiser's own publish; **an event published by an admin's approval after review is not counted**) | `event_slug` |

Every event of a visit from an Instagram, TikTok, Facebook, etc. in-app browser
also carries the super property `in_app_browser` (`inAppBrowserName`,
`lib/in-app-browser.ts`).

**`order_completed` counts the visit that checked out, once.** The success page
(`/checkout/success?session_id=…`) is also the ticket page the buyer opens again
from their email, on other devices, days later, so it cannot count every view.
When `checkout_started` succeeds (`TicketSelector`, `SeatPicker`), or a guest
presses the emailed free-booking link (`FreeOrderConfirm`),
`rememberCheckoutStarted` puts a short FNV fingerprint of the order id in
**sessionStorage** (`sheltuh:analytics-checkout:v1`, the last 20; never the id).
`trackOrderCompleted` sends the event only if that note is there, and clears it
in the same step it hands the event to PostHog (a failed load keeps it, so it can
be tried again). Opening the page from an email elsewhere, or after the tab is
closed, is not counted: a purchase finished in a different tab than it started
(the card-payment redirect stays in one tab) is the one gap. It is captured with
`send_instantly` (not batched): from 9 to 14 Nov 2026 production recorded 3
`order_completed` against 31 paid orders while `checkout_started` matched the
orders (60 vs 59), and a real-browser reproduction found no code fault. The
likely loss is PostHog's 3-second batch: `checkout_started` always leaves by
beacon (a navigation follows), but buyers close the success page or the in-app
browser within seconds. Note for tests: posthog-js sends nothing from headless
Chromium (`navigator.webdriver`, `HeadlessChrome`), so a real-PostHog e2e check
must override those.

Tests: `tests/analyticsPrivacy.test.ts` (sanitiser, DNT/GPC),
`tests/analyticsRealPostHog.test.ts` (the real posthog-js),
`tests/analytics.test.ts` (no-op without the key, demo off, init config,
identify and reset, `order_completed` once per checkout),
`tests/analyticsConfig.test.ts`, `tests/next-config.test.ts` (headers,
redirects), `tests/proxy.test.ts` (the `/ingest` relay),
`tests/VercelAnalytics.test.tsx`, `tests/CheckoutOrderAnalytics.test.tsx`, the
call-site tests (`TicketSelector`, `SeatPicker`, `AuthForms`, `OAuthCallback`,
`useMapLocateAnalytics`, `FreeOrderConfirm`), `e2e/analytics-off.spec.ts` and
`e2e/demo.spec.ts` (no request to `/ingest`, PostHog or Vercel without a key).

**Limits.** Not run against a real PostHog project (no key): the first live
check is the owner's, in PostHog's Live events. `skipTrailingSlashRedirect` is a
site-wide side effect while analytics is on, put back by `redirects()`.

## Marketing analytics

Owner request: measure where signups and sales come from. No new vendor and no
ad pixels: it is PostHog (above) with campaign tags on links.

- **Campaign attribution.** PostHog's automatic campaign capture is on: each
  event carries `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`,
  `utm_term`, and for the first visit the person/event properties
  `$initial_utm_*` and `$initial_referring_domain`. The sanitiser keeps exactly
  those five `utm_*` parameters on every route (so they survive on
  `/checkout/*` and `/auth/*` too) and nothing else from the query string;
  a value is kept only in the shape the Campaign links page makes
  (`campaignParamValue`: lower case letters, digits, `-` and `_`, at most 50
  characters; upper case is lowered; not an `ord_…`, uuid or long hex id), in
  URLs and in PostHog's `utm_*`, `$initial_utm_*` and `$session_entry_utm_*`
  properties (also in `$set` and `$set_once`): a crafted link with an email
  address or a token in `utm_campaign` has that parameter dropped whole.
  PostHog's `mask_personal_data_properties` does **not** cover `utm_*` (its list
  is click ids plus our `PERSONAL_QUERY_PARAMS`), so this rule is the defence;
  the visitor's own browser storage (`$initial_person_info`) can still hold the
  raw address they opened, which is never sent as it is. Click ids (`gclid`,
  `fbclid`, …) are denied. In-app browsers become `in_app_browser`; an
  organiser's tracking link (`?ref=`, see "Organiser analytics") becomes
  `tracking_ref` for the visit (only a well-formed code, `parseTrackingRef`).
- **Revenue on conversions.** `order_completed.value_aud` (what the buyer paid,
  in dollars, booking fee and Support Sheltüh included, 0 for free) and
  `sign_up_completed.signup_method`. Sum `value_aud` by source in PostHog; it
  is the buyer's total, not Sheltüh's fee income. No order id.
- **Admin "Campaign links"** (`/admin/campaign-links`,
  `components/admin/CampaignLinks.tsx`, `lib/campaign-links.ts`, linked from the
  admin hub's Manage list; not in the sub-nav, whose links already fill three
  rows at 320px). Pick Home, Map, an event (search by title or slug over
  the admin events list) or an organiser's page (search approved organisers);
  enter source, medium, campaign name and optionally content; it shows the full
  link, a Copy button and a QR code (`components/admin/CampaignQr.tsx`, using
  the existing encoder in `lib/qr/qrcodegen.ts`: no new dependency). Values are
  normalised the way analytics keeps them (lower case, hyphens, a–z 0–9 `_ -`,
  50 characters), with the saved form shown under the field. Purely
  client-side; nothing is stored. The origin is `NEXT_PUBLIC_SITE_URL`, else the
  page's own.
- **Paid-ad pixels: not added.** Meta Pixel / Conversions API, the Google Ads
  tag and the TikTok pixel send identifiers to the ad networks for ad targeting
  and are not "analytics" under our policy ("no ads"). Before the owner decides
  to add any, it needs: (1) a consent banner with opt-in before the tag loads
  (not just DNT/GPC) and a way to withdraw, which this site does not have today;
  (2) a Privacy Policy update naming each network, what it receives (page views,
  purchase value, hashed email if Conversions API is used), and that it is used
  for advertising; (3) a Content Security Policy and `connect-src` review (the
  site's policy, `lib/csp.ts`, would need their hosts); (4) a server-side
  Conversions API option so hashed buyer details never need to reach the browser;
  (5) organiser sign-off, since buyer data is organisers' data; (6) keeping the
  tags off `/checkout/*`, `/auth/*` and the emailed-link pages (among them `/tickets/accept`, whose
  fragment carries a sent ticket's token, and `/tickets/received/*`); (7) a legal check
  against the Privacy Act / APPs and the Spam Act for any email matching. Until
  then, UTM links plus PostHog answer "which campaign brought signups and sales".

## Not built yet

- Account deletion, later: a host-closure function (support closes a host
  by hand, then runs `complete_account_deletion`, which deletes the account
  only while the host's request is open), an admin view of the request
  queue (support uses the SQL editor), a purge of old withdrawn requests,
  a confirmation email,
  an automated PostHog erase, a purge of Supabase's auth audit log, and
  de-identifying old orders once their retention ends (APP 11.2; the
  retention period is the owner's decision).
- Buyer email checks, later: requiring a paid checkout's `buyerEmail` on the
  API (optional for one release, for cached pages); re-issuing an order's
  QR codes on an email change (decision 8: they stay valid); updating
  Stripe's receipt email on a change (Q6: left as it is). The Privacy
  Policy wording (the owner's). Support can't find or
  change an order whose ticket email was sent more than 90 days ago: the
  admin search goes through the ticket email job, which the purge deletes
  then (`admin_change_order_email` is `not_found`). Open items: a notice to
  the previous address on a support change (the owner decided against it
  for now), and a separate `ORDER_ACCESS_SECRET` for the order access token.
- Account invites, later: inviting someone to take over a platform-managed
  organiser (the owner decided against it for the first version: it's a
  one-way ownership transfer, moving door check-in to the new owner), and
  any reminder emails (deliberately none: Spam Act).
- Organiser logos, later: logos
  on event cards and the Following list. (An admin can add a
  platform-managed organiser's first logo: `POST /admin/organisers/{id}/logo`.)
- Reserved seating, later (plan): live block/unblock (SQL runbook for now,
  `docs/supabase-setup.md`), a move-seat tool (likewise), standing areas on
  the map, venue templates, Realtime, the Companion Card flow, and
  per-visitor protection on holds (Turnstile or a Vercel WAF rule; until
  then, admins don't approve seated events for real on-sales: an
  organiser's publish of a seated event always goes to review, so it stays
  an admin's call). There's no seating on/off switch.
- Add to calendar on `/checkout/success` (the event page has it;
  `CustomerOrder` carries no event start, end or venue).
- Drop `private.user_reports.reported_avatar` (inline photo copies, superseded
  by `private.report_photos` in `20261102000100_social_hardening.sql`) once
  no report has one (reports made before it are deleted 2 years after
  resolution), with its `user_reports_one_avatar_copy` check, and the
  `coalesce` in `adminGetReportAvatar`.
- Retire `/checkout/cancelled` (and the hosted-checkout wording in the
  cancel route's comments) once hosted Checkout Sessions created before
  embedded checkout have all expired (24 hours after that deploy). The
  cancel route itself stays: the seat page uses it.
- Enforcing the Content Security Policy on `/checkout/pay` (see "Accepted
  risks (embedded checkout)"), and sending it on the public pages, `/tickets`
  and `/saved` (see "Content Security Policy").
- Drop `private.claim_outbox_jobs` (superseded by `claim_email_outbox` in
  `20261024000200_organiser_follows.sql`) once the deploy window is over.
- Drop `private.claim_email_outbox` (superseded by `lease_outbox_jobs` in
  `20261107000000_admin_review_emails.sql`) once that deploy window is over.
- Drop the 3-argument `private.record_payment_refund` (superseded by the
  6-argument form in `20261109000200_payment_reconciliation.sql`) once the
  deploy window is over.
- An admin page for payment exceptions (the API exists:
  `GET /api/admin/payment-exceptions`).

- Drop `private.claim_email_jobs` (superseded by `claim_outbox_jobs` in
  `20261024000000_waitlist.sql`, kept only so a deploy still running the
  previous app version can send ticket emails) once that deploy window is over.

- Drop `private.update_event_draft` (superseded by `edit_event_draft` in
  `20261022000000_external_ticketing.sql`, kept only so a deploy still
  running the previous app version works) in a migration once that deploy
  window is over, and remove it from the unpinned list in
  `tests/server/schema-grants.test.ts`.
- Per-event door staff accounts for check-in (everyone on the door shares
  the organiser's login; see "Accepted limits (check-in)"), and an offline
  mode for the website's scanner (the native app's door has one:
  `mobile/src/door/`, `mobile/README.md`).
- Analytics beyond stages A and B (see "Organiser analytics").
- Venue location, later: legacy events have no pin (no backfill; the maps
  place them at their suburb's centre); wallet passes and the calendar file
  don't carry the pin or the directions link yet.
- Retire `POST /events/{id}/submit` (and `submit_event`) once no deployed
  editor calls it: the publish route sends to review whatever needs it.
  Until then its pin check is the handler's (`refuseSubmitWithoutPin`), not
  the database's (`20261111000400_submit_event_location_in_app.sql`).
- An admin "void tickets" action for a paid order refunded in part (e.g.
  the tickets refunded in Stripe and Support Sheltüh kept): today only a
  full refund voids tickets (`20261111000300_refund_no_inference.sql`), and
  the runbook (`docs/supabase-setup.md`, "Refunding a paid order") says
  what to do meanwhile.
- Publishing, later: an email to the organiser when an admin unpublishes
  their event (B-D7; they see the reason on the draft meanwhile); a daily
  digest instead of one admin email per self-published event, at scale;
  organisers editing a published event (B-D5: not planned for now).
- Who's Going beyond increment 2: an admin suspends a member only by
  resolving a report (`/admin/reports`); lifting a suspension and the
  per-event switch are SQL only (`docs/supabase-setup.md`), and an opt-in isn't
  revisited if the member later changes their email or the order stops being
  `paid`.
- Messages: no realtime delivery or email notifications (clients poll), no
  attachments, and a declined pair can't start over (one conversation per
  pair, ever).
