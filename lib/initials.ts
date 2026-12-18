// The native app shares this file, and its JavaScript engine (Hermes) has no Intl.Segmenter: building one at load
// crashed the app on start. Where it's missing, a word's first grapheme is its first code point and the combining
// marks after it ("e" + "\u0301" stays "é"), which covers names; emoji sequences only ever land on "·" anyway.
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("en", { granularity: "grapheme" }) : null;
const LETTER_OR_NUMBER = /^[\p{L}\p{N}]/u;
const FIRST_WITH_MARKS = /^[\s\S]\p{M}*/u;

function firstGrapheme(word: string): string {
  if (!segmenter) return FIRST_WITH_MARKS.exec(word)?.[0] ?? "";
  for (const { segment } of segmenter.segment(word)) return segment;
  return "";
}

/**
 * Initials for a display name's avatar square: the first grapheme of the
 * first and last words, uppercased ("Mia T." → "MT", "Émile" → "É").
 * A name that doesn't start with a letter or number (an emoji, say) gets "·".
 */
export function initialsFor(displayName: string): string {
  const words = displayName.trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return "·";
  const first = firstGrapheme(words[0]);
  if (!LETTER_OR_NUMBER.test(first)) return "·";
  const last = words.length > 1 ? firstGrapheme(words[words.length - 1]) : "";
  return (first + (LETTER_OR_NUMBER.test(last) ? last : "")).toLocaleUpperCase("en-AU");
}
