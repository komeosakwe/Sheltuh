/**
 * The characters Bootzy-Regular.otf draws (its cmap), plus a line break. React Native has no per-glyph fallback, so
 * anything else in a Bootzy string ("·", "…", "→", "×", macrons, emoji) is set in Instrument Sans instead.
 */
const BOOTZY =
  /[\n\r\x20-\x29\x2b-\x7d\xa2\xa3\xa5\xa8\xa9\xae\xaf\xb4\xb8\xc0-\xd6\xd8-\xdd\xdf-\xef\xf1-\xf6\xf8-\xfd\xff\u010c-\u0111\u0131\u0141\u0142\u0147\u0148\u0152\u0153\u0160\u0161\u0164\u0165\u0178\u017d\u017e\u02c6\u02c7\u02d8-\u02dd\u2013\u2014\u2018-\u201a\u201c-\u201e\u2030\u20ac\u2122]/;

export interface DisplayRun {
  text: string;
  /** Whether Bootzy draws it; otherwise it falls back to Instrument Sans. */
  bootzy: boolean;
}

/** Composed first, so "é" typed as e + accent stays one character Bootzy has. */
function composed(text: string): string {
  return typeof text.normalize === "function" ? text.normalize("NFC") : text;
}

/** `text` in runs Bootzy draws and runs it doesn't, in order: one run when it draws it all. */
export function displayRuns(text: string): DisplayRun[] {
  const runs: DisplayRun[] = [];
  for (const character of composed(text)) {
    const bootzy = BOOTZY.test(character);
    const last = runs[runs.length - 1];
    if (last && last.bootzy === bootzy) last.text += character;
    else runs.push({ text: character, bootzy });
  }
  return runs;
}
