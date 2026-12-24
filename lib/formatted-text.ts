/**
 * Bold, italic and underline in an organiser's event description and bio
 * (docs/architecture.md, "Formatted text"). The text is stored exactly as
 * typed, with its markers; this module reads them. It's pure and safe in the
 * browser and on the server: it never builds HTML, only runs of plain text
 * that components/ui/FormattedText.tsx renders as React text nodes.
 *
 * The syntax, per line (a span never crosses a line break: `\n`, `\r` or `\r\n`):
 * - `*x*` italic, `**x**` bold, `***x***` both; four or more stars are literal.
 * - `__x__` underline (exactly two underscores); one, or three or more, are literal.
 * - An opening marker is followed by a non-space and isn't preceded by a
 *   letter, digit or mark; a closing one mirrors that. So nothing formats
 *   inside a word: M*A*S*H, 2*3*4, snake__case and `5* hotel` stay as typed.
 * - A closer pairs with the nearest open marker of the same kind; markers
 *   opened after that one, and anything left unpaired, are literal.
 * There are no escapes: what isn't a pair is shown as typed.
 */

export type FormatKind = "bold" | "italic" | "underline";

/** A stretch of text with one formatting (its markers removed). */
export interface TextRun {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

/** Letters, digits and combining marks, tested on whole code points. */
const WORD = /^[\p{L}\p{N}\p{M}]$/u;
const SPACE = /\s/u;

function isHighSurrogate(unit: string | undefined): boolean {
  return unit !== undefined && unit.length === 1 && unit.charCodeAt(0) >= 0xd800 && unit.charCodeAt(0) <= 0xdbff;
}

function isLowSurrogate(unit: string | undefined): boolean {
  return unit !== undefined && unit.length === 1 && unit.charCodeAt(0) >= 0xdc00 && unit.charCodeAt(0) <= 0xdfff;
}

/**
 * Whether the UTF-16 unit at `i` (read through `unitAt`, a string or an array
 * of units) belongs to a letter, digit or mark. Either half of a surrogate pair
 * answers for the whole code point, so 𐐀 is a letter and 🎉 isn't; a lone
 * surrogate isn't one. Offsets stay in UTF-16 units, as the textarea counts.
 */
function isWordAt(unitAt: (i: number) => string | undefined, i: number): boolean {
  const unit = unitAt(i);
  if (unit === undefined) return false;
  if (isHighSurrogate(unit)) {
    const low = unitAt(i + 1);
    return isLowSurrogate(low) && WORD.test(unit + low);
  }
  if (isLowSurrogate(unit)) {
    const high = unitAt(i - 1);
    return isHighSurrogate(high) && WORD.test(`${high}${unit}`);
  }
  return WORD.test(unit);
}

/** A line and what ended it: `\n`, a lone `\r` and `\r\n` (one separator) all end a line; the last line's is "". */
interface SplitLine {
  text: string;
  /** Where the line starts in the text, in UTF-16 units. */
  offset: number;
  separator: string;
}

/** The text's lines (a span never crosses one), with their separators kept as they were. */
function splitLines(text: string): SplitLine[] {
  const lines: SplitLine[] = [];
  const separators = /\r\n|\r|\n/g;
  let start = 0;
  for (let match = separators.exec(text); match; match = separators.exec(text)) {
    lines.push({ text: text.slice(start, match.index), offset: start, separator: match[0] });
    start = match.index + match[0].length;
  }
  lines.push({ text: text.slice(start), offset: start, separator: "" });
  return lines;
}

function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && SPACE.test(ch);
}

/** Whether the text can hold a marker at all: the cheap test that keeps plain text on the fast path. */
function mayHaveMarkers(text: string): boolean {
  return text.includes("*") || text.includes("__");
}

/** The kinds of marker: `*`, `**`, `***` and `__`. Bits for stars: 1 italic, 2 bold. */
type MarkerKind = 0 | 1 | 2 | 3;
const UNDERLINE_KIND: MarkerKind = 3;

interface Delimiter {
  start: number;
  length: number;
  kind: MarkerKind;
  canOpen: boolean;
  canClose: boolean;
  /** +1 opens a span, -1 closes one, 0 literal. */
  role: -1 | 0 | 1;
}

function delimitersOf(line: string): Delimiter[] {
  const found: Delimiter[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch !== "*" && ch !== "_") {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < line.length && line[j] === ch) j++;
    const length = j - i;
    const kind: MarkerKind | null = ch === "*" ? (length <= 3 ? ((length - 1) as MarkerKind) : null) : length === 2 ? UNDERLINE_KIND : null;
    if (kind !== null) {
      const prev = i > 0 ? line[i - 1] : undefined;
      const next = j < line.length ? line[j] : undefined;
      const unitAt = (k: number): string | undefined => (k >= 0 && k < line.length ? line[k] : undefined);
      found.push({
        start: i,
        length,
        kind,
        canOpen: next !== undefined && !isSpace(next) && !isWordAt(unitAt, i - 1),
        canClose: prev !== undefined && !isSpace(prev) && !isWordAt(unitAt, j),
        role: 0,
      });
    }
    i = j;
  }
  return found;
}

/**
 * Pairs the markers of one line. One pass, with a stack per kind (positions in
 * the shared stack), so each marker is pushed and popped at most once: linear
 * in the line, whatever it holds.
 */
function pairDelimiters(delimiters: Delimiter[]): void {
  const stack: number[] = [];
  const byKind: number[][] = [[], [], [], []];
  for (let index = 0; index < delimiters.length; index++) {
    const d = delimiters[index];
    const open = byKind[d.kind];
    if (d.canClose && open.length > 0) {
      const position = open[open.length - 1];
      const opener = delimiters[stack[position]];
      // Openers above it (opened inside, never closed) stay literal.
      while (stack.length > position) {
        const removed = stack.pop() as number;
        byKind[delimiters[removed].kind].pop();
      }
      // An opener is followed by a non-space and runs are maximal, so the span always holds a visible character.
      opener.role = 1;
      d.role = -1;
      continue;
    }
    if (d.canOpen) {
      open.push(stack.length);
      stack.push(index);
    }
  }
}

function runsOfLine(line: string, push: (text: string, bold: boolean, italic: boolean, underline: boolean) => void): void {
  if (!mayHaveMarkers(line)) {
    push(line, false, false, false);
    return;
  }
  const delimiters = delimitersOf(line);
  pairDelimiters(delimiters);
  let bold = 0;
  let italic = 0;
  let underline = 0;
  let at = 0;
  for (const d of delimiters) {
    if (d.role === 0) continue;
    if (d.start > at) push(line.slice(at, d.start), bold > 0, italic > 0, underline > 0);
    if (d.kind === UNDERLINE_KIND) underline += d.role;
    else {
      const stars = d.kind + 1;
      if (stars & 1) italic += d.role;
      if (stars & 2) bold += d.role;
    }
    at = d.start + d.length;
  }
  if (at < line.length) push(line.slice(at), bold > 0, italic > 0, underline > 0);
}

/** The text as runs, markers removed, adjacent runs with the same formatting joined. Never throws. */
export function formatRuns(text: string): TextRun[] {
  if (!text) return [];
  if (!mayHaveMarkers(text)) return [{ text, bold: false, italic: false, underline: false }];
  const runs: TextRun[] = [];
  const push = (part: string, bold: boolean, italic: boolean, underline: boolean) => {
    if (!part) return;
    const last = runs[runs.length - 1];
    if (last && last.bold === bold && last.italic === italic && last.underline === underline) last.text += part;
    else runs.push({ text: part, bold, italic, underline });
  };
  for (const line of splitLines(text)) {
    runsOfLine(line.text, push);
    push(line.separator, false, false, false);
  }
  return runs;
}

export function isFormatted(run: TextRun): boolean {
  return run.bold || run.italic || run.underline;
}

/** The text as it reads, without its markers: for excerpts, link previews, calendar entries and emails. */
export function plainText(text: string): string {
  if (!mayHaveMarkers(text)) return text;
  return formatRuns(text)
    .map((run) => run.text)
    .join("");
}

/** Whether any of the text would be shown bold, italic or underlined. */
export function hasFormatting(text: string): boolean {
  return mayHaveMarkers(text) && formatRuns(text).some(isFormatted);
}


// ---------------------------------------------------------------------------
// Editing: what the toolbar's buttons and Ctrl/⌘+B, I, U do to a textarea.
//
// A toggle works on what the text shows, not on its markers: each line the
// selection touches is read with the parser above (so literal and in-word
// markers stay text), the kind is set or cleared on the selected characters,
// and the line is written out again. Several ways of writing it are tried
// (which kind wraps which, or bold and italic as one run of stars), and only
// one the parser reads back exactly is used. When none does (a literal star
// right beside the selection would merge with a new marker), nothing changes.

/** Formatting bits per character. */
const ITALIC = 1;
const BOLD = 2;
const UNDERLINE = 4;
const STARS = ITALIC | BOLD;

const KIND_BIT: Record<FormatKind, number> = { italic: ITALIC, bold: BOLD, underline: UNDERLINE };

/** One line as shown: each visible UTF-16 unit, where it is in the line, and its formatting bits. */
interface VisibleLine {
  chars: string[];
  raw: number[];
  flags: number[];
}

function visibleLine(line: string): VisibleLine {
  const out: VisibleLine = { chars: [], raw: [], flags: [] };
  const delimiters = mayHaveMarkers(line) ? delimitersOf(line) : [];
  pairDelimiters(delimiters);
  let bold = 0;
  let italic = 0;
  let underline = 0;
  let at = 0;
  const emit = (to: number) => {
    const flags = (italic > 0 ? ITALIC : 0) | (bold > 0 ? BOLD : 0) | (underline > 0 ? UNDERLINE : 0);
    for (; at < to; at++) {
      out.chars.push(line[at]);
      out.raw.push(at);
      out.flags.push(flags);
    }
  };
  for (const d of delimiters) {
    if (d.role === 0) continue;
    emit(d.start);
    if (d.kind === UNDERLINE_KIND) underline += d.role;
    else {
      const stars = d.kind + 1;
      if (stars & ITALIC) italic += d.role;
      if (stars & BOLD) bold += d.role;
    }
    at = d.start + d.length;
  }
  emit(line.length);
  return out;
}

/** A visible character (UTF-16 unit), where it is in the text, and how it's shown. */
export interface VisibleChar {
  ch: string;
  at: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

/** Every visible character of the text with its position and formatting: what a toggle is checked against. */
export function visibleChars(text: string): VisibleChar[] {
  const out: VisibleChar[] = [];
  for (const { text: part, offset, separator } of splitLines(text)) {
    const line = visibleLine(part);
    line.chars.forEach((ch, k) => {
      const f = line.flags[k];
      out.push({ ch, at: offset + line.raw[k], bold: (f & BOLD) !== 0, italic: (f & ITALIC) !== 0, underline: (f & UNDERLINE) !== 0 });
    });
    for (let k = 0; k < separator.length; k++) {
      out.push({ ch: separator[k], at: offset + part.length + k, bold: false, italic: false, underline: false });
    }
  }
  return out;
}

/** A letter, digit or mark, or an apostrophe between two of them ("don't"): what a selection is widened over. */
function isWordChar(chars: string[], i: number): boolean {
  if (i < 0 || i >= chars.length) return false;
  const unitAt = (k: number): string | undefined => (k >= 0 && k < chars.length ? chars[k] : undefined);
  if (isWordAt(unitAt, i)) return true;
  return (chars[i] === "'" || chars[i] === "’") && isWordAt(unitAt, i - 1) && isWordAt(unitAt, i + 1);
}

/** Underline can't start or end on a space: each underlined stretch loses the spaces at its edges. */
function trimUnderline(chars: string[], flags: number[]): void {
  let k = 0;
  while (k < flags.length) {
    if (!(flags[k] & UNDERLINE)) {
      k++;
      continue;
    }
    let end = k;
    while (end < flags.length && flags[end] & UNDERLINE) end++;
    for (let i = k; i < end && isSpace(chars[i]); i++) flags[i] &= ~UNDERLINE;
    for (let i = end - 1; i >= k && isSpace(chars[i]); i--) flags[i] &= ~UNDERLINE;
    k = end;
  }
}

/**
 * Bold and italic don't show on a space, so a space between two words that
 * share them takes them too: one `**a b**` rather than `**a** **b**`.
 */
function fillStarsOverSpaces(chars: string[], flags: number[]): void {
  let previous = -1;
  for (let k = 0; k < chars.length; k++) {
    if (isSpace(chars[k])) continue;
    if (previous >= 0 && k > previous + 1) {
      const shared = flags[previous] & flags[k] & STARS;
      for (let i = previous + 1; i < k; i++) flags[i] = (flags[i] & ~STARS) | shared;
    }
    previous = k;
  }
}

/** The same text with the same look: underline everywhere, bold and italic where they show (not on spaces). */
function looksTheSame(line: VisibleLine, chars: string[], flags: number[]): boolean {
  if (line.chars.length !== chars.length) return false;
  for (let k = 0; k < chars.length; k++) {
    if (line.chars[k] !== chars[k]) return false;
    const differ = line.flags[k] ^ flags[k];
    if (differ & UNDERLINE) return false;
    if (differ & STARS && !isSpace(chars[k])) return false;
  }
  return true;
}

/** A way of writing one kind: which bits of a character it carries, and its marker for them. */
interface Writer {
  value: (flags: number) => number;
  marker: (value: number) => string;
}

const WRITE_BOLD: Writer = { value: (f) => f & BOLD, marker: () => "**" };
const WRITE_ITALIC: Writer = { value: (f) => f & ITALIC, marker: () => "*" };
const WRITE_UNDERLINE: Writer = { value: (f) => f & UNDERLINE, marker: () => "__" };
/** Bold and italic as one run of stars (`***x***`): splits a bold span where italic starts, so stars never nest. */
const WRITE_STARS: Writer = { value: (f) => f & STARS, marker: (v) => "*".repeat(v) };

/** Outermost first. */
const WRITE_ORDERS: readonly (readonly Writer[])[] = [
  [WRITE_BOLD, WRITE_ITALIC, WRITE_UNDERLINE],
  [WRITE_BOLD, WRITE_UNDERLINE, WRITE_ITALIC],
  [WRITE_ITALIC, WRITE_BOLD, WRITE_UNDERLINE],
  [WRITE_ITALIC, WRITE_UNDERLINE, WRITE_BOLD],
  [WRITE_UNDERLINE, WRITE_BOLD, WRITE_ITALIC],
  [WRITE_UNDERLINE, WRITE_ITALIC, WRITE_BOLD],
  [WRITE_STARS, WRITE_UNDERLINE],
  [WRITE_UNDERLINE, WRITE_STARS],
];

/** Writes `chars[from..to)` with markers, the first writer's spans outermost; spaces at a span's edges go outside it. */
function write(chars: string[], flags: number[], from: number, to: number, writers: readonly Writer[], depth: number): string {
  if (depth === writers.length) return chars.slice(from, to).join("");
  const writer = writers[depth];
  let out = "";
  let k = from;
  while (k < to) {
    const value = writer.value(flags[k]);
    let end = k + 1;
    while (end < to && writer.value(flags[end]) === value) end++;
    let s = k;
    let e = end;
    if (value !== 0) {
      while (s < e && isSpace(chars[s])) s++;
      while (e > s && isSpace(chars[e - 1])) e--;
    }
    if (value === 0 || s === e) out += write(chars, flags, k, end, writers, depth + 1);
    else {
      const marker = writer.marker(value);
      out +=
        write(chars, flags, k, s, writers, depth + 1) +
        marker +
        write(chars, flags, s, e, writers, depth + 1) +
        marker +
        write(chars, flags, e, end, writers, depth + 1);
    }
    k = end;
  }
  return out;
}

/** The shortest way of writing the line that reads back as `flags`, or null if there's none. */
function rewriteLine(chars: string[], flags: number[]): { text: string; line: VisibleLine } | null {
  let best: { text: string; line: VisibleLine } | null = null;
  for (const writers of WRITE_ORDERS) {
    const text = write(chars, flags, 0, chars.length, writers, 0);
    if (best && text.length >= best.text.length) continue;
    const line = visibleLine(text);
    if (looksTheSame(line, chars, flags)) best = { text, line };
  }
  return best;
}

/** Replace `start`..`end` of the text with `insert`, then select `selectionStart`..`selectionEnd` (in the new text). */
export interface TextEdit {
  start: number;
  end: number;
  insert: string;
  selectionStart: number;
  selectionEnd: number;
}

export function applyTextEdit(value: string, edit: TextEdit): string {
  return value.slice(0, edit.start) + edit.insert + value.slice(edit.end);
}

/**
 * What a toggle did: `done` with the edit (`on`: the kind was turned on);
 * `no-word` when there's nothing to format (a caret that isn't on a word, or
 * only spaces selected); `unsupported` when it can't be written there (stars
 * or underscores typed right beside the selection would join the new markers).
 */
export type FormatResult =
  | { status: "done"; on: boolean; edit: TextEdit }
  | { status: "no-word" }
  | { status: "unsupported" };

interface LineRange {
  /** Where the line starts in the text, and the line itself. */
  offset: number;
  text: string;
  visible: VisibleLine;
  /** The selected visible characters, first and last (inclusive). */
  first: number;
  last: number;
}

/** The visible characters of a line that the selection covers: trimmed, widened to whole words. Null when blank. */
function selectedRange(visible: VisibleLine, offset: number, from: number, to: number): { first: number; last: number } | null {
  const { chars, raw } = visible;
  let first = -1;
  let last = -1;
  for (let k = 0; k < chars.length; k++) {
    const at = offset + raw[k];
    if (at >= from && at < to) {
      if (first < 0) first = k;
      last = k;
    }
  }
  if (first < 0) return null;
  while (first <= last && isSpace(chars[first])) first++;
  while (last >= first && isSpace(chars[last])) last--;
  if (first > last) return null;
  while (isWordChar(chars, first) && isWordChar(chars, first - 1)) first--;
  while (isWordChar(chars, last) && isWordChar(chars, last + 1)) last++;
  return { first, last };
}

/** The word a caret is in or touching (by what's shown, so `**word**|` counts), or null. */
function caretWord(visible: VisibleLine, offset: number, caret: number): { first: number; last: number } | null {
  const { chars, raw } = visible;
  let p = 0;
  while (p < chars.length && offset + raw[p] < caret) p++;
  const start = isWordChar(chars, p) ? p : isWordChar(chars, p - 1) ? p - 1 : -1;
  if (start < 0) return null;
  let first = start;
  let last = start;
  while (isWordChar(chars, first - 1)) first--;
  while (isWordChar(chars, last + 1)) last++;
  return { first, last };
}

/**
 * Turns `kind` on or off for the selection, by what the text shows: a
 * selection is trimmed and widened to whole words; a caret takes the word
 * it's on (and does nothing elsewhere). If every visible character selected
 * (spaces aside) already has the kind it's turned off, otherwise on for all
 * of them, so a word inside a bold phrase comes out of it (`**big** red
 * **dog**`). Each line is formatted on its own. The edit selects the
 * formatted text.
 */
export function toggleFormat(value: string, selectionStart: number, selectionEnd: number, kind: FormatKind): FormatResult {
  const from = Math.max(0, Math.min(selectionStart, selectionEnd, value.length));
  const to = Math.min(value.length, Math.max(selectionStart, selectionEnd, from));
  const ranges: LineRange[] = [];
  for (const { text, offset } of splitLines(value)) {
    if (offset > to) break;
    const lineEnd = offset + text.length;
    const touches = from === to ? from >= offset && from <= lineEnd : to > offset && from <= lineEnd;
    if (!touches) continue;
    const visible = visibleLine(text);
    const range = from === to ? caretWord(visible, offset, from) : selectedRange(visible, offset, from, to);
    if (range) ranges.push({ offset, text, visible, ...range });
  }
  if (ranges.length === 0) return { status: "no-word" };

  const bit = KIND_BIT[kind];
  const on = ranges.some(({ visible, first, last }) => {
    for (let k = first; k <= last; k++) if (!(visible.flags[k] & bit) && !isSpace(visible.chars[k])) return true;
    return false;
  });

  // Each line's new text and where its selected characters end up.
  const rewritten: { from: number; to: number; text: string; selectFrom: number; selectTo: number }[] = [];
  for (const range of ranges) {
    const { visible, first, last } = range;
    const flags = visible.flags.slice();
    for (let k = first; k <= last; k++) flags[k] = on ? flags[k] | bit : flags[k] & ~bit;
    trimUnderline(visible.chars, flags);
    fillStarsOverSpaces(visible.chars, flags);
    let text = range.text;
    let line = visible;
    if (!looksTheSame(visible, visible.chars, flags)) {
      const best = rewriteLine(visible.chars, flags);
      if (!best) return { status: "unsupported" };
      ({ text, line } = best);
    }
    rewritten.push({
      from: range.offset,
      to: range.offset + range.text.length,
      text,
      selectFrom: line.raw[first],
      selectTo: line.raw[last] + 1,
    });
  }

  let next = "";
  let at = 0;
  let selectionFrom = 0;
  let selectionTo = 0;
  rewritten.forEach((line, i) => {
    next += value.slice(at, line.from);
    if (i === 0) selectionFrom = next.length + line.selectFrom;
    selectionTo = next.length + line.selectTo;
    next += line.text;
    at = line.to;
  });
  next += value.slice(at);

  // The smallest replacement that makes `next` (so the browser's undo has only that).
  let start = 0;
  while (start < value.length && start < next.length && value[start] === next[start]) start++;
  let tail = 0;
  while (tail < value.length - start && tail < next.length - start && value[value.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  return {
    status: "done",
    on,
    edit: {
      start,
      end: value.length - tail,
      insert: next.slice(start, next.length - tail),
      selectionStart: selectionFrom,
      selectionEnd: selectionTo,
    },
  };
}
