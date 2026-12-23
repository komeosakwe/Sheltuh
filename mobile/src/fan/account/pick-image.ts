import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { launchImageLibraryAsync } from "expo-image-picker";
import { Platform } from "react-native";
import type { ProfileImage } from "~/api/profile";

/**
 * A photo from the phone's library for the profile: chosen in the phone's own picker (no permission, and the app only
 * gets that one), then cropped, shrunk to the size the server keeps and written again as a JPEG. Writing it again
 * also leaves out what a camera adds (where it was taken, the phone's model), and keeps any photo well inside the
 * server's limits (4 MB, 24 megapixels), whatever the camera or format.
 */

/** Each image's shape and widest size: the photo is square; the cover fills F2's banner, 390 × 192. */
export const IMAGE_SHAPES: Record<ProfileImage, { aspect: [number, number]; width: number }> = {
  avatar: { aspect: [1, 1], width: 1024 },
  cover: { aspect: [390, 192], width: 1560 },
};
/** The longest side a photo is read at: past it there's nothing the crop needs, only memory. */
const READ_MAX = 3200;
const JPEG_QUALITY = 0.85;

/** The chosen file couldn't be read as an image. */
export class UnreadableImageError extends Error {
  constructor() {
    super("The image couldn’t be read.");
    this.name = "UnreadableImageError";
  }
}

/** The largest `aspect` rectangle in the middle of a `width` × `height` image, in whole pixels. */
export function centreCrop(width: number, height: number, [across, down]: [number, number]) {
  const cropWidth = Math.max(1, Math.min(width, Math.round((height * across) / down)));
  const cropHeight = Math.max(1, Math.min(height, Math.round((width * down) / across)));
  return { originX: Math.floor((width - cropWidth) / 2), originY: Math.floor((height - cropHeight) / 2), width: cropWidth, height: cropHeight };
}

/** The copies the picker and the crop leave in their own cache folders aren't kept. Never a file anywhere else (the original). */
const OWN_COPY = /^file:.*\/(ImagePicker|ImageManipulator)\/[^/]+$/;
function discard(uri: string | undefined): void {
  try {
    if (uri && OWN_COPY.test(uri)) new File(uri).delete();
  } catch {
    // Gone already: the phone clears its cache itself.
  }
}

/** The JPEG to send, or null when the person closed the picker. UnreadableImageError for a file that isn't an image. */
export async function pickProfileImage(image: ProfileImage): Promise<Uint8Array<ArrayBuffer> | null> {
  const { aspect, width } = IMAGE_SHAPES[image];
  const picked = await launchImageLibraryAsync({
    mediaTypes: "images",
    // The phone's own crop. iPhones only ever crop a square, so there the cover is taken from the photo's middle.
    allowsEditing: image === "avatar" || Platform.OS === "android",
    aspect,
    quality: 1,
    exif: false,
  });
  const uri = picked.canceled ? undefined : picked.assets[0]?.uri;
  if (!uri) return null;
  let made: string | undefined;
  try {
    const read = await ImageManipulator.manipulate(uri, { maxWidth: READ_MAX, maxHeight: READ_MAX }).renderAsync();
    const crop = centreCrop(read.width, read.height, aspect);
    const cropped = await ImageManipulator.manipulate(read).crop(crop).resize({ width: Math.min(width, crop.width) }).renderAsync();
    made = (await cropped.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY })).uri;
    return new Uint8Array(await new File(made).arrayBuffer());
  } catch {
    throw new UnreadableImageError();
  } finally {
    discard(uri);
    discard(made);
  }
}
