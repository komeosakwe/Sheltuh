/**
 * The text-direction (bidi) control characters. Each one changes the order
 * text is shown in without being seen itself, so text carrying one can read
 * differently from what it is ("Trojan Source"; a title ending
 * "‮cod.exe" shows as "exe.doc"):
 * - U+061C ARABIC LETTER MARK, U+200E LEFT-TO-RIGHT MARK, U+200F RIGHT-TO-LEFT MARK;
 * - U+202A–U+202E the embeddings, the pop and the overrides (LRE, RLE, PDF, LRO, RLO);
 * - U+2066–U+2069 the isolates (LRI, RLI, FSI, PDI).
 *
 * Not the zero-width characters, which don't reorder anything: the joiners
 * U+200C / U+200D (emoji sequences, Indic and Arabic scripts), U+200B ZERO
 * WIDTH SPACE (a word break in Thai, Khmer, Lao and Burmese text) and U+FEFF
 * (a byte order mark, or a legacy word joiner).
 *
 * Pure and dependency-free: the browser, the server and the app may use it.
 * Fields with stricter rules refuse these and every other invisible character
 * instead (lib/server/message-input.ts, lib/before-you-go.ts,
 * lib/server/profile-input.ts); see docs/architecture/formatted-text.md, "Text direction in event text".
 */
export const DIRECTION_CONTROL_CODE_POINTS: readonly number[] = [
  0x061c,
  0x200e,
  0x200f,
  0x202a,
  0x202b,
  0x202c,
  0x202d,
  0x202e,
  0x2066,
  0x2067,
  0x2068,
  0x2069,
];

const CLASS = `[${DIRECTION_CONTROL_CODE_POINTS.map((cp) => `\\u{${cp.toString(16)}}`).join("")}]`;
const ANY = new RegExp(CLASS, "u");
const ALL = new RegExp(CLASS, "gu");

/** Whether `text` has a text-direction control character in it. */
export function hasDirectionControl(text: string): boolean {
  return ANY.test(text);
}

/** `text` without its text-direction control characters; everything else as it was. */
export function stripDirectionControls(text: string): string {
  return hasDirectionControl(text) ? text.replace(ALL, "") : text;
}
