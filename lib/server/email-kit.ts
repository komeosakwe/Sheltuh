import { SUPPORT_EMAIL } from "@/lib/contact";
import type { InlineImage } from "./email";
import { escapeHtml } from "./email-layout";
import { EMAIL_DOTS_PATH, type EmailDisplay } from "./email-display";
import { MONO, SANS, TICKET_EMAIL_COLOURS, ticketAssetUrl, ticketFontFace, wordmarkTag } from "./email-ticket-layout";

/**
 * The one layout every email shares, to the owner's seven Dec 2026 designs
 * (docs/design/ticket-email.md, "The Dec 2026 emails"): a white 600px column,
 * 40px sides (24 on a phone); the black wordmark over a hairline; the two dots
 * beside a mono label; a Bootzy headline, shipped as a 2x PNG with plain-words
 * alt text (brand supplement §1.2: never live text; ./email-display,
 * scripts/render-email-display.ts); subheadings, names and values in Instrument
 * Sans Bold and body text in Regular (kitCopy);
 * facts in ruled rows with mono labels; black-edged rounded cards; one orange
 * button with a white label and a glow; "Need help?" and a mono footer.
 *
 * The white label on orange is 3.4:1, under AA for its size, and the site
 * itself uses black there. It is what the owner's designs show, so it's set in
 * one place (BUTTON_COLOURS).
 *
 * Self-hosted fonts (ticketFontFace), with Helvetica / Arial and Menlo /
 * Consolas / Courier New where a client ignores web fonts. Light only, and
 * every image has its own white ground, so a client that forces dark mode
 * can't lose a black mark on a dark page. Email-client safe:
 * `role="presentation"` tables, inline styles, `bgcolor` beside every
 * background, an Outlook 600px wrapper, `mso-padding-alt` on the buttons.
 * What a client may ignore only costs polish: no `box-shadow` leaves a flat
 * orange button, no `border-radius` square corners, and photos are only
 * cropped to a fixed height where `object-fit` is known to work (`@supports`,
 * in a `<style>` of its own), so they are never squashed.
 *
 * Every builder passes plain text through `escapeHtml` before it reaches
 * these helpers, except where a parameter says it takes trusted markup.
 */

export const KIT = {
  white: TICKET_EMAIL_COLOURS.white,
  black: TICKET_EMAIL_COLOURS.ink,
  orange: TICKET_EMAIL_COLOURS.signal,
  /** Muted text and labels (7.8:1 on white). */
  muted: TICKET_EMAIL_COLOURS.muted,
  /** Hairlines. */
  line: TICKET_EMAIL_COLOURS.line,
  /** Quiet fills. The designs use none; kept for the callers. */
  surface: "#f2f1ee",
  cream: "#fffae7",
} as const;

export type EmailTone = "customer" | "organiser";

const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;
const FULL = `${TABLE} width="100%"`;
/** Long words break, even in a table cell: nothing a host typed can push the column wider than a phone. */
const WRAP = "word-wrap:break-word;word-break:break-word";

/** A text style: family, size / line height, weight, colour, and anything extra. */
export function kitType(family: "sans" | "mono", size: number, line: number, weight: number, colour: string, extra = ""): string {
  return `font-family:${family === "sans" ? SANS : MONO};font-size:${size}px;line-height:${line}px;font-weight:${weight};color:${colour}${extra ? `;${extra}` : ""}`;
}

/** The designs' sans: Instrument Sans Bold, a unitless line height. */
export const kitSans = (size: number, line: number, colour: string = KIT.black, extra = "") =>
  `font-family:${SANS};font-size:${size}px;line-height:${line};font-weight:700;color:${colour}${extra ? `;${extra}` : ""};${WRAP}`;
/**
 * Body text: Instrument Sans Regular (owner, 24 Dec 2026: the designs as drawn, but no bold body text). Every
 * paragraph under a heading, the lead under a headline, the grey notes and the links in them. Headlines,
 * subheadings, event names, values in rows and on the ticket, and buttons stay Bold (kitSans).
 */
export const kitCopy = (size: number, line: number, colour: string = KIT.black, extra = "") =>
  kitSans(size, line, colour, extra).replace("font-weight:700", "font-weight:400");
/** The designs' mono: IBM Plex Mono Regular; labels are tracked capitals (KIT_CAPS). */
export const kitMono = (size: number, line: number, colour: string = KIT.muted, extra = "") =>
  `font-family:${MONO};font-size:${size}px;line-height:${line};font-weight:400;color:${colour}${extra ? `;${extra}` : ""};${WRAP}`;
/** Tracked capitals, for a label. */
export const KIT_CAPS = (tracking: string) => `letter-spacing:${tracking};text-transform:uppercase`;

/** A paragraph with no margin. `html` is trusted markup. */
export function kitP(html: string, style: string, cls = ""): string {
  return `<p${cls ? ` class="${cls}"` : ""} style="margin:0;${style}">${html}</p>`;
}

/** An underlined link in `colour`. `labelHtml` is trusted markup. */
export function kitLink(href: string, labelHtml: string, colour: string = KIT.black, extra = ""): string {
  return `<a href="${escapeHtml(href)}" style="color:${colour};text-decoration:underline${extra ? `;${extra}` : ""}">${labelHtml}</a>`;
}

/** A block with its own space above it, where a design's differs from the stack's. */
export interface KitSpaced {
  before: number;
  html: string;
}

/** Blocks one under another, `gap` px apart, or a block's own `before` (cell padding, which Outlook honours). Empty blocks are left out. */
export function kitStack(blocks: ReadonlyArray<string | KitSpaced>, gap = 32): string {
  const shown = blocks.map((b) => (typeof b === "string" ? { before: gap, html: b } : b)).filter((b) => b.html !== "");
  return (
    `<table ${FULL}>` + shown.map((b, i) => `<tr><td style="padding:${i === 0 ? 0 : b.before}px 0 0 0">${b.html}</td></tr>`).join("") + `</table>`
  );
}

// --- The page ---

/** The phone values (≤620px): the designs only narrow the sides. Short class names: Gmail clips a message over 102KB. */
const KIT_PHONE_CSS = `.kx{padding-left:24px!important;padding-right:24px!important}
.kpl{display:inline!important;max-height:none!important}
.kna{display:none!important}`;

/**
 * The photo crops, only for a client that has `object-fit`. In a `<style>` of
 * its own, last: Gmail drops a whole block that holds a rule it doesn't know.
 * Without it a photo keeps its own proportions, cut at the same height. (The
 * newline before the last brace: Supabase's templates may hold no stray "}}".)
 */
const KIT_CROP_CSS = `@supports (object-fit:cover){.ki{height:88px!important;object-fit:cover!important}.kpo{height:232px!important;object-fit:cover!important}\n}`;

export interface KitPageInput {
  /** The document title (plain text). */
  title: string;
  /** Inbox preview text (plain text), hidden in the body and padded so the inbox doesn't pull in body copy. */
  preheader: string;
  /** The site's origin: web fonts are declared only for an https one; hosted images come from it. */
  siteUrl: string;
  /** The column's contents (trusted markup), inside the 40px sides. */
  body: string;
  tone: EmailTone;
  /** More phone rules (no media query around them), e.g. the ticket's. */
  phoneCss?: string;
  /** More head markup (trusted), after the colour-scheme metas: e.g. the auth templates' format-detection. */
  head?: string;
  /** "admin": the admin emails (lib/server/email-admin-kit.ts): the same page with an Admin tag in the header. */
  variant?: "admin";
  /** An image across the column, between the header and the body. Trusted markup from kitHeroImage / kitBand. */
  hero?: string;
}

/** The header: the black wordmark, 152 wide, top left (inline `cid:`: send ticketWordmarkImage() with the email); the admin emails add their outlined tag on the right. */
function header(admin: boolean): string {
  const tag = admin
    ? `<td align="right" valign="middle"><table ${TABLE}><tr><td style="border:1.5px solid ${KIT.black};border-radius:10px;padding:5px 9px;white-space:nowrap;${kitMono(11, 1.55, KIT.black, KIT_CAPS(".14em"))}">Admin</td></tr></table></td>`
    : "";
  return `<table ${FULL}><tr><td valign="middle">${wordmarkTag(152, 34)}</td>${tag}</tr></table>`;
}

/** Stands for the site's origin in a `src` or `href`, for pieces that aren't told it; kitPage fills it in. */
export const KIT_SITE = "kit-site:";

/** The two-dot mark at `width` (22 beside a label, 26 on a ticket). Decorative. */
export function kitDots(width: 22 | 26): string {
  return `<img src="${KIT_SITE}${EMAIL_DOTS_PATH}" width="${width}" height="${width === 22 ? 7 : 8}" alt="" style="display:block;border:0;width:${width}px;height:auto">`;
}

/** The page: a 600px white column; the wordmark over a hairline, the optional image, then the body inside 40px sides (24 on a phone). */
export function kitPage({ title, preheader, siteUrl, body, phoneCss = "", head = "", variant, hero }: KitPageInput): string {
  const bg = KIT.white;
  return `<!DOCTYPE html>
<html lang="en-AU" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
${head ? `${head}\n` : ""}<title>${escapeHtml(title)}</title>
<style>
${ticketFontFace(siteUrl)}:root{color-scheme:light only;supported-color-schemes:light}
body{margin:0;padding:0}img{border:0;outline:none}a{color:${KIT.black}}
@media only screen and (max-width:620px){
${KIT_PHONE_CSS}
${phoneCss}
}
</style>
<!--[if mso]><style>body,table,td,p,a,h1,h2,span{font-family:Arial,sans-serif!important}</style><![endif]-->
<style>${KIT_CROP_CSS}</style>
</head>
<body bgcolor="${bg}" style="margin:0;padding:0;background-color:${bg};font-family:${SANS};color:${KIT.black};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px">${escapeHtml(preheader)}${"&nbsp;&zwnj;".repeat(40)}</div>
<table ${FULL} bgcolor="${bg}" style="background-color:${bg}">
<tr><td align="center" style="padding:0">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table ${FULL} bgcolor="${KIT.white}" style="width:100%;max-width:600px;background-color:${KIT.white}">
<tr><td class="kx" align="left" style="padding:40px 40px 0 40px">${header(variant === "admin")}</td></tr>
<tr><td class="kx" style="padding:28px 40px 0 40px">${RULE}</td></tr>
${hero ? `<tr><td class="kx" align="left" style="padding:32px 40px 0 40px">${hero}</td></tr>\n` : ""}<tr><td class="kx" align="left" style="padding:32px 40px 48px 40px;font-family:${SANS};color:${KIT.black}">
${body.replaceAll(`="${KIT_SITE}`, `="${escapeHtml(siteUrl.replace(/\/+$/, ""))}`)}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/** The hairline across the column. */
const RULE = `<table ${FULL}><tr><td height="1" bgcolor="${KIT.line}" style="height:1px;background-color:${KIT.line};font-size:1px;line-height:1px">&nbsp;</td></tr></table>`;

/** A photo across the column (520 wide, radius 18), height auto. Only an absolute http(s) URL; `alt` says what it shows. */
export function kitHeroImage(src: string | null, alt: string): string {
  if (!src || !/^https?:\/\//i.test(src)) return "";
  return `<img src="${escapeHtml(src)}" width="520" alt="${escapeHtml(alt)}" style="display:block;border:0;width:100%;max-width:520px;height:auto;border-radius:18px;${kitSans(14, 1.55, KIT.muted)}">`;
}

/** A Bootzy band (a repeated phrase on orange) across the column: one hosted PNG, its alt the phrase once. */
export function kitBand(siteUrl: string, band: EmailDisplay): string {
  const height = Math.round((band.height * 520) / band.width);
  return `<img src="${escapeHtml(ticketAssetUrl(siteUrl, band.path))}" width="520" height="${height}" alt="${escapeHtml(band.alt)}" style="display:block;border:0;width:100%;max-width:520px;height:auto;border-radius:18px;background-color:${KIT.orange};${kitSans(20, 1.4)}">`;
}

// --- Shared pieces ---

/** The header is kitPage's own: an empty block, kept for the builders' stacks. */
export function kitHeader(): string {
  return "";
}

/** A Bootzy headline as its PNG, in the h1 (the alt text is the heading's accessible name): its own width, or the column's when that's narrower. */
export function kitDisplay(siteUrl: string, display: EmailDisplay, cls = "kdi"): string {
  return `<img class="${cls}" src="${escapeHtml(ticketAssetUrl(siteUrl, display.path))}" width="${display.width}" height="${display.height}" alt="${escapeHtml(display.alt)}" style="display:block;border:0;width:100%;max-width:${display.width}px;height:auto;${kitSans(28, 1.15, KIT.black, "letter-spacing:-.02em")}">`;
}

/** The label over a headline: the two dots, then IBM Plex Mono 12 in tracked capitals. Plain text; `href` links it without changing how it looks. */
export function kitEyebrow(label: string, href?: string): string {
  const text = escapeHtml(label);
  return (
    `<table ${TABLE}><tr><td width="22" valign="middle" style="width:22px;padding:0 12px 0 0">${kitDots(22)}</td>` +
    `<td valign="middle" style="${kitMono(12, 1.55, KIT.black, KIT_CAPS(".14em"))}">${href ? kitBareLink(href, text) : text}</td></tr></table>`
  );
}

export interface KitIntroOptions {
  /** The Bootzy headline (./email-display) and the site it's hosted on. Without it, the heading is live Instrument Sans Bold. */
  display?: { siteUrl: string; image: EmailDisplay };
  /** The line under the headline (plain text). With `display`, `heading` is the line when this is absent. */
  summary?: string;
  /** Where the label links to (it looks the same). */
  eyebrowHref?: string;
  /** The line's size: "title" (22, the invite's; the default), "line" (18, the ticket's) or "lead" (17.5, the admin emails'). */
  summarySize?: "title" | "line" | "lead";
}

const SUMMARY_STYLE = {
  title: () => `${kitSans(22, 1.15, KIT.black, "letter-spacing:-.02em")};padding-top:22px`,
  line: () => `${kitCopy(18, 1.55)};padding-top:16px`,
  lead: () => `${kitCopy(17.5, 1.55)};padding-top:16px`,
} as const;

const introSummary = (heading: string, options: KitIntroOptions) =>
  options.summary ?? (options.display && heading !== options.display.image.alt ? heading : "");

/**
 * The intro: the label with its dots (left out when empty), the headline 18px under it (one Bootzy PNG, or
 * Instrument Sans Bold capitals without one) and the line under that. With a Bootzy headline, `heading` (the
 * email's own words) becomes the line unless one is given, so nothing it said is lost. Plain text.
 */
export function kitIntro(eyebrow: string, heading: string, options: KitIntroOptions = {}): string {
  const summary = introSummary(heading, options);
  const h1 = options.display
    ? `<h1 style="margin:0">${kitDisplay(options.display.siteUrl, options.display.image)}</h1>`
    : `<h1 style="margin:0;${kitSans(28, 1.06, KIT.black, "letter-spacing:-.02em;text-transform:uppercase")}">${escapeHtml(heading)}</h1>`;
  return (
    kitStack([eyebrow ? kitEyebrow(eyebrow, options.eyebrowHref) : "", h1], 18) +
    (summary ? kitP(escapeHtml(summary), SUMMARY_STYLE[options.summarySize ?? "title"]()) : "")
  );
}

/** The intro's words as plain text: the label, the headline's words, the line under it. */
export function kitIntroText(eyebrow: string, heading: string, options: KitIntroOptions = {}): string[] {
  const summary = introSummary(heading, options);
  return [...(eyebrow ? [eyebrow] : []), options.display ? options.display.image.alt : heading, ...(summary ? [summary] : [])];
}

/**
 * Body copy, 16 on 1.55; `lead` (and `host`, a host's own words): 17.5, the paragraph under the headline; `muted`:
 * 15 in grey, the quieter lines ("Didn't ask for this?"). `html` is trusted markup.
 */
export function kitText(html: string, options: { muted?: boolean; host?: boolean; lead?: boolean } = {}): string {
  if (options.host || options.lead) return kitP(html, kitCopy(17.5, 1.55));
  return kitP(html, options.muted ? kitCopy(15, 1.55, KIT.muted) : kitCopy(16, 1.55));
}

/** A section line that states times. Drawn like every other line now; kept for the callers. */
export interface KitMonoLine {
  mono: string;
}

/** The label over a section ("The essentials"): mono 11.5, grey, tracked capitals, a heading for screen readers. Plain text. */
export function kitSectionHead(title: string): string {
  return `<h2 style="margin:0;${kitMono(11.5, 1.55, KIT.muted, KIT_CAPS(".14em"))}">${escapeHtml(title)}</h2>`;
}

/** The ruled box the designs set facts in: a 1px black line over and under. `rows` are trusted `<tr>`s. */
const ruled = (rows: string) => `<table ${FULL} style="table-layout:fixed;border-top:1px solid ${KIT.black};border-bottom:1px solid ${KIT.black}">${rows}</table>`;
/** The hairline between two rows. */
const between = (i: number) => (i === 0 ? "" : `border-top:1px solid ${KIT.line};`);

export interface KitRow {
  /** Plain text. */
  label: string;
  /** Trusted markup. */
  html: string;
}

/** Facts in ruled rows ("Tickets", "When"): a mono label in a 132px column, the value beside it in Bold 16.5. */
export function kitRows(rows: ReadonlyArray<KitRow>): string {
  if (rows.length === 0) return "";
  return ruled(
    rows
      .map(
        (r, i) =>
          `<tr><td width="132" valign="top" style="width:132px;${between(i)}padding:14px 20px 14px 0;${kitMono(11.5, 1.55, KIT.muted, KIT_CAPS(".12em"))}">${escapeHtml(r.label)}</td>` +
          `<td valign="top" style="${between(i)}padding:13px 0;${kitSans(16.5, 1.4)}">${r.html}</td></tr>`,
      )
      .join(""),
  );
}

/** A quieter line inside a row's value or a card (a link, an address): 15, 4px under the line before. `html` is trusted markup. */
export function kitRowLine(html: string, colour: string = KIT.black): string {
  return `<div style="${kitCopy(15, 1.55, colour)};padding-top:4px">${html}</div>`;
}

/** Lines in ruled rows, one a row. Lines are trusted markup. */
export function kitBullets(linesHtml: ReadonlyArray<string | KitMonoLine>): string {
  if (linesHtml.length === 0) return "";
  return ruled(linesHtml.map((line, i) => `<tr><td valign="top" style="${between(i)}padding:13px 0;${kitCopy(16, 1.55)}">${typeof line === "string" ? line : line.mono}</td></tr>`).join(""));
}

/** A section ("Before you go", "How it works", "What this means", …): its label, then its lines in ruled rows. Lines are trusted markup. */
export function kitNotice(title: string, linesHtml: ReadonlyArray<string | KitMonoLine>): string {
  return kitStack([kitSectionHead(title), kitBullets(linesHtml)], 14);
}

export type KitIcon = "calendar" | "pin" | "info";

export interface KitDetailRow {
  icon: KitIcon;
  /** Plain text. */
  title: string;
  /** Plain text, under the title. */
  lines?: ReadonlyArray<string>;
  /** The link under the lines (trusted markup), e.g. calendar links. */
  linkHtml?: string;
  /** Kept for the callers: the designs set every value in Instrument Sans. */
  mono?: boolean;
  /** The row's label (else When / Where by icon; an info row's comes from its title). */
  label?: string;
}

/** A row's label and its value: "When", "Where", or an info row's own ("Hosted by X" → "Host" / "X"). */
function detailLabel(r: KitDetailRow): { label: string; title: string } {
  if (r.label) return { label: r.label, title: r.title };
  if (r.icon === "calendar") return { label: "When", title: r.title };
  if (r.icon === "pin") return { label: "Where", title: r.title };
  const hosted = /^Hosted by (.+)$/.exec(r.title);
  return hosted ? { label: "Host", title: hosted[1] } : { label: r.title, title: "" };
}

/** The When / Where / Event info / Host rows (kitRows): the value, its lines, then the link. `siteUrl` is kept for the callers. */
export function kitDetails(_siteUrl: string, rows: ReadonlyArray<KitDetailRow>): string {
  return kitRows(
    rows.map((r) => {
      const { label, title } = detailLabel(r);
      // An info row's lines are body text ("Questions about the event? Ask the host."); a time or an address is a value.
      const line = (l: string, i: number) =>
        r.icon !== "info" ? `<div>${escapeHtml(l)}</div>` : i === 0 && !title ? `<div style="${kitCopy(16.5, 1.4)}">${escapeHtml(l)}</div>` : kitRowLine(escapeHtml(l));
      return { label, html: (title ? `<div>${escapeHtml(title)}</div>` : "") + (r.lines ?? []).map(line).join("") + (r.linkHtml ? kitRowLine(r.linkHtml, KIT.muted) : "") };
    }),
  );
}

export interface KitButton {
  label: string;
  href: string;
  /** The orange call to action, the white outlined one, or a black one (a second strong action). */
  kind: "primary" | "secondary" | "dark";
  /** A shorter label on a phone. */
  phoneLabel?: string;
  /** Kept for the callers: a button on its own has the arrow, at every width. */
  phoneArrow?: boolean;
  /** Kept for the callers: the designs have one size of button. */
  large?: boolean;
}

/** The old arrow icon, still shipped for the emails already sent; the designs' arrow is a character in the label. */
export const KIT_ARROW_PATH = "/email/icons/arrow-right-black.png";
/** The arrow inline (`cid:`), kept for callers that still attach it. */
export const KIT_ARROW_CID = "arrow-right@sheltuh.com.au";
/** The same PNG as public/email/icons/arrow-right-black.png (a test keeps them equal). */
export const KIT_ARROW_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAYAAACM/rhtAAAAZ0lEQVR42u3YOwoAIRAE0b7d3P8ansBMEWbBwMRAadYqmPyBiB+JiGguJJWccAQOWMupjsgZaImMRIEECRIkyMPIWJwKJ2cbeRP3TfkV0H6Jn9zJ4MCBA/fCjcX+2Wn/cLf/+iCi23UCwO4hGYWoYAAAAABJRU5ErkJggg==";

/** The arrow's inline attachment. */
export function kitArrowImage(): InlineImage {
  return { cid: KIT_ARROW_CID, contentType: "image/png", content: Buffer.from(KIT_ARROW_PNG_BASE64, "base64"), filename: "arrow.png" };
}

/** The orange button's label is white because the owner's designs show it (3.4:1); black there would be 6.2:1, the site's own rule. */
const BUTTON_COLOURS = {
  primary: { bg: KIT.orange, fg: KIT.white },
  secondary: { bg: KIT.white, fg: KIT.black },
  dark: { bg: KIT.black, fg: KIT.white },
} as const;

/** One button, as wide as its label: radius 14, Bold 16/20, 52px tall; the orange one glows where `box-shadow` works; the outlined one has a 1.5px black edge. */
function button(b: KitButton, arrow: boolean): string {
  const c = BUTTON_COLOURS[b.kind];
  const outlined = b.kind === "secondary";
  const pad = outlined ? "14px 26px" : "16px 28px";
  const edge = outlined ? `border:1.5px solid ${KIT.black};` : "";
  const glow = b.kind === "primary" ? "box-shadow:0 8px 24px rgba(255,72,0,.38);" : "";
  const label = b.phoneLabel
    ? `<span class="kna">${escapeHtml(b.label)}</span><!--[if !mso]><!--><span style="display:none;max-height:0;overflow:hidden" class="kpl">${escapeHtml(b.phoneLabel)}</span><!--<![endif]-->`
    : escapeHtml(b.label);
  return (
    `<table ${TABLE}><tr><td align="center" bgcolor="${c.bg}" style="background-color:${c.bg};${edge}border-radius:14px;${glow}mso-padding-alt:${pad}">` +
    `<a class="${b.kind === "primary" ? "kbp" : "kbs"}" href="${escapeHtml(b.href)}" style="display:inline-block;padding:${pad};font-family:${SANS};font-size:16px;line-height:20px;font-weight:700;color:${c.fg};text-decoration:none;border-radius:14px">${label}${arrow ? `<span aria-hidden="true">&nbsp;&#8594;</span>` : ""}</a>` +
    `</td></tr></table>`
  );
}

/**
 * The buttons, on the left (`centre`: in the middle). One on its own ends in an arrow; two sit side by side
 * without, 4px apart, and wrap one under the other where they don't fit. The row carries a few px under it, as the
 * designs' line boxes do. Outlook gets them in cells. `siteUrl`, `hug` and `inlineArrow` are kept for the callers.
 */
export function kitButtons(
  _siteUrl: string,
  buttons: ReadonlyArray<KitButton>,
  options: { hug?: boolean; centre?: boolean; inlineArrow?: boolean } = {},
): string {
  if (buttons.length === 0) return "";
  const align = options.centre ? ' align="center"' : "";
  if (buttons.length === 1) {
    return `<table ${TABLE}${align}${options.centre ? ' style="margin:0 auto"' : ""}><tr><td style="padding:0 0 6px 0">${button(buttons[0], buttons[0].kind === "primary")}</td></tr></table>`;
  }
  return (
    `<table ${FULL}><tr><td${align} style="font-size:0;line-height:0">` +
    `<!--[if mso]><table ${TABLE}><tr><td><![endif]-->` +
    buttons
      .map((b) => `<div style="display:inline-block;vertical-align:middle;margin:0 4px 8px 0">${button(b, false)}</div>`)
      .join(`<!--[if mso]></td><td width="8">&nbsp;</td><td><![endif]-->`) +
    `<!--[if mso]></td></tr></table><![endif]-->` +
    `</td></tr></table>`
  );
}

export interface KitSummaryRow {
  /** Plain text. */
  label: string;
  /** Plain text. */
  value: string;
  /** Kept for the callers: the designs set every value in Instrument Sans. */
  mono?: boolean;
}

/** The order / refund summary: the section label, the rows (kitRows) with the total last, then the notes (15, grey). */
export function kitSummary(input: { title: string; rows: ReadonlyArray<KitSummaryRow>; total: KitSummaryRow; notes?: ReadonlyArray<string> }): string {
  return kitStack(
    [
      kitSectionHead(input.title),
      kitRows([...input.rows, input.total].map((r) => ({ label: r.label, html: escapeHtml(r.value) }))),
      ...(input.notes ?? []).map((n) => kitText(escapeHtml(n), { muted: true })),
    ],
    14,
  );
}

/** The share line's words, as the ticket design writes them. */
export const KIT_TELL_A_FRIEND = "tell a friend to tell a friend.";

/** "tell a friend to tell a friend." (Bold 18), as the ticket design draws it; with `links`, those under it (15, underlined, " · " between). */
export function kitTellAFriend(links: ReadonlyArray<{ label: string; href: string }> = []): string {
  return (
    kitP(KIT_TELL_A_FRIEND, kitSans(18, 1.55)) +
    (links.length ? kitP(links.map((l) => kitLink(l.href, escapeHtml(l.label))).join(" &middot; "), `${kitCopy(15, 1.55, KIT.muted)};padding-top:8px`) : "")
  );
}

/** A link without an underline. `labelHtml` is trusted markup. */
export function kitBareLink(href: string, labelHtml: string, colour: string = KIT.black): string {
  return `<a href="${escapeHtml(href)}" style="color:${colour};text-decoration:none">${labelHtml}</a>`;
}

/** The help line as plain text. The same in both tones. */
export const kitHelpText: (tone: EmailTone) => string = () => `Need help? ${SUPPORT_EMAIL}`;

/** The brand line. */
export const KIT_TAGLINE = "Find your place, find your people.";

export interface KitFooterInput {
  siteUrl: string;
  /** The email's tone (the footer itself is the same in both). */
  tone: EmailTone;
  /** Why the reader got this email (plain text); no line when absent. */
  reason?: string;
  /** An unsubscribe-type link, e.g. "Stop these emails": after the reason, then `after`. */
  reasonLink?: { label: string; href: string; after?: string };
  /** More links on a line of their own under the reason (underlined, " · " between): e.g. "Report this message". */
  links?: ReadonlyArray<{ label: string; href: string }>;
  /** "Need help? support@…" above the hairline (on by default). */
  help?: boolean;
  /** The line the links follow (KIT_COMPANY_LINE by default). */
  line?: string;
}

function footerLinks(siteUrl: string) {
  const site = siteUrl.replace(/\/+$/, "");
  return [
    { label: "Privacy policy", href: `${site}/privacy` },
    { label: "Terms", href: `${site}/terms` },
    { label: "Help centre", href: `${site}/help` },
  ];
}

/** The footer's own line. No legal name or number: the owner hasn't given one. */
export const KIT_COMPANY_LINE = "Sheltüh · Melbourne";

/**
 * The footer: "Need help?" with the support address; 48px down, a hairline; the wordmark (104 wide), then in mono
 * 11.5 grey "Sheltüh · Melbourne · Privacy policy · Terms · Help centre", why the reader got this with any
 * unsubscribe link, and any more links.
 */
export function kitFooter({ siteUrl, reason, reasonLink, links, help = true, line = KIT_COMPANY_LINE }: KitFooterInput): string {
  const small = (html: string) => `<div style="${kitMono(11.5, 1.7)};padding-top:14px">${html}</div>`;
  const link = (l: { label: string; href: string }) => kitLink(l.href, escapeHtml(l.label), KIT.muted);
  const why = [reason ? escapeHtml(reason) : "", reasonLink ? `${link(reasonLink)}${escapeHtml(reasonLink.after ?? "")}` : ""].filter(Boolean).join(" ");
  const foot =
    `<table ${FULL}><tr><td style="border-top:1px solid ${KIT.line};padding:24px 0 0 0">` +
    wordmarkTag(104, 24) +
    small([escapeHtml(line), ...footerLinks(siteUrl).map(link)].join(" &nbsp;&middot;&nbsp; ")) +
    (why ? small(why) : "") +
    (links?.length ? small(links.map(link).join(" &nbsp;&middot;&nbsp; ")) : "") +
    `</td></tr></table>`;
  return help ? kitStack([kitText(`Need help? ${kitLink(`mailto:${SUPPORT_EMAIL}`, escapeHtml(SUPPORT_EMAIL))}`, { muted: true }), foot], 48) : foot;
}

/** The footer as plain text. */
export function kitFooterText({ siteUrl, reason, reasonLink, links, line = KIT_COMPANY_LINE }: KitFooterInput): string {
  return [
    ...(reason ? [reason] : []),
    ...(reasonLink ? [`${reasonLink.label}${(reasonLink.after ?? "").replace(/\.$/, "")}: ${reasonLink.href}`] : []),
    ...(links ?? []).map((l) => `${l.label}: ${l.href}`),
    footerLinks(siteUrl)
      .map((l) => `${l.label}: ${l.href}`)
      .join(" · "),
    line,
  ].join("\n");
}

// --- Event pieces ---

export interface KitEventSummaryInput {
  siteUrl: string;
  /** Plain text. */
  title: string;
  /** "Sun 13 Dec" or "Sat 14 Nov · 5–9 pm" (the mono line). */
  dateLine: string;
  /** "Interconnect Studio · Coburg North". */
  venueLine: string;
  /** The event image's absolute https URL, or null (no image cell). */
  imageUrl: string | null;
  /** The photo's subject, as CSS `object-position` ("40% 25%"), where the client crops it. */
  imageFocus?: string | null;
  /** "View event" under the lines (underlined). */
  viewLink?: { label: string; href: string };
  /** A deadline line at the foot of the card: "Confirm by Sat 14 Nov, 3:12 pm" (mono, black). */
  deadline?: string;
  /** The title is the email's h1 (the holder message, which has no headline). */
  heading?: boolean;
}

/** The event card: a 1.5px black edge, radius 22; the 88px photo (radius 14) beside `textHtml` (trusted markup). */
function eventCard(imageUrl: string | null, imageFocus: string | null | undefined, textHtml: string): string {
  const image = imageUrl
    ? `<td width="88" valign="middle" style="width:88px;padding:14px 0 14px 14px"><div style="width:88px;max-height:88px;overflow:hidden;border-radius:14px">` +
      `<img class="ki" src="${escapeHtml(imageUrl)}" width="88" alt="" style="display:block;border:0;width:88px;height:auto;border-radius:14px${imageFocus ? `;object-position:${imageFocus}` : ""}"></div></td>`
    : "";
  return (
    `<table ${FULL} bgcolor="${KIT.white}" style="background-color:${KIT.white};border:1.5px solid ${KIT.black};border-radius:22px;border-collapse:separate"><tr>${image}` +
    `<td valign="middle" style="padding:${image ? "14px" : "18px 20px"}">${textHtml}</td></tr></table>`
  );
}

const CARD_LINE = () => kitMono(11.5, 1.55, KIT.muted, KIT_CAPS(".12em"));
/** The card's title: Bold 21 capitals. `html` is trusted markup. */
const cardTitle = (html: string, heading = false, first = false) => {
  const style = `margin:0;${kitSans(21, 1.08, KIT.black, "letter-spacing:-.02em;text-transform:uppercase")}${first ? "" : ";padding-top:6px"}`;
  return heading ? `<h1 style="${style}">${html}</h1>` : `<p style="${style}">${html}</p>`;
};

/** The event card ("Confirm your free tickets"): the date in mono, the title in capitals, the venue; then an optional link and deadline. */
export function kitEventSummary(card: KitEventSummaryInput): string {
  return eventCard(
    card.imageUrl,
    card.imageFocus,
    (card.dateLine ? kitP(escapeHtml(card.dateLine), CARD_LINE()) : "") +
      cardTitle(escapeHtml(card.title), card.heading, !card.dateLine) +
      (card.venueLine ? kitP(escapeHtml(card.venueLine), `${kitSans(15, 1.55)};padding-top:6px`) : "") +
      (card.viewLink ? kitP(kitLink(card.viewLink.href, escapeHtml(card.viewLink.label)), `${kitCopy(15, 1.55)};padding-top:6px`) : "") +
      (card.deadline ? kitP(escapeHtml(card.deadline), `${kitMono(11.5, 1.55, KIT.black)};padding-top:6px`) : ""),
  );
}

/** The event card as plain text: the title, the date line, the venue line, the deadline. */
export function kitEventSummaryText(card: Pick<KitEventSummaryInput, "title" | "dateLine" | "venueLine" | "deadline" | "viewLink">): string[] {
  return [
    card.title,
    ...(card.dateLine ? [card.dateLine] : []),
    ...(card.venueLine ? [card.venueLine] : []),
    ...(card.deadline ? [card.deadline] : []),
    ...(card.viewLink ? [`${card.viewLink.label}: ${card.viewLink.href}`] : []),
  ];
}

/**
 * A host's message: a 40px black tile with their initial, 12px across their name (Bold 20) over the mono meta line
 * ("Message from the host · Fri 11 Dec, 4:10 pm"); then their paragraphs (17.5), the message's own line breaks
 * kept. Plain text in, escaped here.
 */
export function kitOrganiserMessage(input: { name: string; meta: string; paragraphs: ReadonlyArray<string> }): string {
  const initial = ([...input.name.trim()][0] ?? "?").toUpperCase();
  return kitStack(
    [
      `<table ${TABLE}><tr>` +
        `<td width="40" valign="middle" style="width:40px;padding:0 12px 0 0"><table ${TABLE}><tr><td width="40" height="40" align="center" valign="middle" bgcolor="${KIT.black}" style="width:40px;height:40px;background-color:${KIT.black};border-radius:14px;text-align:center;${kitSans(18, 1.2, KIT.white)}">${escapeHtml(initial)}</td></tr></table></td>` +
        `<td valign="middle">${kitP(escapeHtml(input.name), kitSans(20, 1.2, KIT.black, "letter-spacing:-.02em"))}${kitP(escapeHtml(input.meta), `${kitMono(11.5, 1.55)};padding-top:2px`)}</td>` +
        `</tr></table>`,
      kitStack(input.paragraphs.map((para) => kitText(escapeHtml(para).replace(/\n/g, "<br>"), { host: true })), 18),
    ],
    24,
  );
}

export interface KitStep {
  title: string;
  description: string;
  link?: { label: string; href: string };
}

const stepNumber = (i: number) => String(i + 1).padStart(2, "0");

/** Numbered steps ("The essentials") in ruled rows: the number in mono 12 in a 44px column; the title Bold 20 over the description (16) and an optional link (15). */
export function kitNumberedCards(steps: ReadonlyArray<KitStep>): string {
  return ruled(
    steps
      .map(
        (st, i) =>
          `<tr><td width="44" valign="top" style="width:44px;${between(i)}padding:22px 0;${kitMono(12, 1.55, KIT.muted, "letter-spacing:.1em")}">${stepNumber(i)}</td>` +
          `<td valign="top" style="${between(i)}padding:20px 0 22px 0">` +
          kitP(escapeHtml(st.title), kitSans(20, 1.55, KIT.black, "letter-spacing:-.02em")) +
          kitP(escapeHtml(st.description), `${kitCopy(16, 1.55)};padding-top:8px`) +
          (st.link ? kitP(kitLink(st.link.href, escapeHtml(st.link.label)), `${kitCopy(15, 1.55)};padding-top:8px`) : "") +
          `</td></tr>`,
      )
      .join(""),
  );
}

/** "More from people you follow": the section label, then the names as underlined links, " · " between. `chips` are plain text. */
export function kitChips(label: string, chips: ReadonlyArray<{ label: string; href: string }>): string {
  return kitStack([kitSectionHead(label), kitText(chips.map((c) => kitLink(c.href, escapeHtml(c.label))).join(" &middot; "))], 14);
}

/** A lone underlined link line: "Unfollow Here & Now Collective". Plain-text label. */
export function kitLinkLine(label: string, href: string): string {
  return kitP(kitLink(href, escapeHtml(label)), kitCopy(15, 1.55));
}

/** A photo across the column (520 wide, radius 18, height auto). */
export function kitPhoto(src: string, alt: string): string {
  return kitHeroImage(src, alt);
}

// --- The compact ticket card (the reminder) ---

export interface KitTicketCardInput {
  /** "Sat 14 Nov · 5–9 pm" (plain text). */
  dateLine: string;
  title: string;
  venue: string;
  /** The event image's absolute https URL, or null (no image cell). */
  imageUrl: string | null;
  imageFocus?: string | null;
  /** The title as a link (the event's page). */
  href?: string;
  /** An optional holder line: "Sam Lee · Second release" and "1 of 1". */
  holder?: { name: string; count: string };
}

/** The reminder's ticket: the event card, with the holder line at its foot. */
export function kitTicketCard(card: KitTicketCardInput): string {
  const title = card.href ? kitLink(card.href, escapeHtml(card.title), KIT.black, "text-decoration:none") : escapeHtml(card.title);
  return eventCard(
    card.imageUrl,
    card.imageFocus,
    (card.dateLine ? kitP(escapeHtml(card.dateLine), CARD_LINE()) : "") +
      cardTitle(title, false, !card.dateLine) +
      (card.venue ? kitP(escapeHtml(card.venue), `${kitSans(15, 1.55)};padding-top:6px`) : "") +
      (card.holder ? kitP(`${escapeHtml(card.holder.name)} &middot; ${escapeHtml(card.holder.count)}`, `${kitCopy(15, 1.55, KIT.muted)};padding-top:6px`) : ""),
  );
}

// --- Organiser pieces ---

export interface KitHeroInput {
  eyebrow: string;
  line1: string;
  line2: string;
  photo?: { src: string; alt: string };
  display?: { siteUrl: string; image: EmailDisplay };
}

/** The hero's second line: line 2, both lines when the headline is a short form of line 1, or nothing when the headline says both. */
function heroSummary(input: KitHeroInput): string {
  if (!input.display) return input.line2;
  const { alt } = input.display.image;
  const both = `${input.line1} ${input.line2}`;
  return alt === both ? "" : alt === input.line1 ? input.line2 : both;
}

/** The organiser emails' intro: the label, the Bootzy headline when one is given (else line 1 in live type), the line under it, and an optional photo across the column. */
export function kitHero(input: KitHeroInput): string {
  return kitStack(
    [
      kitIntro(input.eyebrow, input.display ? input.display.image.alt : input.line1, { ...(input.display ? { display: input.display } : {}), summary: heroSummary(input) }),
      input.photo ? kitPhoto(input.photo.src, input.photo.alt) : "",
    ],
    28,
  );
}

/** The hero's words as plain text. */
export function kitHeroText(input: Omit<KitHeroInput, "photo">): string[] {
  const summary = heroSummary(input);
  return [input.eyebrow.toUpperCase(), input.display ? input.display.image.alt : input.line1, ...(summary ? [summary] : [])];
}

/** The greeting and paragraphs, 17.5, 14px apart. Plain text. */
export function kitBody(greeting: string, paragraphs: ReadonlyArray<string>): string {
  return kitStack([greeting, ...paragraphs].filter((p) => p !== "").map((p) => kitText(escapeHtml(p), { lead: true })), 14);
}

/** A steps section: its label, an optional heading (Bold 22), then the numbered steps. */
export function kitSteps(input: { eyebrow?: string; heading?: string; steps: ReadonlyArray<KitStep> }): string {
  return kitStack(
    [
      input.eyebrow ? kitSectionHead(input.eyebrow) : "",
      input.heading ? kitP(escapeHtml(input.heading), kitSans(22, 1.15, KIT.black, "letter-spacing:-.02em")) : "",
      kitNumberedCards(input.steps),
    ],
    14,
  );
}

/** The steps as plain text: "01 Title", the description, the link. */
export function kitStepsText(input: { eyebrow?: string; heading?: string; steps: ReadonlyArray<KitStep> }): string {
  return [
    ...(input.eyebrow ? [input.eyebrow.toUpperCase()] : []),
    ...(input.heading ? [input.heading] : []),
    "",
    input.steps
      .map((s, i) => [`${stepNumber(i)} ${s.title}`, `   ${s.description}`, ...(s.link ? [`   ${s.link.label}: ${s.link.href}`] : [])].join("\n"))
      .join("\n\n"),
  ].join("\n");
}

/** Figures in ruled rows (kitRows): the label, then the value. Plain text. */
export function kitStats(tiles: ReadonlyArray<{ value: string; label: string }>): string {
  return kitRows(tiles.map((t) => ({ label: t.label, html: escapeHtml(t.value) })));
}

/** The sign-off, two lines. Plain text. */
export function kitSignOff(line1: string, line2: string): string {
  return kitText(`${escapeHtml(line1)}<br>${escapeHtml(line2)}`, { lead: true });
}
