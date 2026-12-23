import sharp from "sharp";
import { bothSettled, decoder, inEncodeSlot, unsupportedImage, webpWithin, type RawPixels } from "./avatar";

/**
 * A member's cover photo (docs/architecture.md, "Covers, links and
 * interests"). Read by organiser-cover.ts readCoverUpload (at most 4 MB, a
 * real JPEG, PNG or WebP) and, like every other upload, never stored as sent:
 * decoded once in the shared decode slots with the same polyglot and
 * 24-megapixel checks, cropped to fill the app's 390:192 banner, and
 * re-encoded to two WebPs with no metadata (no EXIF, GPS, ICC or XMP).
 */

/** The stored cover (the Figma's 390 x 192 banner, 4x), in pixels. */
export const MEMBER_COVER_SIZE = { width: 1560, height: 768 } as const;
/** The smaller copy (`?size=small`), 2x. */
export const MEMBER_COVER_SMALL_SIZE = { width: 780, height: 384 } as const;

/** private.profile_covers' bounds (bytes). `image` is also a report's photo copy (report_photos.image). */
export const MAX_MEMBER_COVER_BYTES = 512 * 1024;
export const MAX_MEMBER_COVER_SMALL_BYTES = 192 * 1024;

/** WebP qualities tried in turn until the output fits its bound (most photos fit the first). */
const QUALITIES = [80, 70, 55, 40, 25] as const;

export interface EncodedMemberCover {
  image: Buffer;
  small: Buffer;
}

async function pixelsOf(pipeline: ReturnType<typeof sharp>, size: { width: number; height: number }): Promise<RawPixels> {
  const { data, info } = await pipeline
    .resize(size.width, size.height, { fit: "cover", position: "centre" })
    // Into sRGB, so the image looks right without an embedded ICC profile.
    .toColourspace("srgb")
    // Raw pixels: nothing of the upload but them goes any further.
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/** 400 on `cover` for a file that doesn't decode (truncated, corrupt, over the pixel limit); 503 when the decode queue is full. */
export async function encodeMemberCover(input: Uint8Array): Promise<EncodedMemberCover> {
  return inEncodeSlot(async () => {
    const upload = (await decoder(input, "cover")).flatten({ background: "#ffffff" });
    const full = await pixelsOf(upload, MEMBER_COVER_SIZE).catch(() => {
      throw unsupportedImage("cover");
    });
    const raw = { raw: { width: full.width, height: full.height, channels: full.channels } };
    const [image, small] = await bothSettled(
      webpWithin(full, MAX_MEMBER_COVER_BYTES, QUALITIES),
      pixelsOf(sharp(full.data, raw), MEMBER_COVER_SMALL_SIZE).then((pixels) =>
        webpWithin(pixels, MAX_MEMBER_COVER_SMALL_BYTES, QUALITIES),
      ),
    );
    return { image: image.data, small: small.data };
  });
}
