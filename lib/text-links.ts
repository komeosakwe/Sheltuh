/**
 * https links in plain text a host wrote (an event chat message, an about
 * text), found the same way on the website and in the app (shared:
 * mobile/shared-modules.json). Pure: no React, nothing that runs a URL.
 *
 * Only `https://` addresses at the start of a word are links, as typed
 * (`http://…`, `www.…`, `javascript:…` and everything else stay text), with
 * a plain ASCII host (no look-alike letters, user name, port or IP address)
 * and none of the characters an organiser's URL may not hold. A paragraph with
 * a direction control links nothing and is shown without them. Sentence
 * punctuation and unopened closing brackets after an address aren't part of
 * it. Moved from the app's mobile/src/fan/text-links.ts (which keeps its own
 * copy until the app adopts this one); tests/text-links.test.ts.
 */
import { formatRuns, type TextRun } from "@/lib/formatted-text";
import { URL_DISALLOWED } from "@/lib/ticketing";

/** A stretch of a host's text: plain, or an https link (`href`, the same as the text). */
export interface TextSegment extends TextRun {
  href?: string;
}

/** A stretch of plain text, or an https link (`href`, the same as the text). */
export interface LinkSegment {
  text: string;
  href?: string;
}

/** An https address as written in running text: up to the next space, quote or angle bracket. Lower case only. */
const HTTPS_ADDRESS = /https:\/\/[^\s<>"'`]+/g;
/** Punctuation that ends a sentence rather than the address ("see https://x.com/a.", "https://x.com/a…"). */
const TRAILING = new Set([".", ",", ";", ":", "!", "?", "'", '"', "’", "”", "…"]);
/** A letter, digit, mark or underscore: "xhttps://…" is part of a word, not an address. */
const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u;

/**
 * Direction controls: ALM, LRM, RLM, the embeddings and overrides (U+202A–U+202E) and the isolates (U+2066–U+2069).
 * With any of them a paragraph can read differently from where its links go ("\u202Ehttps://evil.example/ua.moc.hutlehs"
 * reads as a sheltuh.com.au address), so such a paragraph links nothing and is shown without them.
 */
const DIRECTION_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** Whether `text` holds a direction control (DIRECTION_CONTROLS). */
export function hasDirectionControl(text: string): boolean {
  return text.search(DIRECTION_CONTROLS) !== -1;
}

/** `text` without its direction controls. */
export function withoutDirectionControls(text: string): string {
  return text.replace(DIRECTION_CONTROLS, "");
}

/**
 * A host as it may be linked: ASCII letters, digits and hyphens in dot-separated labels, so it reads as it goes
 * (no look-alike letters from other scripts; those stay plain text). No port, user name or IP address: a last
 * label of digits (or 0x…) is how a URL parser recognises an IPv4 address, and "[" (IPv6) isn't allowed at all.
 */
const PLAIN_HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/i;
const IPV4_LAST_LABEL = /^(?:\d+|0x[0-9a-f]*)$/i;

/** Whether `host` (an address's authority, as written) is a plain ASCII host name. */
export function isPlainHost(host: string): boolean {
  if (!PLAIN_HOST.test(host)) return false;
  const labels = host.split(".");
  return !IPV4_LAST_LABEL.test(labels[labels.length - 1] ?? "");
}

/**
 * Whether a found address may be a link: none of the characters the web refuses in an organiser's URL
 * (URL_DISALLOWED, lib/ticketing.ts: control, invisible-format, separator and space characters, and backslashes,
 * which URL parsers read as "/"), and a plain ASCII host with no user name or port.
 */
function isLinkable(address: string): boolean {
  // "https://" alone, or with nothing but punctuation after it, isn't an address.
  if (!/^https:\/\/[^\s/?#.]/.test(address)) return false;
  if (URL_DISALLOWED.test(address)) return false;
  // The authority as written, up to the first / ? or #. A user name before the host
  // ("https://sheltuh.com.au@evil.example/") hides where it goes; so would a port or a look-alike host.
  const authority = address.slice("https://".length).split(/[/?#]/, 1)[0] ?? "";
  return isPlainHost(authority);
}

/**
 * Drops sentence punctuation and any closing bracket the address didn't open: "(https://x.com/a)" links to
 * https://x.com/a. Brackets are counted once, so a long run of ")" takes linear time.
 */
function trimClosers(address: string): string {
  const counts: Record<string, number> = { "(": 0, ")": 0, "[": 0, "]": 0 };
  for (const char of address) if (char in counts) counts[char] = (counts[char] ?? 0) + 1;
  const opens: Record<string, string> = { ")": "(", "]": "[" };
  let end = address.length;
  for (;;) {
    while (end > 0 && TRAILING.has(address[end - 1] ?? "")) end -= 1;
    const last = address[end - 1] ?? "";
    const open = opens[last];
    if (open === undefined || (counts[open] ?? 0) >= (counts[last] ?? 0)) break;
    counts[last] = (counts[last] ?? 0) - 1;
    end -= 1;
  }
  return address.slice(0, end);
}

/** Where the https links in `text` are: `[start, end)` offsets, in order. None in text with a direction control. */
export function linkSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  if (hasDirectionControl(text)) return spans;
  for (const match of text.matchAll(HTTPS_ADDRESS)) {
    const start = match.index ?? 0;
    // Only at the start of a word.
    if (start > 0 && WORD_CHAR.test(text[start - 1] ?? "")) continue;
    const address = trimClosers(match[0]);
    if (!isLinkable(address)) continue;
    spans.push({ start, end: start + address.length });
  }
  return spans;
}

/**
 * A plain string split into plain text and https links. Only https is ever a link: `http://…`, `www.…` and anything
 * else stay plain text, as typed. With a direction control anywhere: one plain segment, without the controls.
 */
export function linkSegments(text: string): LinkSegment[] {
  if (hasDirectionControl(text)) return [{ text: withoutDirectionControls(text) }];
  const out: LinkSegment[] = [];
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
 * A paragraph with the host's bold, italic and underline (formatRuns) and its https addresses as links (none in a
 * paragraph with a direction control, which is shown without them). Addresses are found in the text as shown, so one
 * is never cut short where formatting starts or ends: an address that formatting splits
 * ("https://x.example/__init__/a") stays plain text rather than linking part of it.
 */
export function paragraphSegments(paragraph: string): TextSegment[] {
  // With a direction control, no links (linkSpans) and none of the controls shown.
  if (hasDirectionControl(paragraph)) return formatRuns(withoutDirectionControls(paragraph));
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
