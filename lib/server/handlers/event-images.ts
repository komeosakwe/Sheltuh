import { requireCaller } from "../auth";
import type { Deps } from "../deps";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { claimedVersions } from "../if-none-match";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { requireEvent, requireOwnEvent } from "./event-queries";
import { parseFocusQuery, parseImageDisplayBody } from "../validation";
import { findOrganiserByOwner, requireApprovedOrganiser } from "./organiser-guard";
import {
  encodeEventImage,
  encodeEventImageUpload,
  EVENT_IMAGE_UPLOAD_RATE_LIMIT,
  type EncodedEventImage,
  type EncodedEventImageUpload,
} from "../event-image";
import { attachEventImageSizes, makeEventImageSizeOnDemand } from "../event-image-sizes";
import { MAX_EVENT_IMAGE_BYTES, readCappedBytes, sniffImageType } from "../image-upload";
import { EVENT_PHOTO_WIDTHS, parseEventPhotoWidth } from "../../event-photo-sizes";

// Moved to a leaf module (so the re-encoders can share them without an import
// cycle); re-exported here, where they used to live.
export { MAX_EVENT_IMAGE_BYTES, readCappedBytes, sniffImageType };

const EDIT_LOCKED_MESSAGE = "This event can't be edited while it's pending review or published.";

/**
 * The uploaded image's own bytes: at most MAX_EVENT_IMAGE_BYTES (413
 * otherwise), a JPEG, PNG or WebP by those bytes (400 otherwise). Not
 * exported: it must be re-encoded before it's stored.
 */
async function readUploadedImage(req: Request): Promise<Uint8Array> {
  const tooLarge = () =>
    new HttpError(413, "That image is too large.", { image: "Use an image under 2 MB." });
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_EVENT_IMAGE_BYTES) throw tooLarge();
  // Read as a stream and stop at the cap, so a request with no Content-Length
  // (chunked) can't make the server buffer an arbitrarily large body first.
  const bytes = await readCappedBytes(req, MAX_EVENT_IMAGE_BYTES);
  if (!bytes) throw tooLarge();

  if (!sniffImageType(bytes)) {
    throw new HttpError(400, "That file isn't a supported image.", { image: "Upload a JPEG, PNG or WebP image." });
  }
  return bytes;
}

/**
 * The uploaded image, ready to store: checked (readUploadedImage), then
 * re-encoded server-side by encodeEventImage (lib/server/event-image.ts):
 * EXIF orientation applied, and no metadata (EXIF, GPS, camera, ICC, XMP)
 * kept. The upload itself is never returned, so it can't be stored as sent.
 * For the extra photos (event-extra-photos.ts), which have no sized copies.
 */
export async function readEventImage(req: Request): Promise<EncodedEventImage> {
  return encodeEventImage(await readUploadedImage(req));
}

/**
 * readEventImage for an event's main photo (the organiser's upload and the
 * admin's, admin-authoring.ts): the same, plus its sized copies (`sizes`; none
 * if they couldn't be made), for attachEventImageSizes once it's written.
 */
export async function readEventImageWithSizes(req: Request): Promise<EncodedEventImageUpload> {
  return encodeEventImageUpload(await readUploadedImage(req));
}

/**
 * PUT /api/events/[eventId]/image[?fx=&fy=] — raw image bytes, stored only as
 * readEventImageWithSizes re-encodes them (no metadata); only while the event is a
 * draft or rejected. `fx` / `fy` (whole percentages 0..100, both or
 * neither; 400 otherwise) set the photo's focus point; none means no focus, so
 * replacing a photo resets it. EVENT_IMAGE_UPLOAD_RATE_LIMIT uploads a day per
 * organiser account (429 with Retry-After, before the body is read: each
 * upload is up to two full-resolution encodes, then the decode and four small
 * encodes of its sized copies, in the shared decode slots).
 */
export const putEventImage: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const organiser = await requireApprovedOrganiser(db, caller);
  const event = await requireOwnEvent(db, organiser.organiserId, eventId);
  if (event.status !== "draft" && event.status !== "rejected") {
    throw new HttpError(409, EDIT_LOCKED_MESSAGE);
  }

  const focus = parseFocusQuery(req.url);

  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'event_image_uploads', $2, $3::interval) as allowed`,
    [caller.userId, EVENT_IMAGE_UPLOAD_RATE_LIMIT.hits, EVENT_IMAGE_UPLOAD_RATE_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests(
      "You've uploaded a lot of event photos today. Try again tomorrow.",
      windowSeconds(EVENT_IMAGE_UPLOAD_RATE_LIMIT.window),
    );
  }

  const { bytes, contentType, sizes } = await readEventImageWithSizes(req);

  // Ownership and "still a draft/rejected" are re-checked inside the write
  // itself (with the event row locked), not just before the body was read:
  // otherwise a slow upload could land after the event was submitted and
  // approved, putting an unreviewed image on a published event. The event row
  // is locked for no key update before the image row, the order every image
  // writer uses: the event_images_touch_event trigger then bumps the event's
  // updated_at (20261023000100_review_hardening.sql), so an admin editing the
  // event sees a new version.
  const written = await db.query(
    `insert into public.event_images (event_id, content_type, data, focus_x, focus_y)
     select e.id, $2::text, $3::bytea, $5::smallint, $6::smallint
       from public.events e
      where e.id = $1 and e.organiser_id = $4 and e.status in ('draft', 'rejected')
        for no key update of e
     on conflict (event_id) do update set content_type = excluded.content_type,
       data = excluded.data, focus_x = excluded.focus_x, focus_y = excluded.focus_y, updated_at = now()
     returning event_id`,
    [eventId, contentType, bytes, organiser.organiserId, focus?.x ?? null, focus?.y ?? null],
  );
  if (written.length === 0) throw new HttpError(409, EDIT_LOCKED_MESSAGE);
  // Its sized copies, in a statement of their own (attachEventImageSizes: only while these bytes are still the
  // photo). Until they're written, or if they never are, the photo is served as stored at every size.
  await attachEventImageSizes(db, eventId, bytes, sizes);
  return okPrivate(await requireEvent(db, eventId));
};

/**
 * PATCH /api/events/[eventId]/image — `{ "focus"?: { "x", "y" } | null,
 * "bannerFit"?: "crop" | "whole" }` (at least one; parseImageDisplayBody):
 * moves (or clears) the focus point and/or sets how the home banner shows the
 * saved photo, in one write, without touching its bytes or version. An absent
 * key keeps the stored value. Draft or rejected events only (409: on a
 * published event only an admin may change either), and only with a photo (409).
 */
export const patchEventImageFocus: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const organiser = await requireApprovedOrganiser(db, caller);
  const event = await requireOwnEvent(db, organiser.organiserId, eventId);
  const display = parseImageDisplayBody(await readJson(req));
  if (event.status !== "draft" && event.status !== "rejected") {
    throw new HttpError(409, EDIT_LOCKED_MESSAGE);
  }
  // The event row first (for no key update), then the image: see putEventImage.
  // Focus and fit change together or not at all (one statement).
  const updated = await db.query(
    `with e as (
       select e.id from public.events e
        where e.id = $1 and e.organiser_id = $2 and e.status in ('draft', 'rejected')
          for no key update
     )
     update public.event_images i
        set focus_x = case when $3::boolean then $4::smallint else i.focus_x end,
            focus_y = case when $3::boolean then $5::smallint else i.focus_y end,
            banner_fit = coalesce($6::text, i.banner_fit)
       from e
      where i.event_id = e.id
      returning i.event_id`,
    [eventId, organiser.organiserId, display.setFocus, display.focus?.x ?? null, display.focus?.y ?? null, display.bannerFit],
  );
  if (updated.length === 0) {
    const current = await requireEvent(db, eventId);
    if (current.status !== "draft" && current.status !== "rejected") throw new HttpError(409, EDIT_LOCKED_MESSAGE);
    throw new HttpError(409, "Add a photo first.");
  }
  return okPrivate(await requireEvent(db, eventId));
};

/** DELETE /api/events/[eventId]/image */
export const deleteEventImage: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const organiser = await requireApprovedOrganiser(db, caller);
  const event = await requireOwnEvent(db, organiser.organiserId, eventId);
  if (event.status !== "draft" && event.status !== "rejected") {
    throw new HttpError(409, EDIT_LOCKED_MESSAGE);
  }
  // The event row first (for no key update), then the image: see putEventImage.
  const deleted = await db.query(
    `with e as (
       select e.id from public.events e
        where e.id = $1 and e.organiser_id = $2 and e.status in ('draft', 'rejected')
          for no key update
     )
     delete from public.event_images i using e
      where i.event_id = e.id
      returning i.event_id`,
    [eventId, organiser.organiserId],
  );
  // Nothing deleted is fine (no image), unless the event was locked meanwhile.
  if (deleted.length === 0) {
    const current = await requireEvent(db, eventId);
    if (current.status !== "draft" && current.status !== "rejected") throw new HttpError(409, EDIT_LOCKED_MESSAGE);
  }
  return okPrivate(await requireEvent(db, eventId));
};

/**
 * A published event's image at its current version (`?v=` as EVENT_SELECT's
 * image_url gives it): the CDN may share it, for an hour, so a takedown
 * (unpublish) or a replaced image stops being served within about an hour
 * without a manual purge. Not `immutable`, for the same reason.
 *
 * `max-age` equals `s-maxage` on purpose. A browser counts the CDN copy's
 * `Age` against `max-age` (RFC 9111 §4.2.3), so with a shorter `max-age` a
 * copy that sat at the CDN longer than that would arrive already stale and
 * be re-requested on every view. Equal, a copy is never stale on arrival and
 * the whole chain (CDN plus browser) still ends an hour after the function
 * answered. A CDN that dropped `Age` would stretch that to two hours at most.
 * Revalidation is cheap either way: the ETag gets a 304 without the bytes.
 *
 * Also a sized URL's (`&w=`) while its copy doesn't exist yet and the photo
 * itself stands in: an hour, so the copy replaces it soon after it's made.
 */
export const EVENT_IMAGE_CACHE = "public, max-age=3600, s-maxage=3600";
/** A 304 for a copy the browser already holds under another `v`: the browser's only, never shared. */
export const EVENT_IMAGE_UNVERSIONED_CACHE = "private, max-age=3600";
/** The redirect from another `v`, or none, to the current one: never cached itself (the version moves). */
export const EVENT_IMAGE_REDIRECT_CACHE = "no-store";

/**
 * A published event's sized copy (`&w=`) at the photo's current version: a
 * day in the browser and an hour at the CDN. The copy at a URL never changes
 * (a new photo is a new version, so a new URL), so a day saves repeat views
 * the download; it isn't longer, nor `immutable`, so that a takedown
 * (unpublish, an admin's replacement) ends everywhere within a day: new
 * visitors stop getting it from the CDN within about an hour, as the photo
 * itself, and a browser that already has it within a day. After the day the
 * browser revalidates with the ETag and gets a 304 (no bytes) while the copy
 * is still public. `Age` can't make it arrive stale (an hour at most of a
 * day).
 */
export const EVENT_IMAGE_SIZED_CACHE = "public, max-age=86400, s-maxage=3600";

/**
 * A published event's photo standing in at a sized URL (`&w=`) only for now:
 * its copies are still to be made (the on-demand queue was full, or they
 * couldn't be saved). Half a minute at the CDN and none in the browser, so
 * the full-size photo isn't what that URL answers with for an hour once the
 * copy exists. A photo that can't have copies at all (animated) stands in
 * with EVENT_IMAGE_CACHE, as it always will.
 */
export const EVENT_IMAGE_STAND_IN_CACHE = "public, max-age=0, s-maxage=30";

function imageEtag(version: string, width?: number): string {
  return width === undefined ? `"${version}"` : `"${version}-w${width}"`;
}

/**
 * Who may read a photo of an event that isn't published: its organiser or an
 * admin. The same 404 whether the event doesn't exist or you just aren't
 * allowed to see it: an anonymous caller mustn't learn that an unpublished
 * image exists. Shared with the extra photos (event-extra-photos.ts).
 */
export async function requireUnpublishedImageAccess(
  req: Request,
  { db, verifyAccessToken }: Pick<Deps, "db" | "verifyAccessToken">,
  organiserId: string,
): Promise<void> {
  let caller;
  try {
    caller = await requireCaller(req, verifyAccessToken);
  } catch (err) {
    if (err instanceof HttpError && err.statusCode === 401) throw new HttpError(404, "Image not found.");
    throw err;
  }
  const organiser = caller.isAdmin ? undefined : await findOrganiserByOwner(db, caller.userId);
  if (!caller.isAdmin && organiser?.organiserId !== organiserId) throw new HttpError(404, "Image not found.");
}

/**
 * GET /api/events/[eventId]/image?v=[&w=] — public for published events, shared
 * at the CDN at its current version (EVENT_IMAGE_CACHE); any other `v`, or
 * none (an old link), is a 307 there (`w` kept), without reading the bytes, so every
 * photo served to the public is one the CDN can keep. For anything
 * else only the owning organiser or an admin may read it, via a bearer
 * token, and it's never cached. ETag (the version) and Last-Modified; a
 * matching If-None-Match (a list, weak tags and `*` included) gets a 304
 * with the same headers, after the same access check, and the bytes aren't
 * even read.
 *
 * `w` (one of EVENT_PHOTO_WIDTHS, written as a plain number; 400 otherwise):
 * the photo's WebP copy that wide (lib/event-photo-sizes.ts;
 * private.event_image_sizes), under exactly the same access rule, with its
 * own ETag (`"<version>-w<width>"`) and, at the current version,
 * EVENT_IMAGE_SIZED_CACHE. A copy that doesn't exist for the photo's current
 * version (a photo stored before copies were made, or replaced by a writer
 * that doesn't make them; a copy made for a photo since replaced is never
 * served) is made on that first request, from the photo, with the other
 * widths, and stored (makeEventImageSizeOnDemand), so phones never download
 * the full-size photo and the owner's backfill isn't needed for it. Only
 * where no copy can be made (an animated photo, one that doesn't decode, or
 * the on-demand queue full right now) does the photo itself stand in, as the
 * plain URL serves it (its type, its ETag, EVENT_IMAGE_CACHE at the current
 * version), so a sized URL always works. When the copy is only not there
 * yet (the queue full, or the copies couldn't be saved a moment ago) the
 * stand-in is cached for seconds, EVENT_IMAGE_STAND_IN_CACHE, not the hour.
 */
export const getEventImage: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  if (!isUuid(eventId)) throw new HttpError(404, "Image not found.");
  const params = new URL(req.url).searchParams;
  const widthParam = params.get("w");
  const width = widthParam === null ? null : parseEventPhotoWidth(widthParam);
  if (widthParam !== null && width === null) {
    throw new HttpError(400, "Unknown image size.", { w: `Use one of ${EVENT_PHOTO_WIDTHS.join(", ")}.` });
  }
  // The bytes are only read when the client doesn't already have this
  // version: `*`, or any listed ETag at it (lib/server/if-none-match.ts). A
  // sized URL's answer is the copy (its own ETag) or the photo standing in
  // (the photo's), so both are claimed.
  const claimed = claimedVersions(req);
  const claimedSized = width === null ? { versions: [] as string[] } : claimedVersions(req, `-w${width}`);
  const asked = params.get("v");
  const [row] = await db.query<{
    content_type: string;
    data: Uint8Array | null;
    status: string;
    organiser_id: string;
    version: string;
    sized: boolean;
  }>(
    `select i.content_type, e.status::text as status, e.organiser_id, v.version, s.event_id is not null as sized,
            case when $2::boolean
                   or (s.event_id is null and v.version = any($3::text[]))
                   or (s.event_id is not null and v.version = any($5::text[]))
                   or (e.status = 'published' and v.version is distinct from $6::text)
                 then null
                 else coalesce(s.data, i.data) end as data
       from public.event_images i
       join public.events e on e.id = i.event_id
      cross join lateral (select floor(extract(epoch from i.updated_at))::bigint::text as version) v
       left join private.event_image_sizes s
         on s.event_id = i.event_id and s.width = $4::smallint and s.source_updated_at = i.updated_at
      where i.event_id = $1`,
    [eventId, claimed.any, claimed.versions, width, claimedSized.versions, asked],
  );
  if (!row) throw new HttpError(404, "Image not found.");

  const published = row.status === "published";
  if (!published) {
    await requireUnpublishedImageAccess(req, { db, verifyAccessToken }, row.organiser_id);
  }

  // A sized URL whose copy doesn't exist yet (and whose bytes are wanted: not a 304, not a redirect): made now
  // from the photo just read, and stored, so this is the only request that pays for it. After the access
  // check above, so only someone who may read the photo can have its copies made.
  let made: Buffer | null = null;
  // The photo stands in for a copy that's still to come: not to be cached at this URL for long.
  let standInForNow = false;
  if (width !== null && !row.sized && row.data !== null) {
    const onDemand = await makeEventImageSizeOnDemand(db, eventId, row.version, new Uint8Array(row.data), width);
    made = onDemand.bytes;
    standInForNow = onDemand.bytes === null && onDemand.later;
  }
  const sized = width !== null && (row.sized || made !== null);
  const currentVersion = asked === row.version;
  // The browser already holds what this URL answers with (the copy, or the photo standing in for it).
  const held = claimed.any || (sized ? claimedSized : claimed).versions.includes(row.version);
  if (published && !currentVersion && !held) {
    params.set("v", row.version);
    return new Response(null, {
      status: 307,
      // Relative, so it stays on whichever address the browser used; `w` is kept.
      headers: { location: `/api/events/${encodeURIComponent(eventId)}/image?${params}`, "cache-control": EVENT_IMAGE_REDIRECT_CACHE },
    });
  }
  const headers = {
    "content-type": sized ? "image/webp" : row.content_type,
    "x-content-type-options": "nosniff",
    "cache-control": !published
      ? "private, no-store"
      : !currentVersion
        ? EVENT_IMAGE_UNVERSIONED_CACHE
        : sized
          ? EVENT_IMAGE_SIZED_CACHE
          : standInForNow
            ? EVENT_IMAGE_STAND_IN_CACHE
            : EVENT_IMAGE_CACHE,
    etag: imageEtag(row.version, sized ? width : undefined),
    "last-modified": new Date(Number(row.version) * 1000).toUTCString(),
  };
  if (row.data === null) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(made ?? row.data), { status: 200, headers });
};
