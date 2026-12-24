import type { EmailDisplay } from "./email-display";
import { escapeHtml } from "./email-layout";
import {
  kitBareLink,
  KIT,
  KIT_COMPANY_LINE,
  KIT_SITE,
  kitButtons,
  kitFooter,
  kitIntro,
  kitNotice,
  kitP,
  kitPage,
  kitRowLine,
  kitRows,
  kitSectionHead,
  type KitSpaced,
  kitStack,
  kitType,
} from "./email-kit";

/**
 * The admin and ops emails, on the shared layout (lib/server/email-kit.ts) as the owner's three admin designs draw
 * it: the outlined "Admin" tag in the header; the label with its dots; the headline (a Bootzy PNG where the words
 * are fixed, live type where they name an order or an event) and a lead; the facts in ruled rows; one or two
 * buttons; the "In Admin: Admin → …" path; and the footer with why the reader got it.
 *
 * Every image is the brand's own and the same for everyone (the inline wordmark; the dots and headlines from the
 * site): nothing about the reader, so nothing that tracks. Every builder escapes plain text before it reaches these
 * helpers, except where a parameter says it takes trusted markup.
 */

const WRAP = "overflow-wrap:break-word;word-wrap:break-word;word-break:break-word";

/** What a status means: orange (needs a person), green (done), black (a heads-up). The designs draw every label's dots in black; the callers still say which. */
export const ADMIN_DOT = { orange: KIT.orange, green: "#2e6b3a", black: KIT.black } as const;
export type AdminDot = keyof typeof ADMIN_DOT;

/** The page. `blocks`: the column's (trusted markup), 24px apart or by their own `before`. */
export function adminPage(input: { title: string; preheader: string; siteUrl: string; blocks: ReadonlyArray<string | KitSpaced> }): string {
  return kitPage({
    title: input.title,
    preheader: input.preheader,
    siteUrl: input.siteUrl,
    tone: "organiser",
    variant: "admin",
    body: kitStack(input.blocks, 24),
  });
}

/** The header (the wordmark and the "Admin" tag) is kitPage's own (variant "admin"): an empty block, kept for the builders' stacks. */
export function adminHeader(): string {
  return "";
}

/** The alert banner: radius 14, Bold 16: orange with black text (a payment problem) or black with white (a surge). Plain text. */
export function adminBanner(text: string, tone: "orange" | "black"): string {
  const bg = tone === "orange" ? KIT.orange : KIT.black;
  const fg = tone === "orange" ? KIT.black : KIT.white;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td bgcolor="${bg}" style="background-color:${bg};border-radius:14px;padding:14px 20px;${kitType("sans", 16, 24, 700, fg, WRAP)}">${escapeHtml(text)}</td></tr></table>`;
}

/** The label with its dots, the headline (`display`: its Bootzy PNG, for fixed words) and an optional lead. Plain text. */
export function adminIntro(input: { dot: AdminDot; status: string; heading: string; lead?: string; display?: { siteUrl: string; image: EmailDisplay } }): string {
  return kitIntro(input.status, input.heading, { ...(input.display ? { display: input.display } : {}), summary: input.lead ?? "", summarySize: "lead" });
}

export interface AdminRow {
  /** Plain text. */
  label: string;
  /** Plain text. */
  value: string;
  /** Kept for the callers: the designs set every value in Instrument Sans. */
  mono?: boolean;
  /** Our own link under the value (plain-text label). */
  link?: { label: string; href: string };
  /** Where the value itself links to; it looks the same. The plain text prints the address after it. */
  href?: string;
}

/** Label / value rows (kitRows). */
export function adminRows(rows: ReadonlyArray<AdminRow>): string {
  return kitRows(
    rows.map((r) => ({
      label: r.label,
      html:
        (r.href ? kitBareLink(r.href, escapeHtml(r.value)) : escapeHtml(r.value)) +
        (r.link ? kitRowLine(`<a href="${escapeHtml(r.link.href)}" style="color:${KIT.black};text-decoration:underline">${escapeHtml(r.link.label)}</a>`) : ""),
    })),
  );
}

/**
 * The rows under a caption, 12px apart: the admin emails' "As submitted by
 * the organiser:", so an organiser's own text never reads as ours.
 */
export function adminSubmittedRows(caption: string, rows: ReadonlyArray<AdminRow>): string {
  if (rows.length === 0) return "";
  return kitStack([kitSectionHead(caption), adminRows(rows)], 12);
}

/** A section of lines ("What changed", "What to do"): its label, then the lines in ruled rows. Plain text. */
export function adminBox(title: string, lines: ReadonlyArray<string>): string {
  return kitNotice(title, lines.map(escapeHtml));
}

export interface AdminButton {
  label: string;
  href: string;
  kind: "primary" | "secondary";
}

/** One button, with its arrow, or two side by side (kitButtons). */
export function adminButtons(buttons: ReadonlyArray<AdminButton>): string {
  return kitButtons("", buttons);
}

/** "In Admin: Admin → Events → Waiting for review" (mono 11.5, grey). Plain text. */
export function adminPath(path: string): string {
  return kitP(escapeHtml(`In Admin: ${path}`), kitType("mono", 11.5, 18, 400, KIT.muted, WRAP));
}

export interface AdminFooterOptions {
  /** "Need help?" above the footer, and the public line instead of the admin one: the two emails the designs draw so. */
  publicLine?: boolean;
}

/** The admin footer: the shared one with the admin line and why the reader got the email. Plain text. */
export function adminFooter(reason: string, { publicLine = false }: AdminFooterOptions = {}): string {
  return kitFooter({ siteUrl: KIT_SITE, tone: "organiser", reason, help: publicLine, line: publicLine ? KIT_COMPANY_LINE : ADMIN_FOOTER_LINE });
}

export const ADMIN_FOOTER_LINE = "Sheltüh · Admin · Naarm / Melbourne";

/** The rows as plain text: "Label: value", and a row's link after it. */
export function adminRowsText(rows: ReadonlyArray<AdminRow>): string[] {
  return rows.map((r) => `${r.label}: ${r.value}${r.link ? ` (${r.link.href})` : r.href ? ` (${r.href})` : ""}`);
}
