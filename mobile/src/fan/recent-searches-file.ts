import { File, Paths } from "expo-file-system";
import { createRecentSearches, type RecentSearches, type TextStore } from "./recent-searches";

/**
 * Recent searches in one JSON file in the app's cache folder (as src/auth/device-storage.ts uses expo-file-system):
 * never in a backup (iOS Caches and Android's cache dir aren't backed up), never sent anywhere, and the system may
 * clear it when the phone is short of space.
 */
const FILE_NAME = "recent-searches.json";

const fileStore: TextStore = {
  async read() {
    const file = new File(Paths.cache, FILE_NAME);
    return file.exists ? file.text() : null;
  },
  async write(text) {
    await new File(Paths.cache, FILE_NAME).write(text);
  },
  async remove() {
    const file = new File(Paths.cache, FILE_NAME);
    if (file.exists) file.delete();
  },
};

let recent: RecentSearches | undefined;

/** The phone's recent searches (one per app run). */
export function deviceRecentSearches(): RecentSearches {
  recent ??= createRecentSearches(fileStore);
  return recent;
}
