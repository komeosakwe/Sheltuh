import { AlbumPhotoPrepError } from "@/lib/event-album-failures";
import { EVENT_ALBUM_FULL_SIDE, EVENT_ALBUM_MAX_UPLOAD_BYTES } from "@/lib/event-album-rules";
import type { PreparedAlbumPhoto } from "@/lib/event-album-upload-queue";

/** The JPEG quality photos are re-encoded at in the browser before they're uploaded. */
export const SHRINK_QUALITY = 0.82;
/** The review's and the tray's little pictures: this long on their longer side (72 css px at 2x). */
export const PREVIEW_SIDE = 144;
const PREVIEW_QUALITY = 0.7;

/** A file that says it's HEIC or HEIF (iPhones' own format), by its type or its name. */
export function looksHeic(file: File): boolean {
  return /^image\/hei[cf](-sequence)?$/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

/** The size to draw at: the longest side at most `maxSide`, never enlarged. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

function fromBitmap(bitmap: ImageBitmap): Decoded {
  return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
}

async function decodeWithImage(file: File): Promise<Decoded> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/**
 * The file's pixels, its own orientation applied as the phone showed it. createImageBitmap with
 * `imageOrientation: "from-image"` where it's understood; a browser that throws a TypeError for the option (older
 * Safari) is asked again without it (current browsers apply the orientation by default); and without
 * createImageBitmap, or when it can't read the file, an `<img>` decodes it (which applies orientation too).
 */
export async function decodePhoto(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      return fromBitmap(await createImageBitmap(file, { imageOrientation: "from-image" }));
    } catch (err) {
      if (err instanceof TypeError) {
        try {
          return fromBitmap(await createImageBitmap(file));
        } catch {
          // Falls through to the <img> below.
        }
      }
    }
  }
  return decodeWithImage(file);
}

/** Draws the decoded photo on white at `size` and encodes it; the canvas's memory is given back whatever happens. */
async function encode(decoded: Decoded, size: { width: number; height: number }, quality: number): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  try {
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "white";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(decoded.source, 0, 0, size.width, size.height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  } finally {
    // A 2048 px canvas holds 16 MB until it's collected: shrinking it to nothing gives that back now (Safari counts it).
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * A picked photo, shrunk in the browser (docs/design/event-chat.md §5.10): decoded (its orientation applied), drawn
 * on white so transparency doesn't go black, fitted inside 2048 px and re-encoded as JPEG at 0.82. Nothing of the file
 * but its pixels survives (the server re-encodes it again anyway). HEIC that this browser can't open is refused with
 * its own reason, so the member is told what to do. Throws AlbumPhotoPrepError.
 */
export async function shrinkPhoto(file: File, maxSide: number = EVENT_ALBUM_FULL_SIDE, quality: number = SHRINK_QUALITY): Promise<Blob> {
  if (!file.type.startsWith("image/") && !looksHeic(file)) throw new AlbumPhotoPrepError("unreadable");
  let decoded: Decoded;
  try {
    decoded = await decodePhoto(file);
  } catch {
    throw new AlbumPhotoPrepError(looksHeic(file) ? "heic" : "unreadable");
  }
  try {
    if (decoded.width < 1 || decoded.height < 1) throw new AlbumPhotoPrepError("unreadable");
    const blob = await encode(decoded, fitWithin(decoded.width, decoded.height, maxSide), quality);
    if (!blob) throw new AlbumPhotoPrepError("unreadable");
    if (blob.size > EVENT_ALBUM_MAX_UPLOAD_BYTES) throw new AlbumPhotoPrepError("too_large");
    return blob;
  } finally {
    decoded.release();
  }
}

/** The upload queue's `prepare`: the shrunk JPEG, its size and type. */
export async function preparePhoto(file: File): Promise<PreparedAlbumPhoto<Blob>> {
  const body = await shrinkPhoto(file);
  return { body, sizeBytes: body.size, contentType: "image/jpeg" };
}

/**
 * A small picture of a picked photo for the review and the tray (an object URL of a 144 px JPEG), so a dozen 12 MP
 * originals aren't decoded at full size to show 72 px squares. Null when it can't be made (HEIC, or no canvas): the
 * row shows a plain square. The caller revokes it.
 */
export async function photoPreview(file: File, side: number = PREVIEW_SIDE): Promise<string | null> {
  if (typeof URL.createObjectURL !== "function") return null;
  let decoded: Decoded;
  try {
    decoded = await decodePhoto(file);
  } catch {
    return null;
  }
  try {
    if (decoded.width < 1 || decoded.height < 1) return null;
    const blob = await encode(decoded, fitWithin(decoded.width, decoded.height, side), PREVIEW_QUALITY);
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  } finally {
    decoded.release();
  }
}
