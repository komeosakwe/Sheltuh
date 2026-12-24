/** As the search field and the server take them (`GET /events` trims `q` to 100 characters). */
export const MAX_SEARCH_LENGTH = 100;

/**
 * Search words as they are asked for, saved and shown: trimmed, at most MAX_SEARCH_LENGTH UTF-16 units. A cut that
 * lands inside an emoji (a surrogate pair) drops the half left over: a lone surrogate makes `encodeURIComponent`
 * (React Native's URLSearchParams) throw, so the request would never be built.
 */
export function capSearchWords(text: string): string {
  const capped = text.trim().slice(0, MAX_SEARCH_LENGTH);
  const last = capped.charCodeAt(capped.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? capped.slice(0, -1) : capped;
}
