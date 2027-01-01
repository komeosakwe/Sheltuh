import { launchImageLibraryAsync } from "expo-image-picker";
import type { PickedPhoto } from "./upload-queue";

/**
 * Photos from the phone's library for the album (§5.10 Pick): the phone's own picker, several at once (no permission: the
 * app only gets the ones chosen). `limit` is how many may be added; a picker that hands back more than that (Android's
 * can) keeps the first, and `more` says so. Null when the picker was closed with nothing chosen.
 */
export async function pickAlbumPhotos(limit: number): Promise<{ photos: PickedPhoto[]; more: boolean } | null> {
  const picked = await launchImageLibraryAsync({
    mediaTypes: "images",
    allowsMultipleSelection: true,
    selectionLimit: limit,
    orderedSelection: true,
    quality: 1,
    exif: false,
  });
  if (picked.canceled || picked.assets.length === 0) return null;
  const photos = picked.assets.map((asset) => ({ uri: asset.uri, width: asset.width, height: asset.height, caption: "" }));
  return { photos: photos.slice(0, limit), more: photos.length > limit };
}
