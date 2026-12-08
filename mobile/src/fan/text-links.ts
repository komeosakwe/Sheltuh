import { formatRuns, type TextRun } from "~/shared";

/** A stretch of a host's text: plain, or an https link (`href`, the same as the text). */
export interface TextSegment extends TextRun {
  href?: string;
}

/** An https address as written in running text: up to the next space, quote or angle bracket. Lower case only. */
const HTTPS_ADDRESS = /https:\/\/[^\s<>"'`]+/g;
/** Punctuation that ends a sentence rather than the address ("see https://x.com/a.", "https://x.com/a…"). */
const TRAILING = /[.,;:!?'"’”…]+$/;
/** A letter, digit, mark or underscore: "xhttps://…" is part of a word, not an address. */
const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u;

/** Drops a closing bracket the address didn't open: "(https://x.com/a)" links to https://x.com/a. */
function trimClosers(address: string): string {
  let out = address.replace(TRAILING, "");
  for (const [open, close] of [["(", ")"], ["[", "]"]] as const) {
    while (out.endsWith(close) && out.split(open).length < out.split(close).length) out = out.slice(0, -1).replace(TRAILING, "");
  }
  return out;
}

/** Where the https links in `text` are: `[start, end)` offsets, in order. */
function linkSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (const match of text.matchAll(HTTPS_ADDRESS)) {
    const start = match.index ?? 0;
    // Only at the start of a word.
    if (start > 0 && WORD_CHAR.test(text[start - 1] ?? "")) continue;
    const address = trimClosers(match[0]);
    // "https://" alone, or with nothing but punctuation after it, isn't an address.
    if (!/^https:\/\/[^\s/?#.]/.test(address)) continue;
    // A user name before the host ("https://sheltuh.com.au@evil.example/") hides where it goes: left as text.
    if (/^https:\/\/[^/?#]*@/.test(address)) continue;
    spans.push({ start, end: start + address.length });
  }
  return spans;
}

/**
 * A plain string split into plain text and https links. Only https is ever a link (plan §2.4): `http://…`, `www.…`
 * and anything else stay plain text, as typed.
 */
export function linkSegments(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  let at = 0;
  for (const { start, end } of linkSpans(text)) {
    if (start > at) out.push({ text: text.slice(at, start) });
    out.push({ text: text.slice(start, end), href: text.slice(start, end) });
    at = end;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The paragraphs of a host's text: blank lines part them; single line breaks stay inside one. */
export function paragraphsOf(text: string): string[] {
  return text
    .split(/(?:\r\n|\r|\n)[ \t]*(?:\r\n|\r|\n)\s*/)
    .map((paragraph) => paragraph.replace(/\s+$/, ""))
    .filter((paragraph) => paragraph.trim() !== "");
}

/**
 * A paragraph as the app shows it: the host's bold, italic and underline (the web's formatRuns), and its https
 * addresses as links. Addresses are found in the text as shown, so one is never cut short where formatting starts or
 * ends: an address that formatting splits ("https://x.example/__init__/a") stays plain text rather than linking part
 * of it.
 */
export function paragraphSegments(paragraph: string): TextSegment[] {
  const runs = formatRuns(paragraph);
  const shown = runs.map((run) => run.text).join("");
  const spans = linkSpans(shown);
  const out: TextSegment[] = [];
  let runStart = 0;
  for (const run of runs) {
    const runEnd = runStart + run.text.length;
    let at = runStart;
    for (const { start, end } of spans) {
      // Only an address wholly inside this run; one that crosses a run's edge isn't linked.
      if (start < runStart || end > runEnd) continue;
      if (start > at) out.push({ ...run, text: shown.slice(at, start) });
      out.push({ ...run, text: shown.slice(start, end), href: shown.slice(start, end) });
      at = end;
    }
    if (at < runEnd) out.push({ ...run, text: shown.slice(at, runEnd) });
    runStart = runEnd;
  }
  return out;
}
