import { formatRuns, type TextRun } from "~/shared";

/** A stretch of a host's text: plain, or an https link (`href`, the same as the text). */
export interface TextSegment extends TextRun {
  href?: string;
}

/** An https address as written in running text: up to the next space, quote or angle bracket. */
const HTTPS_ADDRESS = /https:\/\/[^\s<>"'`]+/g;
/** Punctuation that ends a sentence rather than the address ("see https://x.com/a."). */
const TRAILING = /[.,;:!?'"’”]+$/;

/** Drops a closing bracket the address didn't open: "(https://x.com/a)" links to https://x.com/a. */
function trimClosers(address: string): string {
  let out = address.replace(TRAILING, "");
  for (const [open, close] of [["(", ")"], ["[", "]"]] as const) {
    while (out.endsWith(close) && out.split(open).length < out.split(close).length) out = out.slice(0, -1).replace(TRAILING, "");
  }
  return out;
}

/**
 * A plain string split into plain text and https links. Only https is ever a link (plan §2.4): `http://…`, `www.…`
 * and anything else stay plain text, as typed.
 */
export function linkSegments(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  let at = 0;
  for (const match of text.matchAll(HTTPS_ADDRESS)) {
    const address = trimClosers(match[0]);
    // "https://" alone, or with nothing but punctuation after it, isn't an address.
    if (!/^https:\/\/[^\s/?#.]/.test(address)) continue;
    const start = match.index ?? 0;
    if (start > at) out.push({ text: text.slice(at, start) });
    out.push({ text: address, href: address });
    at = start + address.length;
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
 * A paragraph as the app shows it: the host's bold, italic and underline (the web's formatRuns), and within
 * each run, its https addresses as links.
 */
export function paragraphSegments(paragraph: string): TextSegment[] {
  return formatRuns(paragraph).flatMap((run) => linkSegments(run.text).map((part) => ({ ...run, ...part })));
}
