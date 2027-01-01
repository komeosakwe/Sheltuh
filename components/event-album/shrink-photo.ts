import { EVENT_ALBUM_FULL_SIDE, EVENT_ALBUM_MAX_UPLOAD_BYTES } from "@/lib/event-album-rules";

/** The JPEG quality photos are re-encoded at in the browser before they're uploaded. */
export const SHRINK_QUALITY = 0.82;

/** Why a picked file can't be added: HEIC this browser can't open, anything else it can't read, or still too large. */
export type PhotoPrepProblem = "heic" | "unreadable" | "too_large";

export class PhotoPrepError extends Error {
  constructor(public readonly problem: PhotoPrepProblem) {
    super(problem);
    this.name = "PhotoPrepError";
  }
}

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

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    // The photo's own orientation applied, as the phone showed it.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
  }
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
 * A picked photo, shrunk in the browser (docs/design/event-chat.md §5.10): decoded (its orientation applied), drawn
 * on white so transparency doesn't go black, fitted inside 2048 px and re-encoded as JPEG at 0.82. Nothing of the file
 * but its pixels survives (the server re-encodes it again anyway). HEIC that this browser can't open is refused with
 * its own reason, so the member is told what to do.
 */
export async function shrinkPhoto(file: File, maxSide: number = EVENT_ALBUM_FULL_SIDE, quality: number = SHRINK_QUALITY): Promise<Blob> {
  if (!file.type.startsWith("image/") && !looksHeic(file)) throw new PhotoPrepError("unreadable");
  let decoded: Decoded;
  try {
    decoded = await decode(file);
  } catch {
    throw new PhotoPrepError(looksHeic(file) ? "heic" : "unreadable");
  }
  try {
    if (decoded.width < 1 || decoded.height < 1) throw new PhotoPrepError("unreadable");
    const size = fitWithin(decoded.width, decoded.height, maxSide);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new PhotoPrepError("unreadable");
    context.fillStyle = "white";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(decoded.source, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob) throw new PhotoPrepError("unreadable");
    if (blob.size > EVENT_ALBUM_MAX_UPLOAD_BYTES) throw new PhotoPrepError("too_large");
    return blob;
  } finally {
    decoded.release();
  }
}
