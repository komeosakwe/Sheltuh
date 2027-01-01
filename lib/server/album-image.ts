import { createHash } from "node:crypto";
import sharp from "sharp";
import { EVENT_ALBUM_FULL_SIDE, EVENT_ALBUM_THUMB_SIDE } from "@/lib/event-album-rules";
import { loaderFormat, MAX_AVATAR_INPUT_PIXELS, webpWithin, type RawPixels } from "./avatar";
import { HttpError } from "./http";
import { sniffImageType } from "./image-upload";
import { slotLimiter } from "./slots";

/**
 * The event album's photos (docs/architecture.md, "Event album"), re-encoded
 * on the server from what a member uploaded, which is never kept (D9: no
 * originals). The same decoder rules as member photos (avatar.ts): JPEG, PNG
 * or WebP by the file's own bytes, libvips' own loader confirmed from the
 * header (loaderFormat), the first frame, at most 24 megapixels, EXIF
 * orientation applied to the pixels. Refused besides: HEIC, GIF and animated
 * images (APNG, animated WebP), each with its own message, and anything that
 * takes longer than ALBUM_PROCESS_TIMEOUT_SECONDS a step to decode or encode.
 *
 * The upload becomes raw sRGB pixels (transparency flattened onto white)
 * fitted inside EVENT_ALBUM_FULL_SIDE, never enlarged; from those, full.jpg
 * (at most ALBUM_FULL_MAX_BYTES, quality stepping down) and thumb.webp
 * (fitted inside EVENT_ALBUM_THUMB_SIDE, at most ALBUM_THUMB_MAX_BYTES). No
 * metadata at all is written (no EXIF, GPS, camera, ICC or XMP): sharp writes
 * only pixels unless asked.
 *
 * Its own processing slots (ALBUM_ENCODE_CONCURRENCY): the album's bursts
 * don't queue behind profile photos', or the reverse.
 */

/** Photos processed at once per server instance, and how many more may wait (then 503). */
export const ALBUM_ENCODE_CONCURRENCY = { running: 2, waiting: 8 } as const;
/** Each decode or encode step is stopped after this long (an image bomb, or a pathological file): a 400. */
export const ALBUM_PROCESS_TIMEOUT_SECONDS = 10;
/** full.jpg's bound; a 2048 px photo at quality 82 is usually 0.4–1 MB. */
export const ALBUM_FULL_MAX_BYTES = 1536 * 1024;
/** thumb.webp's bound. */
export const ALBUM_THUMB_MAX_BYTES = 64 * 1024;

const FULL_QUALITIES = [82, 74, 64, 52] as const;
const THUMB_QUALITIES = [78, 66, 52, 40] as const;

export const inAlbumSlot = slotLimiter(ALBUM_ENCODE_CONCURRENCY, "Lots of photos are being added right now. Try again in a minute.");

export interface EncodedAlbumPhoto {
  /** full.jpg */
  full: Buffer;
  /** thumb.webp */
  thumb: Buffer;
  /** full.jpg's size in pixels. */
  width: number;
  height: number;
  /** SHA-256 of full.jpg: the same upload again encodes the same, so it's the album's duplicate check. */
  sha256: Buffer;
}

/** Why an upload was refused (HttpError 400, fieldErrors.photo). */
export const ALBUM_IMAGE_MESSAGES = {
  unsupported: "That file isn't a photo we can use. Add a JPEG, PNG or WebP photo.",
  heic: "HEIC photos need converting first. Add it again from the app, or as a JPEG.",
  gif: "GIFs can't be added. Add a photo.",
  animated: "Moving images can't be added. Add a photo.",
} as const;

export function albumImageRefused(message: string): HttpError {
  return new HttpError(400, message, { photo: message }, { code: "unsupported_photo" });
}

/** An ISO-BMFF image (HEIC, HEIF, AVIF): "ftyp" at offset 4. */
function isHeifFamily(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString("latin1") === "ftyp";
}

function isGif(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 6)).toString("latin1");
  return head === "GIF87a" || head === "GIF89a";
}

/** A PNG with an animation control chunk (acTL) before its image data: an APNG. */
export function isAnimatedPng(bytes: Uint8Array): boolean {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 8; i + 8 <= buf.length; ) {
    const length = buf.readUInt32BE(i);
    const type = buf.toString("latin1", i + 4, i + 8);
    if (type === "acTL") return true;
    if (type === "IDAT" || type === "IEND") return false;
    i += 12 + length;
  }
  return false;
}

/** A WebP with an ANIM chunk, or VP8X's animation flag: animated. */
export function isAnimatedWebp(bytes: Uint8Array): boolean {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 12; i + 8 <= buf.length; ) {
    const type = buf.toString("latin1", i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    if (type === "ANIM" || type === "ANMF") return true;
    if (type === "VP8X" && i + 8 < buf.length && (buf[i + 8] & 0x02) !== 0) return true;
    i += 8 + size + (size & 1);
  }
  return false;
}

/** The bytes' type, or the 400 for anything the album doesn't take. */
function checkUpload(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" {
  const type = sniffImageType(bytes);
  if (!type) {
    if (isHeifFamily(bytes)) throw albumImageRefused(ALBUM_IMAGE_MESSAGES.heic);
    if (isGif(bytes)) throw albumImageRefused(ALBUM_IMAGE_MESSAGES.gif);
    throw albumImageRefused(ALBUM_IMAGE_MESSAGES.unsupported);
  }
  if ((type === "image/png" && isAnimatedPng(bytes)) || (type === "image/webp" && isAnimatedWebp(bytes))) {
    throw albumImageRefused(ALBUM_IMAGE_MESSAGES.animated);
  }
  return type;
}

/** `pixels` as a JPEG of at most `maxBytes`: each quality in turn, then scaled down a fifth at a time at the lowest. */
async function jpegWithin(pixels: RawPixels, maxBytes: number): Promise<{ data: Buffer; width: number; height: number }> {
  const raw = { raw: { width: pixels.width, height: pixels.height, channels: pixels.channels } };
  let width = pixels.width;
  let height = pixels.height;
  const encode = async (quality: number) => {
    const { data, info } = await sharp(pixels.data, raw)
      .timeout({ seconds: ALBUM_PROCESS_TIMEOUT_SECONDS })
      .resize(width, height, { fit: "inside" })
      .jpeg({ quality, chromaSubsampling: "4:2:0" })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  };
  for (const quality of FULL_QUALITIES) {
    const out = await encode(quality);
    if (out.data.length <= maxBytes) return out;
  }
  // Bounded: each step has 64% of the pixels.
  for (;;) {
    width = Math.max(1, Math.floor(width * 0.8));
    height = Math.max(1, Math.floor(height * 0.8));
    const out = await encode(FULL_QUALITIES[FULL_QUALITIES.length - 1]);
    if (out.data.length <= maxBytes) return out;
  }
}

/**
 * Re-encodes an upload for the album (see above), in one of the album's
 * slots (503 when the queue is full). 400 (`unsupported_photo`,
 * fieldErrors.photo) for anything refused, including a file that doesn't
 * decode or takes too long.
 */
export async function encodeAlbumPhoto(input: Uint8Array): Promise<EncodedAlbumPhoto> {
  checkUpload(input);
  return inAlbumSlot(async () => {
    const refused = () => albumImageRefused(ALBUM_IMAGE_MESSAGES.unsupported);
    if (!(await loaderFormat(input))) throw refused();
    const meta = await sharp(input, { failOn: "error" })
      .metadata()
      .catch(() => {
        throw refused();
      });
    if ((meta.pages ?? 1) > 1) throw albumImageRefused(ALBUM_IMAGE_MESSAGES.animated);

    const decoded = await sharp(input, { limitInputPixels: MAX_AVATAR_INPUT_PIXELS, failOn: "error", pages: 1 })
      .timeout({ seconds: ALBUM_PROCESS_TIMEOUT_SECONDS })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize(EVENT_ALBUM_FULL_SIDE, EVENT_ALBUM_FULL_SIDE, { fit: "inside", withoutEnlargement: true })
      // Into sRGB, so it looks right without an embedded ICC profile.
      .toColourspace("srgb")
      // Raw pixels: nothing of the upload but them goes any further.
      .raw()
      .toBuffer({ resolveWithObject: true })
      .catch(() => {
        throw refused();
      });
    const pixels: RawPixels = {
      data: decoded.data,
      width: decoded.info.width,
      height: decoded.info.height,
      channels: decoded.info.channels,
    };
    const full = await jpegWithin(pixels, ALBUM_FULL_MAX_BYTES).catch(() => {
      throw refused();
    });
    const small = await sharp(pixels.data, { raw: { width: pixels.width, height: pixels.height, channels: pixels.channels } })
      .timeout({ seconds: ALBUM_PROCESS_TIMEOUT_SECONDS })
      .resize(EVENT_ALBUM_THUMB_SIDE, EVENT_ALBUM_THUMB_SIDE, { fit: "inside", withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true })
      .catch(() => {
        throw refused();
      });
    const thumb = await webpWithin(
      { data: small.data, width: small.info.width, height: small.info.height, channels: small.info.channels },
      ALBUM_THUMB_MAX_BYTES,
      THUMB_QUALITIES,
    ).catch(() => {
      throw refused();
    });
    return {
      full: full.data,
      thumb: thumb.data,
      width: full.width,
      height: full.height,
      sha256: createHash("sha256").update(full.data).digest(),
    };
  });
}

/** A report's copy of a photo (private.album_report_copies): fitted inside this, as WebP. */
export const ALBUM_REPORT_COPY_SIDE = 1280;
/** The copy's bound (the table's check, as report_photos'). */
export const ALBUM_REPORT_COPY_MAX_BYTES = 512 * 1024;
const REPORT_COPY_QUALITIES = [80, 70, 60, 50] as const;

/**
 * A report's copy of a photo, from the album's own full.jpg (already
 * re-encoded by encodeAlbumPhoto, so nothing of the upload survives): a WebP
 * fitted inside ALBUM_REPORT_COPY_SIDE, at most ALBUM_REPORT_COPY_MAX_BYTES.
 * In one of the album's slots. Throws on anything unexpected (the caller
 * logs it and files the report without a copy).
 */
export async function albumReportCopy(fullJpeg: Uint8Array): Promise<Buffer> {
  return inAlbumSlot(async () => {
    const decoded = await sharp(fullJpeg, { limitInputPixels: MAX_AVATAR_INPUT_PIXELS, failOn: "error" })
      .timeout({ seconds: ALBUM_PROCESS_TIMEOUT_SECONDS })
      .resize(ALBUM_REPORT_COPY_SIDE, ALBUM_REPORT_COPY_SIDE, { fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const copy = await webpWithin(
      { data: decoded.data, width: decoded.info.width, height: decoded.info.height, channels: decoded.info.channels },
      ALBUM_REPORT_COPY_MAX_BYTES,
      REPORT_COPY_QUALITIES,
    );
    return copy.data;
  });
}
