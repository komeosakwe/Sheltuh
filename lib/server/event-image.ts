import sharp from "sharp";
import { EVENT_PHOTO_WIDTHS, type EventPhotoWidth } from "../event-photo-sizes";
import { inEncodeSlot, loaderFormat, MAX_AVATAR_INPUT_PIXELS } from "./avatar";
import { HttpError } from "./http";
import { MAX_EVENT_IMAGE_BYTES, type ImageType } from "./image-upload";
import { slotLimiter } from "./slots";

/**
 * Event photos (docs/architecture/tables.md, "event_images"). Like member photos and
 * organiser logos (avatar.ts), the upload is never stored as sent: it's
 * decoded once and re-encoded server-side, so the stored photo carries no
 * EXIF (camera, serial number, GPS location, capture time), ICC profile, XMP
 * or IPTC, whatever the browser did first (lib/image.ts passes a small enough
 * file through untouched, and an API client needn't use it at all). sharp
 * writes no metadata unless asked to, and nothing here asks. The EXIF
 * orientation is applied to the pixels first (the tag itself isn't kept), so
 * a phone photo isn't stored sideways.
 *
 * Unlike an avatar the photo isn't cropped or resized: it keeps its size and,
 * where it fits, its format (a JPEG stays a JPEG, a PNG a PNG, transparency
 * included). The same decode slots (AVATAR_ENCODE_CONCURRENCY), the same
 * loader check against polyglots, and the same 24-megapixel limit, refused
 * from the header (first frame only).
 */

/** Largest decoded photo accepted, in pixels: the member photo's limit (a decompression bomb is refused from the header). */
export const MAX_EVENT_IMAGE_INPUT_PIXELS = MAX_AVATAR_INPUT_PIXELS;

/** JPEG quality on re-encode: the browser's own downsizer's (lib/image.ts, 0.85). */
export const EVENT_IMAGE_JPEG_QUALITY = 85;
/** WebP quality on re-encode: the member photo's. */
export const EVENT_IMAGE_WEBP_QUALITY = 82;

/**
 * The longest one encode (decode included) may run, in seconds, before sharp
 * stops it (a 400, like any file that doesn't decode): one pathological file
 * can't hold a shared decode slot for long. A legitimate photo of up to 24
 * megapixels takes a few seconds at most. An upload may run two (its own
 * format, then WebP), each with its own limit, then its sized copies (one
 * decode of the stored photo at most 1920 px wide, then four small encodes
 * one after another), each with the same limit (encodeSizes).
 */
export const EVENT_IMAGE_ENCODE_TIMEOUT_SECONDS = 10;

/**
 * Event photo uploads per organiser account per window (each one is up to two
 * full-resolution encodes, then one decode of the stored photo and four
 * small encodes for its sized copies, all in one of the shared decode
 * slots). Bucket
 * `event_image_uploads`. The organiser's PUT only; an admin's isn't limited.
 */
export const EVENT_IMAGE_UPLOAD_RATE_LIMIT = { hits: 50, window: "24 hours" } as const;

export interface EncodedEventImage {
  bytes: Buffer;
  contentType: ImageType;
}

type Format = "jpeg" | "png" | "webp";

const notAnImage = () =>
  new HttpError(400, "That file isn't a supported image.", { image: "Upload a JPEG, PNG or WebP image." });

/**
 * Re-encodes an event photo (already read and sniffed by event-images.ts),
 * with no metadata, in its own format; if that comes out over
 * MAX_EVENT_IMAGE_BYTES (a re-encode can be bigger than a tightly optimised
 * upload), as WebP, which keeps any transparency; if that's over too, 413.
 * A file that doesn't decode (truncated, corrupt, another loader, over the
 * pixel limit, or over EVENT_IMAGE_ENCODE_TIMEOUT_SECONDS) is a 400 on
 * `image`; a full decode queue a 503.
 */
export function encodeEventImage(input: Uint8Array): Promise<EncodedEventImage> {
  return inEncodeSlot(() => encodeOriginal(input));
}

async function encodeOriginal(input: Uint8Array): Promise<EncodedEventImage> {
  const format = await loaderFormat(input);
  if (!format) throw notAnImage();
  const encode = (as: Format): Promise<Buffer> => {
    const pipeline = sharp(input, { limitInputPixels: MAX_EVENT_IMAGE_INPUT_PIXELS, failOn: "error", pages: 1 })
      // Applies the EXIF orientation to the pixels (the tag itself isn't kept).
      .rotate()
      // Into sRGB, so the photo looks right without its embedded ICC profile.
      .toColourspace("srgb")
      // Stops a pathological file holding a shared decode slot (rejects: the 400 below).
      .timeout({ seconds: EVENT_IMAGE_ENCODE_TIMEOUT_SECONDS });
    // No keepMetadata/withMetadata/keepExif/keepIccProfile/keepXmp: nothing is written but pixels.
    const encoded =
      as === "jpeg"
        ? pipeline.jpeg({ quality: EVENT_IMAGE_JPEG_QUALITY })
        : as === "png"
          ? pipeline.png()
          : pipeline.webp({ quality: EVENT_IMAGE_WEBP_QUALITY, effort: 4 });
    return encoded.toBuffer().catch(() => {
      throw notAnImage();
    });
  };

  const same = await encode(format);
  if (same.length <= MAX_EVENT_IMAGE_BYTES) return { bytes: same, contentType: `image/${format}` };
  if (format !== "webp") {
    const webp = await encode("webp");
    if (webp.length <= MAX_EVENT_IMAGE_BYTES) return { bytes: webp, contentType: "image/webp" };
  }
  throw new HttpError(413, "That image is too large.", { image: "Use a smaller image." });
}

// ---------------------------------------------------------------------------
// Sizes (docs/architecture/event-photo-sizes.md)
// ---------------------------------------------------------------------------

/** WebP quality of the sized copies: a little under the stored photo's, as they're shown at or below their size. */
export const EVENT_IMAGE_SIZE_WEBP_QUALITY = 80;

/** Mirrors private.event_image_sizes' check constraint: a copy is never bigger than a stored photo may be. */
export const MAX_EVENT_IMAGE_SIZE_BYTES = MAX_EVENT_IMAGE_BYTES;

/**
 * A copy is at most this many times as tall as its width (fit inside the
 * box, keeping the photo's shape): a very tall image (a long poster, a
 * screenshot) is scaled down further rather than making a copy of many
 * megapixels. 2 already covers a 9:16 phone poster at the full width.
 */
export const EVENT_IMAGE_SIZE_MAX_ASPECT = 2;

/** One sized copy of an event photo: a WebP at most `width` pixels wide (narrower only when the photo is). */
export interface EventImageSize {
  width: EventPhotoWidth;
  bytes: Buffer;
}

/** The stored photo and its sized copies, as an upload is written. */
export interface EncodedEventImageUpload extends EncodedEventImage {
  /** Every EVENT_PHOTO_WIDTHS copy, or none when they couldn't be made (the photo is then served as stored). */
  sizes: EventImageSize[];
}

/**
 * The sized copies of a stored event photo (already re-encoded, or one stored
 * before re-encoding: the EXIF orientation is applied either way), one per
 * EVENT_PHOTO_WIDTHS: WebP, scaled down to fit inside `width` × `width` ×
 * EVENT_IMAGE_SIZE_MAX_ASPECT keeping its shape (never enlarged: a photo
 * smaller than the box is that copy at its own size), sRGB, transparency
 * kept, no metadata. Decoded once (first frame, the upload's pixel limit and
 * timeout), at most the widest copy's box; each copy is scaled from that, one
 * at a time (four at once would hold four libvips pipelines in one decode
 * slot). Rejects (an HttpError 400, as for an upload that doesn't
 * decode) when the photo doesn't decode or a copy comes out over
 * MAX_EVENT_IMAGE_SIZE_BYTES. Not in a decode slot: callers hold one.
 */
async function encodeSizes(stored: Uint8Array): Promise<EventImageSize[]> {
  if (!(await loaderFormat(stored))) throw notAnImage();
  const widest = EVENT_PHOTO_WIDTHS[EVENT_PHOTO_WIDTHS.length - 1];
  const box = (width: number) => ({ width, height: width * EVENT_IMAGE_SIZE_MAX_ASPECT, fit: "inside" as const, withoutEnlargement: true });
  const base = await sharp(stored, { limitInputPixels: MAX_EVENT_IMAGE_INPUT_PIXELS, failOn: "error", pages: 1 })
    .rotate()
    .toColourspace("srgb")
    .resize(box(widest))
    .timeout({ seconds: EVENT_IMAGE_ENCODE_TIMEOUT_SECONDS })
    .raw()
    .toBuffer({ resolveWithObject: true })
    .catch(() => {
      throw notAnImage();
    });
  const { width, height, channels } = base.info;
  const raw = { width, height, channels: channels as 1 | 2 | 3 | 4 };
  // One copy at a time, each awaited before the next starts, so a failure never leaves one still running
  // when the caller's decode slot is handed on.
  const sizes: EventImageSize[] = [];
  for (const target of EVENT_PHOTO_WIDTHS) {
    const bytes = await sharp(base.data, { raw })
      .resize(box(target))
      .timeout({ seconds: EVENT_IMAGE_ENCODE_TIMEOUT_SECONDS })
      // No keepMetadata/withMetadata: nothing is written but pixels.
      .webp({ quality: EVENT_IMAGE_SIZE_WEBP_QUALITY, effort: 4 })
      .toBuffer()
      .catch(() => {
        throw notAnImage();
      });
    if (bytes.length > MAX_EVENT_IMAGE_SIZE_BYTES) throw notAnImage();
    sizes.push({ width: target, bytes });
  }
  return sizes;
}

/**
 * The sized copies of a stored event photo (encodeSizes), in a decode slot of
 * their own: for the owner's backfill (scripts/event-image-sizes-backfill.ts).
 */
export function encodeEventImageSizes(stored: Uint8Array): Promise<EventImageSize[]> {
  return inEncodeSlot(() => encodeSizes(stored));
}

/**
 * An upload, as it's stored (encodeEventImage) plus its sized copies, made
 * from the stored photo in the same decode slot. The copies are best effort:
 * the photo is served as stored wherever a copy is missing, so if they can't
 * be made (which a photo that has just re-encoded shouldn't hit) the upload
 * still succeeds without them, a warning is logged (no image data, no ids),
 * and the owner's backfill makes them later.
 */
export function encodeEventImageUpload(input: Uint8Array): Promise<EncodedEventImageUpload> {
  return inEncodeSlot(async () => {
    const original = await encodeOriginal(input);
    let sizes: EventImageSize[] = [];
    try {
      sizes = await encodeSizes(original.bytes);
    } catch {
      console.warn("event photo: the sized copies couldn't be made; the photo is served as stored until the backfill runs");
    }
    return { ...original, sizes };
  });
}

// ---------------------------------------------------------------------------
// Sizes made on demand (docs/architecture/event-photo-sizes.md)
// ---------------------------------------------------------------------------

/**
 * Sized copies made at once per server instance for photos that have none
 * yet (GET /api/events/{id}/image?w=, the first time a copy is asked for),
 * and how many more may wait. Slots of their own, apart from the uploads'
 * (AVATAR_ENCODE_CONCURRENCY): a page of photos without copies can't make an
 * organiser's upload wait or fail. Past the queue nothing fails either: the
 * photo itself is served, as before copies were made on demand.
 */
export const EVENT_IMAGE_ON_DEMAND_CONCURRENCY = { running: 2, waiting: 6 } as const;

const inOnDemandSlot = slotLimiter(EVENT_IMAGE_ON_DEMAND_CONCURRENCY, "Busy.");

/** A PNG's signature, then its chunks: length (4, big-endian), type (4), data, CRC (4). */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** An APNG: an `acTL` chunk before the first `IDAT` (sharp reports one page for it). */
function isAnimatedPng(bytes: Uint8Array): boolean {
  if (!PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = PNG_SIGNATURE.length; at + 8 <= bytes.length; ) {
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (type === "acTL") return true;
    if (type === "IDAT" || type === "IEND") return false;
    at += 12 + view.getUint32(at);
  }
  return false;
}

/**
 * Whether a stored photo is animated (an animated WebP, by sharp's page
 * count, or an APNG): only a photo stored before uploads were re-encoded can
 * be. It's left without copies, as the owner's backfill leaves it
 * (scripts/event-image-sizes-backfill.ts): a copy is the first frame only.
 */
export async function isAnimatedEventImage(stored: Uint8Array): Promise<boolean> {
  if (isAnimatedPng(stored)) return true;
  const pages = await sharp(stored)
    .metadata()
    .then((m) => m.pages ?? 1, () => 1);
  return pages > 1;
}

/**
 * The sized copies of a stored photo that has none yet, for the read that
 * asked for one (handlers/event-images.ts): encodeSizes, exactly what an
 * upload's copies are made with (the same loader check, pixel limit, timeout
 * and output), in a slot of EVENT_IMAGE_ON_DEMAND_CONCURRENCY. Null when
 * there's nothing to serve but the photo itself: it's animated, or doesn't
 * decode, or (`busy`) every slot and the queue are taken right now.
 */
export async function encodeEventImageSizesOnDemand(stored: Uint8Array): Promise<{ sizes: EventImageSize[] } | { sizes: null; busy: boolean }> {
  try {
    return await inOnDemandSlot(async () => {
      if (await isAnimatedEventImage(stored)) return { sizes: null, busy: false };
      return { sizes: await encodeSizes(stored) };
    });
  } catch (err) {
    return { sizes: null, busy: err instanceof HttpError && err.statusCode === 503 };
  }
}
