import { File, UploadType } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { ApiError, type ApiClient } from "~/api/client";
import { addAlbumPhoto, createAlbumUpload } from "~/api/event-album";
import { EVENT_ALBUM_FULL_SIDE } from "~/shared";
import type { PickedPhoto, UploadSteps } from "./upload-queue";

/** The JPEG quality photos are written again at: small, and still good at 2048 px. */
export const ALBUM_JPEG_QUALITY = 0.82;

/** The size to shrink `width` × `height` to, so the longer side is at most EVENT_ALBUM_FULL_SIDE (never enlarged). */
export function fitInside(width: number, height: number, side: number = EVENT_ALBUM_FULL_SIDE): { width: number } | { height: number } | null {
  if (width <= side && height <= side) return null;
  return width >= height ? { width: side } : { height: side };
}

/** The copies the picker and the manipulator leave in their own cache folders. Never a file anywhere else (the original). */
const OWN_COPY = /^file:.*\/(ImagePicker|ImageManipulator)\/[^/]+$/;

/** Deletes one of the app's own cache copies; anything else is left alone. */
export function discardCopy(uri: string): void {
  try {
    if (OWN_COPY.test(uri)) new File(uri).delete();
  } catch {
    // Gone already: the phone clears its cache itself.
  }
}

/**
 * Shrinks a picked photo to the album's size (2048 px on the longer side) and writes it again as a JPEG (§5.10): HEIC and
 * PNG become JPEG, and what a camera adds (where it was taken, the phone) is left out. It's read downsampled, so a large
 * camera file never sits in memory at full size.
 */
export async function preparePhoto(photo: PickedPhoto): Promise<{ uri: string; size: number }> {
  const read = await ImageManipulator.manipulate(photo.uri, { maxWidth: EVENT_ALBUM_FULL_SIDE, maxHeight: EVENT_ALBUM_FULL_SIDE }).renderAsync();
  const fit = fitInside(read.width, read.height);
  const image = fit ? await ImageManipulator.manipulate(read).resize(fit).renderAsync() : read;
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: ALBUM_JPEG_QUALITY });
  return { uri: saved.uri, size: new File(saved.uri).size };
}

/**
 * Step 2 with progress: the file PUT to the signed address with exactly the signed headers (the native uploader, so the
 * bytes never pass through JavaScript). In front only: iOS's background session would outlive the JavaScript that waits
 * for it. An HTTP failure is an ApiError with storage's status.
 */
export async function putPhoto(url: string, headers: Record<string, string>, uri: string, onProgress: (sent: number) => void, signal: AbortSignal): Promise<void> {
  const result = await new File(uri).upload(url, {
    httpMethod: "PUT",
    uploadType: UploadType.BINARY_CONTENT,
    headers,
    onProgress: ({ bytesSent }) => onProgress(bytesSent),
    sessionType: "foreground",
    signal,
  });
  if (result.status < 200 || result.status >= 300) throw new ApiError(result.status, "Photo upload failed.", undefined, undefined, null, true);
}

/** The phone's steps for adding photos to `eventId`'s album with `api`. */
export function phoneUploadSteps(api: ApiClient, eventId: string): UploadSteps {
  return {
    prepare: preparePhoto,
    create: (input) => createAlbumUpload(api, eventId, input),
    put: (upload, uri, onProgress, signal) => putPhoto(upload.url, upload.headers, uri, onProgress, signal),
    add: (input) => addAlbumPhoto(api, eventId, input),
    discard: discardCopy,
  };
}
