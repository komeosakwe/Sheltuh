import { SUPPORT_EMAIL } from "@/lib/contact";
import type { InlineImage } from "./email";
import { escapeHtml } from "./email-layout";
import type { EmailDisplay } from "./email-display";
import { MONO, SANS, ticketAssetUrl, ticketFontFace, wordmarkTag } from "./email-ticket-layout";

/**
 * The one layout every email shares: the owner's "Front page" direction (the
 * mockups in the owner's notes, email-options/d1-front-page-*.png, built from
 * email-options/build/d1.js), with two pieces of "Pass it on" (d3): the
 * repeated Bootzy band on announcements and the member welcome, and the
 * notched ticket stub (ticketCard in ./ticket-email).
 *
 * Editorial white: the black wordmark top left; full-bleed event artwork
 * where there is an image; a mono label line; one Bootzy headline, shipped as
 * a 2x PNG with plain-words alt text (brand supplement §1.2: never live
 * text; ./email-display, scripts/render-email-display.ts); a bold summary
 * line; 17/26 body at 62–66 characters a line (19/30 for a host's own words);
 * a cream When / Where panel with mono labels; sections under black rules
 * with orange square bullets; one orange call to action (black label, radius
 * 8, 48px, 56 when large), any other button black or outlined; a quiet white
 * footer. Muted text is grey-600 #5C5A55; orange is only ever a fill, a mark
 * or text at 24px and up, so nothing fails contrast. Light only (`color-scheme:
 * light only`): no dark-mode variant, and every image carries its own ground.
 *
 * Instrument Sans and IBM Plex Mono, self-hosted on the site's own https
 * origin (ticketFontFace), with Helvetica / Arial and Courier New where a
 * client ignores web fonts. Email-client safe: `role="presentation"` tables,
 * inline styles (the desktop values), `bgcolor` beside every background, an
 * Outlook 600px wrapper and `mso-padding-alt` on the buttons, and one
 * `@media (max-width:620px)` block of short `k*` classes for the phone values
 * (20px sides, the headline image scaled to the column, panels stacked). A
 * client that ignores the media query gets the fluid desktop layout, which
 * still fits because every width is `100%` with a max.
 *
 * Every builder passes plain text through `escapeHtml` before it reaches
 * these helpers, except where a parameter says it takes trusted markup.
 */

export const KIT = {
  white: "#ffffff",
  black: "#000000",
  orange: "#ff4800",
  /** grey-600: muted text (7:1 on white). */
  muted: "#5c5a55",
  /** grey-200: hairlines. */
  line: "#e5e3de",
  /** grey-100: the admin page's quiet fills. */
  surface: "#f2f1ee",
  /** brand cream: the When / Where panel, the stats. */
  cream: "#fffae7",
} as const;

export type EmailTone = "customer" | "organiser";

const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;
const FULL = `${TABLE} width="100%"`;

/** A text style: family, size / line height, weight, colour, and anything extra. */
export function kitType(family: "sans" | "mono", size: number, line: number, weight: number, colour: string, extra = ""): string {
  return `font-family:${family === "sans" ? SANS : MONO};font-size:${size}px;line-height:${line}px;font-weight:${weight};color:${colour}${extra ? `;${extra}` : ""}`;
}

/** A paragraph with no margin. `html` is trusted markup. */
export function kitP(html: string, style: string, cls = ""): string {
  return `<p${cls ? ` class="${cls}"` : ""} style="margin:0;${style}">${html}</p>`;
}

/** An underlined link in `colour`. `labelHtml` is trusted markup. */
export function kitLink(href: string, labelHtml: string, colour: string = KIT.black, extra = ""): string {
  return `<a href="${escapeHtml(href)}" style="color:${colour};text-decoration:underline;text-underline-offset:3px${extra ? `;${extra}` : ""}">${labelHtml}</a>`;
}

const WRAP = "overflow-wrap:break-word;word-wrap:break-word";
/** Body copy: 17/26, -0.005em (d1's P). */
const BODY = (colour: string = KIT.black, weight = 400) => kitType("sans", 17, 26, weight, colour, `letter-spacing:-0.085px;${WRAP}`);
/** The mono label: 13/20, tracked 0.08em, capitals, Medium (d1's MONO). */
const LABEL = (colour: string = KIT.black, size = 13) => kitType("mono", size, size === 13 ? 20 : 18, 500, colour, `letter-spacing:0.08em;text-transform:uppercase;${WRAP}`);

/** Blocks one under another, `gap` px apart (cell padding, which Outlook honours). Empty blocks are left out. */
export function kitStack(blocks: ReadonlyArray<string>, gap = 32): string {
  const shown = blocks.filter((b) => b !== "");
  return (
    `<table ${FULL}>` +
    shown.map((b, i) => `<tr><td style="padding:0 0 ${i === shown.length - 1 ? 0 : gap}px 0">${b}</td></tr>`).join("") +
    `</table>`
  );
}

// --- The page ---

/** The phone values (≤620px). Short class names: Gmail clips a message over 102KB. */
const KIT_PHONE_CSS = `.kx{padding-left:20px!important;padding-right:20px!important}
.khd{padding-top:24px!important}
.kim{width:100%!important;height:auto!important}
.ks{display:block!important;width:100%!important;padding:0!important}
.ksg{padding-top:16px!important}
.kt{padding:20px!important}
.kpl{display:inline!important;max-height:none!important}
.kna{display:none!important}
.kl{padding-right:4px!important}.kr{padding-left:4px!important}
.kw{width:100%!important}
.kbp{padding:10.5px 16px!important}
.kbs{padding:10.5px 16px!important}`;

/** Under 360px two buttons can't sit side by side with their labels on one line: they stack, full width, 8px apart. */
const KIT_NARROW_CSS = `.kl,.kr{display:block!important;width:100%!important;padding:0!important}
.kr{padding-top:8px!important}`;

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
  /** More phone rules (no media query around them), e.g. the ticket stub's. */
  phoneCss?: string;
  /** More head markup (trusted), after the colour-scheme metas: e.g. the auth templates' format-detection. */
  head?: string;
  /** "admin": the admin emails (lib/server/email-admin-kit.ts): the same page with an Admin pill in the header. */
  variant?: "admin";
  /** Full-bleed artwork under the header (600 wide, the phone's width), or a band (./email-display). Trusted markup from kitHeroImage / kitBand. */
  hero?: string;
}

/** The header: the black wordmark, 24 high, top left (inline `cid:`: send ticketWordmarkImage() with the email); the admin emails add their pill on the right. */
function header(admin: boolean): string {
  const pill = admin
    ? `<td align="right" valign="middle"><table ${TABLE}><tr><td bgcolor="${KIT.black}" style="background-color:${KIT.black};border-radius:100px;padding:3px 10px;white-space:nowrap;${kitType("mono", 12, 18, 500, KIT.white, "letter-spacing:0.08em;text-transform:uppercase")}">Admin</td></tr></table></td>`
    : "";
  return `<table ${FULL}><tr><td valign="middle">${wordmarkTag(106, 24)}</td>${pill}</tr></table>`;
}

/** The page: a 600px white column on white; the header, the optional full-bleed hero, then the body inside 40px sides (20 on a phone). */
export function kitPage({ title, preheader, siteUrl, body, phoneCss = "", head = "", variant, hero }: KitPageInput): string {
  const bg = KIT.white;
  // The Bootzy headlines step down on a phone as d1's type does (52/50 to 40/38): each image's own width, scaled.
  const displayCss = [...new Set([...body.matchAll(/class="[^"]*\bkd(\d+)\b/g)].map((m) => Number(m[1])))]
    .map((w) => `.kd${w}{width:${Math.round((w * 40) / 52)}px!important;height:auto!important}`)
    .join("\n");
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
body{margin:0;padding:0}table{border-collapse:collapse}img{border:0;outline:none}a{color:${KIT.black}}
@media only screen and (max-width:620px){
${KIT_PHONE_CSS}
${displayCss}
${phoneCss}
}
@media only screen and (max-width:359px){
${KIT_NARROW_CSS}
}
</style>
<!--[if mso]><style>body,table,td,p,a,h1,h2,span{font-family:Arial,sans-serif!important}</style><![endif]-->
</head>
<body bgcolor="${bg}" style="margin:0;padding:0;background-color:${bg};font-family:${SANS};color:${KIT.black};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px">${escapeHtml(preheader)}${"&nbsp;&zwnj;".repeat(40)}</div>
<table ${FULL} bgcolor="${bg}" style="background-color:${bg}">
<tr><td align="center" style="padding:0">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table ${FULL} bgcolor="${KIT.white}" style="width:100%;max-width:600px;background-color:${KIT.white}">
<tr><td class="kx khd" align="left" style="padding:32px 40px 24px 40px">${header(variant === "admin")}</td></tr>
${hero ? `<tr><td style="padding:0 0 32px 0">${hero}</td></tr>\n` : ""}<tr><td class="kx" align="left" style="padding:${hero ? 0 : 8}px 40px 40px 40px;font-family:${SANS};color:${KIT.black}">
${body}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/** Full-bleed artwork (600 wide; the phone's width), height auto. Only an absolute http(s) URL; `alt` says what it shows. */
export function kitHeroImage(src: string | null, alt: string): string {
  if (!src || !/^https?:\/\//i.test(src)) return "";
  return `<img class="kim" src="${escapeHtml(src)}" width="600" alt="${escapeHtml(alt)}" style="display:block;border:0;width:100%;max-width:600px;height:auto;${kitType("sans", 14, 20, 400, KIT.muted)}">`;
}

/** A Bootzy band (d3's repeated phrase on orange), full bleed: one hosted PNG, its alt the phrase once. */
export function kitBand(siteUrl: string, band: EmailDisplay): string {
  return `<img class="kim" src="${escapeHtml(ticketAssetUrl(siteUrl, band.path))}" width="${band.width}" height="${band.height}" alt="${escapeHtml(band.alt)}" style="display:block;border:0;width:100%;max-width:${band.width}px;height:auto;background-color:${KIT.orange};${kitType("sans", 20, 28, 700, KIT.black)}">`;
}

// --- Shared pieces ---

/** The header now sits in kitPage (so the hero can go between it and the body): an empty block, kept for the builders' stacks. */
export function kitHeader(): string {
  return "";
}

/** A Bootzy headline as its PNG, in the h1 (the alt text is the heading's accessible name). */
export function kitDisplay(siteUrl: string, display: EmailDisplay, cls = "kdi"): string {
  return `<img class="${cls} kd${display.width}" src="${escapeHtml(ticketAssetUrl(siteUrl, display.path))}" width="${display.width}" height="${display.height}" alt="${escapeHtml(display.alt)}" style="display:block;border:0;width:${display.width}px;max-width:100%;height:auto;${kitType("sans", 32, 36, 700, KIT.black, "letter-spacing:-0.48px")}">`;
}

export interface KitIntroOptions {
  /** The Bootzy headline (./email-display) and the site it's hosted on. Without it, the heading is Instrument Sans Bold 34/38. */
  display?: { siteUrl: string; image: EmailDisplay };
  /** The bold summary line under the headline (plain text; 22/30, SemiBold). With `display`, `heading` is the summary when this is absent. */
  summary?: string;
}

/**
 * The intro: the mono label line (left out when empty), the headline (one Bootzy PNG, or Instrument Sans Bold
 * 34/38 without one) and the bold summary line, 12 and 20px apart. With a Bootzy headline, `heading` (the
 * email's own words) becomes the summary unless one is given, so nothing it said is lost. Plain text.
 */
export function kitIntro(eyebrow: string, heading: string, options: KitIntroOptions = {}): string {
  const summary = options.summary ?? (options.display && heading !== options.display.image.alt ? heading : "");
  const h1 = options.display
    ? `<h1 style="margin:0">${kitDisplay(options.display.siteUrl, options.display.image)}</h1>`
    : `<h1 style="margin:0;${kitType("sans", 34, 38, 700, KIT.black, `letter-spacing:-0.68px;${WRAP}`)}">${escapeHtml(heading)}</h1>`;
  return (
    (eyebrow ? kitP(escapeHtml(eyebrow), `${LABEL()};padding-bottom:12px`) : "") +
    h1 +
    (summary ? kitP(escapeHtml(summary), kitType("sans", 22, 30, 600, KIT.black, `letter-spacing:-0.22px;padding-top:20px;${WRAP}`)) : "")
  );
}

/** The intro's words as plain text: the label, the headline's words, the summary. */
export function kitIntroText(eyebrow: string, heading: string, options: KitIntroOptions = {}): string[] {
  const summary = options.summary ?? (options.display && heading !== options.display.image.alt ? heading : "");
  return [...(eyebrow ? [eyebrow] : []), options.display ? options.display.image.alt : heading, ...(summary ? [summary] : [])];
}

/**
 * Body copy: 17/26 black, or `muted`: 15/24 grey-600 for the quieter lines ("Didn't ask for these?"), or `host`:
 * 19/30, a host's own words. `html` is trusted markup.
 */
export function kitText(html: string, options: { muted?: boolean; host?: boolean } = {}): string {
  if (options.host) return kitP(html, kitType("sans", 19, 30, 400, KIT.black, `letter-spacing:-0.095px;${WRAP}`));
  return options.muted ? kitP(html, kitType("sans", 15, 24, 400, KIT.muted, `letter-spacing:-0.075px;${WRAP}`)) : kitP(html, BODY());
}

/** A section line set in IBM Plex Mono (15/22) instead of a bullet's sans, as "Before you go" sets its entry times. `html` is trusted markup. */
export interface KitMonoLine {
  mono: string;
}

/** A section's head: a 1.5px black rule, 24px under it the mono label. Plain text. */
export function kitSectionHead(title: string): string {
  return kitP(escapeHtml(title), `border-top:1.5px solid ${KIT.black};padding-top:24px;${LABEL()}`);
}

/** Lines with orange square bullets (8px, radius 2), 17/26, 10px apart. Lines are trusted markup. */
export function kitBullets(linesHtml: ReadonlyArray<string | KitMonoLine>): string {
  if (linesHtml.length === 0) return "";
  return (
    `<table ${FULL}>` +
    linesHtml
      .map(
        (line) =>
          `<tr><td width="22" valign="top" style="width:22px;padding:9px 0 0 0;font-size:0;line-height:0"><table ${TABLE}><tr><td width="8" height="8" bgcolor="${KIT.orange}" style="width:8px;height:8px;background-color:${KIT.orange};border-radius:2px;font-size:0;line-height:0">&nbsp;</td></tr></table></td>` +
          `<td valign="top" style="padding:0 0 10px 0;${typeof line === "string" ? BODY() : kitType("mono", 15, 26, 400, KIT.black, WRAP)}">${typeof line === "string" ? line : line.mono}</td></tr>`,
      )
      .join("") +
    `</table>`
  );
}

/**
 * A section ("Before you go", "How it works", "What this means", …): the black rule and mono label, then the lines
 * with orange square bullets, 12px under the label. Lines are trusted markup. (The help line the HTML once had is
 * the footer's support link now; kitHelpText stays for the plain text.)
 */
export function kitNotice(title: string, linesHtml: ReadonlyArray<string | KitMonoLine>): string {
  return kitSectionHead(title) + `<table ${FULL}><tr><td style="padding:12px 0 0 0">${kitBullets(linesHtml)}</td></tr></table>`;
}

export type KitIcon = "calendar" | "pin" | "info";

export interface KitDetailRow {
  icon: KitIcon;
  /** Plain text. */
  title: string;
  /** Plain text, under the title. */
  lines?: ReadonlyArray<string>;
  /** The underlined link under the lines (trusted markup), e.g. calendar links. */
  linkHtml?: string;
  /** The lines in IBM Plex Mono (dates and addresses); the title stays Instrument Sans. */
  mono?: boolean;
  /** The panel's mono label (else When / Where by icon; an info row's comes from its title). */
  label?: string;
}

/** A row's label and its value: "When", "Where", or an info row's own ("Hosted by X" → "Host" / "X"). */
function panelCell(r: KitDetailRow): { label: string; title: string } {
  if (r.label) return { label: r.label, title: r.title };
  if (r.icon === "calendar") return { label: "When", title: r.title };
  if (r.icon === "pin") return { label: "Where", title: r.title };
  const hosted = /^Hosted by (.+)$/.exec(r.title);
  return hosted ? { label: "Host", title: hosted[1] } : { label: r.title, title: "" };
}

/**
 * The When / Where panel (d1's infoPanel): cream, radius 12, padding 24 (20 on a phone); the rows two to a line,
 * 24px apart (stacked on a phone): a mono label (12, grey-600, capitals), the title (17/24 SemiBold), the lines
 * (IBM Plex Mono 15/22 for dates and addresses, else 15/22 sans) and the link (15/22 Medium, underlined).
 * `siteUrl` is kept for the callers (the old icon tiles were hosted).
 */
export function kitDetails(_siteUrl: string, rows: ReadonlyArray<KitDetailRow>): string {
  if (rows.length === 0) return "";
  const cell = (r: KitDetailRow, i: number) => {
    const { label, title } = panelCell(r);
    return (
      `<td class="ks${i % 2 ? " ksg" : ""}" valign="top" width="50%" style="width:50%;padding:${i % 2 ? "0 0 0 12px" : "0 12px 0 0"}">` +
      kitP(escapeHtml(label), `${LABEL(KIT.muted, 12)};padding-bottom:6px`) +
      (title ? kitP(escapeHtml(title), kitType("sans", 17, 24, 600, KIT.black, `letter-spacing:-0.085px;padding-bottom:4px;${WRAP}`)) : "") +
      (r.lines ?? []).map((l) => kitP(escapeHtml(l), `${r.mono ? kitType("mono", 15, 22, 400, KIT.black, WRAP) : kitType("sans", 15, 22, 400, KIT.black, WRAP)};padding-bottom:4px`)).join("") +
      (r.linkHtml ? kitP(r.linkHtml, kitType("sans", 15, 22, 500, KIT.black, `padding-top:4px;${WRAP}`)) : "") +
      `</td>`
    );
  };
  const lines: string[] = [];
  for (let i = 0; i < rows.length; i += 2) {
    const pair = rows.slice(i, i + 2);
    lines.push(
      `<tr><td style="padding:${i === 0 ? 0 : 24}px 0 0 0"><table ${FULL}><tr>${pair.map((r, j) => cell(r, j)).join("")}${pair.length === 1 ? `<td class="ks" width="50%" style="width:50%">&nbsp;</td>` : ""}</tr></table></td></tr>`,
    );
  }
  return (
    `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:12px;border-collapse:separate"><tr><td class="kt" style="padding:24px">` +
    `<table ${FULL}>${lines.join("")}</table>` +
    `</td></tr></table>`
  );
}

export interface KitButton {
  label: string;
  href: string;
  /** The orange call to action, the white outlined one, or a black one (a second strong action). */
  kind: "primary" | "secondary" | "dark";
  /** A shorter label on a phone. */
  phoneLabel?: string;
  /** Kept for the callers: the Front page buttons have no arrow. */
  phoneArrow?: boolean;
  /** 56px with an 18px label (the announcement's and welcome's one big action). */
  large?: boolean;
}

/** The old arrow icon (still shipped for older sent emails' links); the Front page buttons have none. */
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

const BUTTON_COLOURS = {
  primary: { bg: KIT.orange, fg: KIT.black, border: KIT.orange },
  secondary: { bg: KIT.white, fg: KIT.black, border: KIT.black },
  dark: { bg: KIT.black, fg: KIT.white, border: KIT.black },
} as const;

/** One button: radius 8, a 1.5px border in its own colour (outlined: black), SemiBold 16/24 (18/24 large), 48px (56 large); one line. */
function buttonCell(b: KitButton): string {
  const c = BUTTON_COLOURS[b.kind];
  const pad = b.large ? "14.5px 32px" : "10.5px 24px";
  const label = b.phoneLabel
    ? `<span class="kna">${escapeHtml(b.label)}</span><!--[if !mso]><!--><span style="display:none;max-height:0;overflow:hidden" class="kpl">${escapeHtml(b.phoneLabel)}</span><!--<![endif]-->`
    : escapeHtml(b.label);
  return (
    `<table ${FULL} style="border-collapse:separate"><tr><td align="center" bgcolor="${c.bg}" style="background-color:${c.bg};border:1.5px solid ${c.border};border-radius:8px;mso-padding-alt:${b.large ? "14px 32px" : "10px 24px"}">` +
    `<a class="${b.kind === "primary" ? "kbp" : "kbs"}" href="${escapeHtml(b.href)}" style="display:block;padding:${pad};${kitType("sans", b.large ? 18 : 16, 24, 600, c.fg, "letter-spacing:-0.08px;text-align:center;text-decoration:none;white-space:nowrap")}">${label}</a>` +
    `</td></tr></table>`
  );
}

/**
 * The actions row. One button: as wide as its label, on the left (d1's "View event"; `centre` puts it in the
 * middle). Two: equal halves 12px apart (8 on a phone; stacked under 360px). `siteUrl`, `hug` and `inlineArrow`
 * are kept for the callers.
 */
export function kitButtons(
  _siteUrl: string,
  buttons: ReadonlyArray<KitButton>,
  options: { hug?: boolean; centre?: boolean; inlineArrow?: boolean } = {},
): string {
  if (buttons.length === 0) return "";
  if (buttons.length === 1) {
    return `<table ${TABLE}${options.centre ? ' align="center" style="margin:0 auto"' : ""}><tr><td>${buttonCell(buttons[0])}</td></tr></table>`;
  }
  const [a, b] = buttons;
  return (
    `<table ${FULL}><tr>` +
    `<td class="kl" width="50%" valign="top" style="width:50%;padding-right:6px">${buttonCell(a)}</td>` +
    `<td class="kr" width="50%" valign="top" style="width:50%;padding-left:6px">${buttonCell(b)}</td>` +
    `</tr></table>`
  );
}

export interface KitSummaryRow {
  /** Plain text. */
  label: string;
  /** Plain text. */
  value: string;
  /** The value in IBM Plex Mono (references, dates, amounts). */
  mono?: boolean;
}

/**
 * The order / refund summary (d1's Order summary): the section head, then rows 6px apart (the label 16/24, the
 * value IBM Plex Mono 16/24 on the right), a 1px black rule, the total Bold 16/24 both sides, then the notes
 * (14/22, grey-600).
 */
export function kitSummary(input: { title: string; rows: ReadonlyArray<KitSummaryRow>; total: KitSummaryRow; notes?: ReadonlyArray<string> }): string {
  const row = (r: KitSummaryRow, total = false) =>
    `<tr><td valign="top" style="padding:6px 12px 6px 0;${kitType("sans", 16, 24, total ? 700 : 400, KIT.black, WRAP)}">${escapeHtml(r.label)}</td>` +
    `<td align="right" valign="top" style="padding:6px 0 6px 12px;white-space:nowrap;${total || !r.mono ? kitType("sans", 16, 24, total ? 700 : 400, KIT.black) : kitType("mono", 16, 24, 400, KIT.black)}">${escapeHtml(r.value)}</td></tr>`;
  return (
    `<h2 style="margin:0;border-top:1.5px solid ${KIT.black};padding-top:24px;${LABEL()}">${escapeHtml(input.title)}</h2>` +
    `<table ${FULL} style="margin-top:12px">${input.rows.map((r) => row(r)).join("")}` +
    `<tr><td colspan="2" style="border-top:1px solid ${KIT.black};height:6px;font-size:0;line-height:0">&nbsp;</td></tr>${row(input.total, true)}</table>` +
    (input.notes ?? []).map((n) => kitP(escapeHtml(n), kitType("sans", 14, 22, 400, KIT.muted, `padding-top:12px;${WRAP}`))).join("")
  );
}

/** "Going with friends?" (d3's section 03, in Front page's section style): the head, the line, the links (16/24 SemiBold, underlined, " · " between). */
export function kitTellAFriend(links: ReadonlyArray<{ label: string; href: string }>): string {
  return (
    `<h2 style="margin:0;border-top:1.5px solid ${KIT.black};padding-top:24px;${LABEL()}">Going with friends?</h2>` +
    kitP("Send them the event so you can go together.", `${BODY()};padding-top:12px`) +
    kitP(links.map((l) => kitLink(l.href, escapeHtml(l.label))).join(" &middot; "), kitType("sans", 16, 24, 600, KIT.black, `padding-top:16px;${WRAP}`))
  );
}

/** A link without an underline. `labelHtml` is trusted markup. */
export function kitBareLink(href: string, labelHtml: string, colour: string = KIT.black): string {
  return `<a href="${escapeHtml(href)}" style="color:${colour};text-decoration:none">${labelHtml}</a>`;
}

/** The help line as plain text (the plain text has no footer link row for it). */
export function kitHelpText(tone: EmailTone): string {
  return `${tone === "customer" ? "Need a hand?" : "Need help?"} ${SUPPORT_EMAIL}`;
}

/** The brand line (the welcome's headline; no longer in the footer). */
export const KIT_TAGLINE = "Find your place, find your people.";

export interface KitFooterInput {
  siteUrl: string;
  /** The email's tone (the footer itself is the same in both). */
  tone: EmailTone;
  /** Why the reader got this email (plain text); no line when absent. */
  reason?: string;
  /** An unsubscribe-type link, e.g. "Stop these emails": on the wordmark's line, right (and after the reason in the text). */
  reasonLink?: { label: string; href: string; after?: string };
  /** More links on a line of their own under the reason (underlined, " · " between): e.g. "Report this message". */
  links?: ReadonlyArray<{ label: string; href: string }>;
}

function footerLinks(siteUrl: string) {
  const site = siteUrl.replace(/\/+$/, "");
  return [
    { label: "Privacy", href: `${site}/privacy` },
    { label: "Terms", href: `${site}/terms` },
    { label: "Help", href: `${site}/help` },
    { label: SUPPORT_EMAIL, href: `mailto:${SUPPORT_EMAIL}` },
  ];
}

/** The company line. The mockups' "Pty Ltd · ABN" waits for the owner's company details (none in the repo). */
export const KIT_COMPANY_LINE = "Sheltüh · Naarm / Melbourne";

/**
 * The quiet footer (d1): 48px down, a grey-200 hairline, 32px under it the black wordmark (20 high) with any
 * unsubscribe link on the right (mono 13, underlined); why the reader got this (14/22 grey-600); Privacy · Terms
 * · Help · support (14/22, underlined); more links; the company line (mono 12/18, grey-600).
 */
export function kitFooter({ siteUrl, reason, reasonLink, links }: KitFooterInput): string {
  const small = kitType("sans", 14, 22, 400, KIT.black, WRAP);
  return (
    `<table ${FULL} style="margin-top:48px"><tr><td style="border-top:1px solid ${KIT.line};padding:32px 0 0 0">` +
    `<table ${FULL}><tr><td valign="middle">${wordmarkTag(88, 20)}</td>` +
    // A bare link sits on the wordmark's line (d1's "Unsubscribe from Mukisa"); one with words after it ends the reason (d3).
    (reasonLink && !reasonLink.after
      ? `<td align="right" valign="middle" style="padding-left:12px;${kitType("mono", 13, 20, 400, KIT.black)}">${kitLink(reasonLink.href, escapeHtml(reasonLink.label))}</td>`
      : "") +
    `</tr></table>` +
    (reason || reasonLink?.after
      ? kitP(
          [reason ? escapeHtml(reason) : "", reasonLink?.after ? `${kitLink(reasonLink.href, escapeHtml(reasonLink.label), KIT.muted)}${escapeHtml(reasonLink.after)}` : ""].filter(Boolean).join(" "),
          kitType("sans", 14, 22, 400, KIT.muted, `padding-top:20px;${WRAP}`),
        )
      : "") +
    kitP(footerLinks(siteUrl).map((l) => kitLink(l.href, escapeHtml(l.label))).join(" &middot; "), `${small};padding-top:12px`) +
    (links?.length ? kitP(links.map((l) => kitLink(l.href, escapeHtml(l.label))).join(" &middot; "), `${small};padding-top:12px`) : "") +
    kitP(escapeHtml(KIT_COMPANY_LINE), kitType("mono", 12, 18, 400, KIT.muted, "padding-top:12px")) +
    `</td></tr></table>`
  );
}

/** The footer as plain text. */
export function kitFooterText({ siteUrl, reason, reasonLink, links }: KitFooterInput): string {
  return [
    ...(reason ? [reason] : []),
    ...(reasonLink ? [`${reasonLink.label}${(reasonLink.after ?? "").replace(/\.$/, "")}: ${reasonLink.href}`] : []),
    ...(links ?? []).map((l) => `${l.label}: ${l.href}`),
    footerLinks(siteUrl)
      .slice(0, 3)
      .map((l) => `${l.label}: ${l.href}`)
      .join(" · "),
    KIT_COMPANY_LINE,
  ].join("\n");
}

// --- Event pieces ---

export interface KitEventSummaryInput {
  siteUrl: string;
  /** Plain text. */
  title: string;
  /** "Sat 14 Nov · 5–9 pm" (IBM Plex Mono). */
  dateLine: string;
  /** "Interconnect Studio · Coburg North". */
  venueLine: string;
  /** The event image's absolute https URL, or null (no image cell; the email may show it full bleed instead). */
  imageUrl: string | null;
  /** "View event" under the lines (underlined). */
  viewLink?: { label: string; href: string };
  /** A deadline line under the card: "Confirm by Sat 14 Nov, 3:12 pm" (mono, an orange square before it). */
  deadline?: string;
  /** The title is the email's h1 (the holder message, which has no headline: d1). */
  heading?: boolean;
}

/**
 * The event chip (d1's message email): an optional 72px image (radius 8), 16px across the title (Bold 18/24)
 * and the date and venue (IBM Plex Mono 14/21, grey-600); a grey-200 hairline under it; then an optional link
 * and deadline line.
 */
export function kitEventSummary(card: KitEventSummaryInput): string {
  const image = card.imageUrl
    ? `<td width="72" valign="top" style="width:72px;padding:0 16px 0 0"><img src="${escapeHtml(card.imageUrl)}" width="72" height="72" alt="" style="display:block;border:0;width:72px;height:72px;object-fit:cover;border-radius:8px"></td>`
    : "";
  const meta = [card.dateLine, card.venueLine].filter(Boolean).map(escapeHtml).join("<br>");
  const titleStyle = kitType("sans", 18, 24, 700, KIT.black, `letter-spacing:-0.135px;${WRAP}`);
  const text =
    (card.heading ? `<h1 style="margin:0;${titleStyle}">${escapeHtml(card.title)}</h1>` : kitP(escapeHtml(card.title), titleStyle)) +
    (meta ? kitP(meta, kitType("mono", 14, 21, 400, KIT.muted, `padding-top:4px;${WRAP}`)) : "") +
    (card.viewLink ? kitP(kitLink(card.viewLink.href, escapeHtml(card.viewLink.label)), kitType("sans", 15, 22, 500, KIT.black, "padding-top:8px")) : "");
  const deadline = card.deadline
    ? `<tr><td style="padding:16px 0 0 0"><table ${TABLE}><tr><td width="18" valign="top" style="width:18px;padding:6px 0 0 0;font-size:0;line-height:0"><table ${TABLE}><tr><td width="8" height="8" bgcolor="${KIT.orange}" style="width:8px;height:8px;background-color:${KIT.orange};border-radius:2px;font-size:0;line-height:0">&nbsp;</td></tr></table></td>` +
      `<td valign="top" style="${kitType("mono", 14, 21, 500, KIT.black, WRAP)}">${escapeHtml(card.deadline)}</td></tr></table></td></tr>`
    : "";
  return (
    `<table ${FULL}><tr><td style="border-bottom:1px solid ${KIT.line};padding:0 0 24px 0"><table ${FULL}><tr>${image}<td valign="top">${text}</td></tr></table></td></tr>` +
    deadline +
    `</table>`
  );
}

/** The summary card as plain text: the title, the date line, the venue line, the deadline. */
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
 * A host's message (d1): a 40px black square with their initial (white Bold 18), 12px across their name (Bold
 * 17/22) over the mono meta line (13/20, grey-600: "Message from the host · Fri 11 Dec, 4:10 pm"); 24px down,
 * the paragraphs in 19/30, 20px apart, the message's own line breaks kept. Plain text in, escaped here.
 */
export function kitOrganiserMessage(input: { name: string; meta: string; paragraphs: ReadonlyArray<string> }): string {
  const initial = ([...input.name.trim()][0] ?? "?").toUpperCase();
  return (
    `<table ${TABLE}><tr>` +
    `<td width="40" valign="middle" style="width:40px;padding:0 12px 0 0"><table ${TABLE}><tr><td width="40" height="40" align="center" valign="middle" bgcolor="${KIT.black}" style="width:40px;height:40px;background-color:${KIT.black};border-radius:8px;${kitType("sans", 18, 40, 700, KIT.white, "text-align:center")}">${escapeHtml(initial)}</td></tr></table></td>` +
    `<td valign="middle">${kitP(escapeHtml(input.name), kitType("sans", 17, 22, 700, KIT.black, WRAP))}${kitP(escapeHtml(input.meta), kitType("mono", 13, 20, 400, KIT.muted, WRAP))}</td>` +
    `</tr></table>` +
    `<table ${FULL} style="margin-top:24px">${input.paragraphs
      .map((para, i) => `<tr><td style="padding:0 0 ${i === input.paragraphs.length - 1 ? 0 : 20}px 0">${kitText(escapeHtml(para).replace(/\n/g, "<br>"), { host: true })}</td></tr>`)
      .join("")}</table>`
  );
}

/**
 * Numbered steps (d1's welcome): each under a 1.5px black rule, padding 20 0; the number in IBM Plex Mono Medium
 * 28/32, orange (large text), in a 64px column; the title Bold 19/26 over the description (17/26, grey-600) and
 * an optional link.
 */
export function kitNumberedCards(steps: ReadonlyArray<{ title: string; description: string; link?: { label: string; href: string } }>): string {
  return (
    `<table ${FULL}>` +
    steps
      .map(
        (st, i) =>
          `<tr><td width="64" valign="top" style="width:64px;padding:20px 0;border-top:1.5px solid ${KIT.black};${kitType("mono", 28, 32, 500, KIT.orange)}">${String(i + 1).padStart(2, "0")}</td>` +
          `<td valign="top" style="padding:20px 0;border-top:1.5px solid ${KIT.black}">` +
          kitP(escapeHtml(st.title), kitType("sans", 19, 26, 700, KIT.black, `letter-spacing:-0.14px;padding-bottom:4px;${WRAP}`)) +
          kitP(escapeHtml(st.description), BODY(KIT.muted)) +
          (st.link ? kitP(kitLink(st.link.href, escapeHtml(st.link.label)), kitType("sans", 15, 22, 500, KIT.black, "padding-top:8px")) : "") +
          `</td></tr>`,
      )
      .join("") +
    `</table>`
  );
}

/** "More from people you follow": the section head, then the names as underlined links, " · " between. `chips` are plain text. */
export function kitChips(label: string, chips: ReadonlyArray<{ label: string; href: string }>): string {
  return (
    kitSectionHead(label) +
    kitP(chips.map((c) => kitLink(c.href, escapeHtml(c.label))).join(" &middot; "), kitType("sans", 16, 24, 600, KIT.black, `padding-top:12px;${WRAP}`))
  );
}

/** A lone underlined link line (15/22 Medium): "Unfollow Here & Now Collective". Plain-text label. */
export function kitLinkLine(label: string, href: string): string {
  return kitP(kitLink(href, escapeHtml(label)), kitType("sans", 15, 22, 500, KIT.black));
}

/** A photo across the column (520 wide, height auto). */
export function kitPhoto(src: string, alt: string): string {
  if (!/^https?:\/\//i.test(src)) return "";
  return `<img class="kim" src="${escapeHtml(src)}" width="520" alt="${escapeHtml(alt)}" style="display:block;border:0;width:100%;max-width:520px;height:auto">`;
}

// --- The compact ticket card (the reminder) ---

export interface KitTicketCardInput {
  /** "Sat 14 Nov · 5–9 pm" (plain text). */
  dateLine: string;
  title: string;
  venue: string;
  /** The event image's absolute https URL, or null (no image cell). */
  imageUrl: string | null;
  /** The title as a link (the event's page). */
  href?: string;
  /** An optional holder line: "Sam Lee · Second release" and "1 of 1". */
  holder?: { name: string; count: string };
}

/** The reminder's ticket: the event chip, with the holder line under it (Bold 16, and the count in mono). */
export function kitTicketCard(card: KitTicketCardInput): string {
  const title = card.href ? kitLink(card.href, escapeHtml(card.title), KIT.black, "text-decoration:none") : escapeHtml(card.title);
  const image = card.imageUrl
    ? `<td width="72" valign="top" style="width:72px;padding:0 16px 0 0"><img src="${escapeHtml(card.imageUrl)}" width="72" height="72" alt="" style="display:block;border:0;width:72px;height:72px;object-fit:cover;border-radius:8px"></td>`
    : "";
  const meta = [card.dateLine, card.venue].filter(Boolean).map(escapeHtml).join("<br>");
  const holder = card.holder
    ? `<tr><td style="padding:16px 0 0 0"><table ${FULL}><tr><td valign="top" style="${kitType("sans", 16, 24, 600, KIT.black, WRAP)}">${escapeHtml(card.holder.name)}</td><td align="right" valign="top" style="padding-left:12px;white-space:nowrap;${kitType("mono", 14, 24, 400, KIT.black)}">${escapeHtml(card.holder.count)}</td></tr></table></td></tr>`
    : "";
  return (
    `<table ${FULL}><tr><td style="border-bottom:1px solid ${KIT.line};padding:0 0 24px 0"><table ${FULL}><tr>${image}<td valign="top">` +
    kitP(title, kitType("sans", 18, 24, 700, KIT.black, `letter-spacing:-0.135px;${WRAP}`)) +
    (meta ? kitP(meta, kitType("mono", 14, 21, 400, KIT.muted, `padding-top:4px;${WRAP}`)) : "") +
    `</td></tr>${holder}</table></td></tr></table>`
  );
}

// --- Organiser pieces ---

/**
 * The organiser emails' intro, Front page style: the mono label; the Bootzy headline when one is given (else
 * line 1 in Instrument Sans Bold 34/38); the bold summary (line 2, or both lines when the headline is a short
 * form of line 1); an optional photo across the column under it.
 */
export function kitHero(input: { eyebrow: string; line1: string; line2: string; photo?: { src: string; alt: string }; display?: { siteUrl: string; image: EmailDisplay } }): string {
  const summary = input.display ? (input.line1 === input.display.image.alt ? input.line2 : `${input.line1} ${input.line2}`) : input.line2;
  const photo = input.photo ? kitPhoto(input.photo.src, input.photo.alt) : "";
  return (
    kitIntro(input.eyebrow, input.display ? input.display.image.alt : input.line1, { ...(input.display ? { display: input.display } : {}), summary }) +
    (photo ? `<table ${FULL} style="margin-top:28px"><tr><td>${photo}</td></tr></table>` : "")
  );
}

/** The hero's words as plain text. */
export function kitHeroText(input: { eyebrow: string; line1: string; line2: string; display?: { siteUrl: string; image: EmailDisplay } }): string[] {
  const summary = input.display ? (input.line1 === input.display.image.alt ? input.line2 : `${input.line1} ${input.line2}`) : input.line2;
  return [input.eyebrow.toUpperCase(), input.display ? input.display.image.alt : input.line1, summary];
}

/** The greeting and paragraphs, 17/26, 16px apart. Plain text. */
export function kitBody(greeting: string, paragraphs: ReadonlyArray<string>): string {
  return kitStack([greeting ? kitP(escapeHtml(greeting), BODY()) : "", ...paragraphs.map((p) => kitP(escapeHtml(p), BODY()))], 16);
}

export interface KitStep {
  title: string;
  description: string;
  link?: { label: string; href: string };
}

const stepNumber = (i: number) => String(i + 1).padStart(2, "0");

/** A steps section: an optional section head (the eyebrow) and heading (Bold 22/30), then the numbered steps. */
export function kitSteps(input: { eyebrow?: string; heading?: string; steps: ReadonlyArray<KitStep> }): string {
  return (
    (input.eyebrow ? kitP(escapeHtml(input.eyebrow), `${LABEL()};padding-bottom:12px`) : "") +
    (input.heading ? kitP(escapeHtml(input.heading), kitType("sans", 22, 30, 700, KIT.black, `letter-spacing:-0.22px;padding-bottom:16px;${WRAP}`)) : "") +
    kitNumberedCards(input.steps)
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

/** Stats in the cream panel, two to a line (stacked on a phone): the value Bold 26/32 over its mono label. Plain text. */
export function kitStats(tiles: ReadonlyArray<{ value: string; label: string }>): string {
  const cell = (t: { value: string; label: string } | undefined, i: number) =>
    `<td class="ks${i % 2 ? " ksg" : ""}" width="50%" valign="top" style="width:50%;padding:${i % 2 ? "0 0 0 12px" : "0 12px 0 0"}">` +
    (t ? kitP(escapeHtml(t.value), kitType("sans", 26, 32, 700, KIT.black, "letter-spacing:-0.39px")) + kitP(escapeHtml(t.label), `${LABEL(KIT.muted, 12)};padding-top:6px`) : "&nbsp;") +
    `</td>`;
  const rows: string[] = [];
  for (let i = 0; i < tiles.length; i += 2) {
    rows.push(`<tr><td style="padding:${i === 0 ? 0 : 24}px 0 0 0"><table ${FULL}><tr>${cell(tiles[i], 0)}${cell(tiles[i + 1], 1)}</tr></table></td></tr>`);
  }
  return `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:12px;border-collapse:separate"><tr><td class="kt" style="padding:24px"><table ${FULL}>${rows.join("")}</table></td></tr></table>`;
}

/** The sign-off (d1's "Tell a friend, / [name]"): two lines, 17/26. Plain text. */
export function kitSignOff(line1: string, line2: string): string {
  return kitP(`${escapeHtml(line1)}<br>${escapeHtml(line2)}`, BODY());
}
