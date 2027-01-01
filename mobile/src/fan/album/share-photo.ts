import { Directory, File, Paths } from "expo-file-system";
import { Platform, Share } from "react-native";
import type { ApiClient } from "~/api/client";
import { getAlbumPhotoDownload } from "~/api/event-album";

/**
 * How the viewer hands a photo on (§5.11 Share), without expo-media-library (not in the app; Save to Photos and Save all
 * wait for it): the 2048 px JPEG is downloaded by its 10-minute link to the app's cache under its album file name, then
 * on iOS the share sheet gets the file (its "Save Image" puts it in Photos); on Android, whose share sheet from React
 * Native takes only text, it opens in the phone's viewer (Photos, Gallery), which can save or share it. Never a link:
 * there are no public links.
 */
export const SHARE_KIND: "share" | "open" = Platform.OS === "android" ? "open" : "share";

/** The cache folder shared photos are downloaded to: emptied before each share, when the viewer closes, and on sign-out. */
const SHARED_FOLDER = "album-share";
const sharedFolder = () => new Directory(Paths.cache, SHARED_FOLDER);

/**
 * Deletes the photos downloaded for sharing. Android's viewer reads the file after `preview` has handed it over (it
 * resolves then, not when the viewer closes), so it's kept until the next share, the viewer closing, or sign-out.
 */
export function clearSharedPhotos(): void {
  try {
    const folder = sharedFolder();
    if (folder.exists) folder.delete();
  } catch {
    // Gone already: the phone clears its cache itself.
  }
}

export async function sharePhoto(api: ApiClient, eventId: string, photoId: string): Promise<void> {
  const download = await getAlbumPhotoDownload(api, eventId, photoId);
  clearSharedPhotos();
  const folder = sharedFolder();
  folder.create({ intermediates: true, idempotent: true });
  const file = await File.downloadFileAsync(download.url, new File(folder, download.filename), { idempotent: true });
  if (SHARE_KIND === "open") {
    await file.preview({ mimeType: "image/jpeg", title: download.filename });
    return;
  }
  try {
    await Share.share({ url: file.uri });
  } finally {
    try {
      file.delete();
    } catch {
      // Gone already: the phone clears its cache itself.
    }
  }
}
