/**
 * Recent searches (plan §2.3): at most MAX_RECENT, newest first, one of each ignoring case. Kept on the phone only,
 * never sent anywhere. This is the pure core; recent-searches-file.ts keeps them in the app's cache folder.
 */

import { capSearchWords, MAX_SEARCH_LENGTH } from "~/api/search-words";

export const MAX_RECENT = 5;

/** As the field and the API take them (eventListQuery trims `q` to 100). */
export const MAX_RECENT_LENGTH = MAX_SEARCH_LENGTH;

const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** `list` with `query` first: trimmed (capSearchWords), an earlier copy (in any case) dropped, at most MAX_RECENT. */
export function addRecent(list: readonly string[], query: string): string[] {
  const entry = capSearchWords(query);
  if (!entry) return [...list];
  return [entry, ...list.filter((item) => !same(item, entry))].slice(0, MAX_RECENT);
}

/** What was saved, read back: anything that isn't a list of words (a corrupt or foreign file) reads as none. */
export function parseRecent(text: string | null): string[] {
  if (!text) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .reduceRight<string[]>((list, item) => addRecent(list, item), []);
}

/** The recent searches that contain `term` (ignoring case), newest first. */
export function matchingRecent(list: readonly string[], term: string): string[] {
  const words = term.trim().toLocaleLowerCase();
  if (!words) return [...list];
  return list.filter((item) => item.toLocaleLowerCase().includes(words));
}

/** Where the list is kept: one small text file. */
export interface TextStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  remove(): Promise<void>;
}

export interface RecentSearches {
  /** The saved list (read once a run, then from memory). */
  list(): Promise<string[]>;
  /** Puts `query` first and saves; resolves to the new list. */
  add(query: string): Promise<string[]>;
  /** Takes `query` out and saves; resolves to the new list. */
  remove(query: string): Promise<string[]>;
  /** Empties the list and removes the saved copy. */
  clear(): Promise<void>;
  /** Tells `listener` each time the list is cleared (a sign-out clears it under a Search screen that's open). */
  onClear(listener: () => void): () => void;
}

/**
 * The list over `store`. A store that can't be read starts empty; one that can't be written still keeps this run's
 * list in memory (a convenience, not data the person would lose: the search itself already ran).
 */
export function createRecentSearches(store: TextStore): RecentSearches {
  let memory: string[] | null = null;
  const clearListeners = new Set<() => void>();
  const load = async (): Promise<string[]> => {
    if (memory) return memory;
    let text: string | null = null;
    try {
      text = await store.read();
    } catch {
      text = null;
    }
    // Another call may have filled it while the file was read.
    memory ??= parseRecent(text);
    return memory;
  };
  return {
    list: load,
    async add(query) {
      const next = addRecent(await load(), query);
      memory = next;
      try {
        await store.write(JSON.stringify(next));
      } catch {
        // Kept for this run only (see above).
      }
      return next;
    },
    async remove(query) {
      const next = (await load()).filter((entry) => entry !== query);
      memory = next;
      try {
        await store.write(JSON.stringify(next));
      } catch {
        // Kept for this run only (see add).
      }
      return next;
    },
    /** Rejects only if the saved list couldn't be removed or emptied: the screen says so, as it would come back. */
    async clear() {
      const previous = memory;
      memory = [];
      try {
        await store.remove();
      } catch {
        try {
          await store.write(JSON.stringify([]));
        } catch (error) {
          // Still saved: this run keeps the list too, so it matches what the next run reads.
          memory = previous;
          throw error;
        }
      }
      for (const listener of clearListeners) listener();
    },
    onClear(listener) {
      clearListeners.add(listener);
      return () => clearListeners.delete(listener);
    },
  };
}
