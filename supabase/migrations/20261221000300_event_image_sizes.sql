-- Event photo sizes (docs/architecture.md, "Event photo sizes").
--
--   * private.event_image_sizes: WebP copies of each event photo at fixed
--     widths (320, 640, 1280 and 1920 px; lib/event-photo-sizes.ts
--     EVENT_PHOTO_WIDTHS), scaled down keeping the photo's shape and never
--     enlarged, with no metadata, made by the API from the stored photo
--     (lib/server/event-image.ts) when it's uploaded, or by the owner's
--     backfill (scripts/backfill-event-image-sizes.ts) for photos stored
--     before this. Served by GET /api/events/{id}/image?v=…&w=<width>, under
--     exactly the photo's own access rule, so cards, the feed and the app
--     download a copy the size of the box instead of the original.
--   * One row per photo and width. `source_updated_at` is the photo's version
--     (public.event_images.updated_at) the copy was made from; a copy is only
--     ever served while that equals the photo's current updated_at, so a
--     photo replaced by a writer that doesn't make copies (the app before
--     this, scripts/backfill-event-image-metadata.ts) falls back to the
--     photo itself, never a copy of the one it replaced. The API writes
--     copies only while the stored bytes are still the ones they were made
--     from (sha256 check in lib/server/event-image-sizes.ts).
--   * A separate table, not columns on public.event_images: writing a copy
--     doesn't fire event_images_touch_event (a copy isn't a new version of
--     the event, so the backfill doesn't make admins' open editors stale),
--     and no existing writer or function has to change.
--
-- Locks: a copy's write takes the image row for key share (its foreign key)
-- and then the copy rows; a photo's deletion takes the image row, then its
-- copies (on delete cascade): the same order, so they can't deadlock. No
-- writer locks a copy before the image row.
--
-- Access model as everywhere else: RLS on, no policies, no grants to anon or
-- authenticated. No function.
--
-- Index: none beyond the primary key (event_id, width), which serves the one
-- read (GET .../image?w=: by event and width) and the cascade from
-- event_images (by event_id, its leading column). Nothing filters or sorts on
-- anything else.
--
-- Additive: no existing table, column, function or row is changed; the
-- previous app never reads the table, and the new app serves every photo
-- (falling back to the photo itself) before any copy exists. Apply it before
-- deploying the app that reads it. Reversible: drop table
-- private.event_image_sizes (destructive only of the copies, which the
-- backfill can make again from the photos).

create table private.event_image_sizes (
  event_id uuid not null references public.event_images (event_id) on delete cascade,
  width smallint not null check (width in (320, 640, 1280, 1920)),
  -- The photo's updated_at this copy was made from (see the header).
  source_updated_at timestamptz not null,
  -- Always WebP, made by the server; never larger than a stored photo may be (event_images' own limit).
  data bytea not null check (octet_length(data) between 1 and 2097152),
  primary key (event_id, width)
);

alter table private.event_image_sizes enable row level security;
revoke all on private.event_image_sizes from public, anon, authenticated;
