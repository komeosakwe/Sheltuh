import { Image, type ImageTransition } from "expo-image";
import { motion } from "~/theme/tokens";

/**
 * Where the app's photos and logos are kept once loaded: in memory as well as on disk. On iOS (the new
 * architecture) a tab that isn't showing is frozen, and React Native hides a frozen tab with `display: none`, which
 * takes its native views down; coming back builds them again. With the disk alone every photo on the tab was read
 * and decoded again, and faded in again: the feed seemed to reload. From memory it's there at once.
 */
export const IMAGE_CACHE = "memory-disk" as const;

/**
 * The fade a photo or logo comes in with, over the grey box already drawn (the owner's 04 B): motion.quick, ease-out,
 * only on its first load, not when it comes from either cache. Reduce Motion: none (it's there at once).
 */
export function imageFade(reducedMotion: boolean): ImageTransition | null {
  return reducedMotion ? null : { duration: motion.quick, timing: "ease-out", skipOnCacheHit: "all" };
}

/** How many of the feed's cards have their images loaded ahead: the ones the sheet shows first, and the next. */
export const PREFETCH_CARDS = 4;

/** Addresses already asked for (or in flight), so a feed that renders again doesn't ask twice. */
const asked = new Set<string>();

/**
 * Loads the feed's first photos and logos (PREFETCH_CARDS) into the cache as soon as the feed arrives, so they show at
 * once. Each address is asked for once; a batch that fails is forgotten, to be asked for again with the next
 * one (the photos load themselves anyway, and say so if they can't). Returns what it asked for.
 */
export function prefetchImages(uris: readonly (string | undefined)[]): string[] {
  const fresh = [...new Set(uris.filter((uri): uri is string => uri !== undefined && !asked.has(uri)))];
  if (fresh.length === 0) return fresh;
  for (const uri of fresh) asked.add(uri);
  const forget = () => {
    for (const uri of fresh) asked.delete(uri);
  };
  Image.prefetch(fresh, { cachePolicy: IMAGE_CACHE }).then((done) => {
    if (!done) forget();
  }, forget);
  return fresh;
}

/** For tests: forget every address asked for. */
export function forgetPrefetched() {
  asked.clear();
}
