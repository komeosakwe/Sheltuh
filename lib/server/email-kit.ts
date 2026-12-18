import { SUPPORT_EMAIL } from "@/lib/contact";
import type { InlineImage } from "./email";
import { escapeHtml } from "./email-layout";
import { MONO, SANS, TICKET_EMAIL_ASSETS, ticketAssetUrl, ticketFontFace, wordmarkTag } from "./email-ticket-layout";

/**
 * The one layout every customer and organiser email shares, built to the
 * designer's 20 Nov ("1120") frames: a white 600px column on a cream
 * (customer) or warm grey (organiser) page, the orange wordmark, an orange
 * mono eyebrow over a bold heading, notice boxes with a 1px black outline,
 * detail rows with a round grey icon tile, the 56px orange call to action
 * with a black arrow icon (48px on a phone) beside a white outlined one, "Need a
 * hand?" and the shared footer; plus the organiser pieces (black hero panel,
 * cream step cards with orange number chips, stat tiles, sign-off) and the
 * compact Ticket card the reminder uses. The full ticket with its QR stays
 * the ticket email's own orange-outline card (ticketCard in ./ticket-email).
 *
 * Instrument Sans and IBM Plex Mono, self-hosted on the site's own https
 * origin (ticketFontFace), with Arial / Courier New where a client ignores web
 * fonts. Email-client safe: `role="presentation"` tables, inline styles (the
 * desktop values), `bgcolor` beside every background, an Outlook 600px
 * wrapper and `mso-padding-alt` on the buttons, and one `@media
 * (max-width:620px)` block of short `k*` classes for the phone values (the
 * 375 frames: the column edge to edge with 16px sides, a 22/28 heading, 48px
 * buttons, the organiser hero's heading 20/24 and the stat values 20/24). A
 * client that ignores the media query gets the fluid desktop layout, which
 * still fits because every width is `100%` with a max. Light only. Footer
 * lines wrap, centred, rather than clip.
 *
 * Every builder passes plain text through `escapeHtml` before it reaches
 * these helpers, except where a parameter says it takes trusted markup.
 */

export const KIT = {
  white: "#ffffff",
  black: "#000000",
  orange: "#ff4800",
  /** text/secondary */
  muted: "#5c5c5c",
  /** border/subtle */
  line: "#e5e3de",
  /** surface/muted: the organiser page, the icon tiles. */
  surface: "#f2f1ee",
  /** brand/cream: the customer page, the step cards, the stat tiles, "Going with friends?". */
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
  return `<a href="${escapeHtml(href)}" style="color:${colour};text-decoration:underline;text-underline-offset:2px${extra ? `;${extra}` : ""}">${labelHtml}</a>`;
}

const WRAP = "overflow-wrap:break-word;word-wrap:break-word";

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
const KIT_PHONE_CSS = `.ko{padding:24px 0 32px 0!important}
.kp{padding:32px 16px!important}
.kh{font-size:20px!important;line-height:24px!important;letter-spacing:-0.15px!important}
.khh{font-size:20px!important;line-height:24px!important;letter-spacing:-0.15px!important}
.khp{padding:32px 24px!important}
.ksv{font-size:20px!important;line-height:24px!important}
.kbp{padding:12px 16px!important;font-size:16px!important;line-height:24px!important;letter-spacing:-0.12px!important}
.kpl{display:inline!important;max-height:none!important}
.kbs{padding:10.5px 16px!important;font-size:16px!important;line-height:24px!important}
.kl{padding-right:4px!important}.kr{padding-left:4px!important}
.kw{width:100%!important}
.kc{width:auto!important}
.kbh{padding:12px 16px!important;font-size:16px!important;line-height:24px!important;letter-spacing:-0.12px!important}
.kna{display:none!important}
.kv{vertical-align:top!important}
.kph{height:160px!important}`;

/** Under 360px two buttons can't sit side by side with their labels on one line: they stack, full width, 8px apart. */
const KIT_NARROW_CSS = `.kl,.kr{display:block!important;width:100%!important;padding:0!important}
.kr{padding-top:8px!important}`;

export interface KitPageInput {
  /** The document title (plain text). */
  title: string;
  /** Inbox preview text (plain text), hidden in the body and padded so the inbox doesn't pull in body copy. */
  preheader: string;
  /** The site's origin: web fonts are declared only for an https one. */
  siteUrl: string;
  /** The column's contents (trusted markup). */
  body: string;
  tone: EmailTone;
  /** More phone rules (no media query around them), e.g. the full ticket's. */
  phoneCss?: string;
  /** More head markup (trusted), after the colour-scheme metas: e.g. the auth templates' format-detection. */
  head?: string;
  /** "admin": the admin template's phone padding (lib/server/email-admin-kit.ts: no page padding, the column 24/16). */
  variant?: "admin";
}

/** The page: a white column of at most 600px (32px padding) on the tone's page colour; on a phone, the column edge to edge with 16px sides. */
export function kitPage({ title, preheader, siteUrl, body, tone, phoneCss = "", head = "", variant }: KitPageInput): string {
  const bg = tone === "customer" ? KIT.cream : KIT.surface;
  const admin = variant === "admin";
  return `<!DOCTYPE html>
<html lang="en-AU" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
${head ? `${head}\n` : ""}<title>${escapeHtml(title)}</title>
<style>
${ticketFontFace(siteUrl)}:root{color-scheme:light;supported-color-schemes:light}
body{margin:0;padding:0}table{border-collapse:collapse}img{border:0;outline:none}a{color:${KIT.black}}
@media only screen and (max-width:620px){
${KIT_PHONE_CSS}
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
<tr><td align="center" class="${admin ? "kao" : "ko"}" style="padding:${admin ? "24px" : "24px 24px 32px 24px"}">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table ${FULL} bgcolor="${KIT.white}" style="width:100%;max-width:600px;background-color:${KIT.white}">
<tr><td class="${admin ? "kap" : "kp"}" align="left" style="padding:32px;font-family:${SANS};color:${KIT.black}">
${body}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

// --- Shared pieces ---

/**
 * The orange wordmark, top left (inline `cid:`: send ticketWordmarkImage() with
 * the email). The frames' wordmark box is 106 x 31 with the 24px-high artwork
 * at its top, so 7px of padding under the image puts the next block where the
 * frames do (32px below the box).
 */
export function kitHeader(): string {
  return `<table ${TABLE}><tr><td style="padding:0 0 7px 0">${wordmarkTag(106, 24)}</td></tr></table>`;
}

/**
 * The customer intro ("Intro · 1125"): an orange eyebrow in IBM Plex Mono Regular 14/1.3 (left out when empty)
 * over the heading, Instrument Sans Bold 24/1.2 with -0.18px tracking (20/1.2, -0.15px on a phone), 8px apart.
 * Plain text.
 */
export function kitIntro(eyebrow: string, heading: string): string {
  return kitStack(
    [
      eyebrow ? kitP(escapeHtml(eyebrow), kitType("mono", 14, 18.2, 400, KIT.orange, WRAP)) : "",
      `<h1 class="kh" style="margin:0;${kitType("sans", 24, 28.8, 700, KIT.black, `letter-spacing:-0.18px;${WRAP}`)}">${escapeHtml(heading)}</h1>`,
    ],
    8,
  );
}

/**
 * Body copy: Body/M (16/1.3, -0.12px) black, or `muted`: Body/S (14/1.3, -0.105px, text/secondary) for the
 * quieter lines ("Didn't ask for these?", "Sent to everyone with a ticket…"). `html` is trusted markup.
 */
export function kitText(html: string, options: { muted?: boolean } = {}): string {
  return options.muted
    ? kitP(html, kitType("sans", 14, 18.2, 400, KIT.muted, `letter-spacing:-0.105px;${WRAP}`))
    : kitP(html, kitType("sans", 16, 20.8, 400, KIT.black, `letter-spacing:-0.12px;${WRAP}`));
}

/** A notice line in IBM Plex Mono (Mono/M, muted), as "Before you go" sets its first line. `html` is trusted markup. */
export interface KitMonoLine {
  mono: string;
}

/**
 * A notice box ("Before you go", "How it works", "What this means", …): 1px black outline, radius 8, padding 24;
 * the title in Instrument Sans Medium 16/1.3 (-0.12px; `smallTitle`: 14/1.3, as the waitlist frame), then the lines in Body/S muted (or Mono/M muted), 8px
 * apart. Lines are trusted markup.
 */
export function kitNotice(title: string, linesHtml: ReadonlyArray<string | KitMonoLine>, options: { smallTitle?: boolean } = {}): string {
  return (
    `<table ${FULL} style="border-collapse:separate;border:1px solid ${KIT.black};border-radius:8px"><tr><td style="padding:24px">` +
    kitStack(
      [
        options.smallTitle
          ? kitP(escapeHtml(title), kitType("sans", 14, 18.2, 500, KIT.black, `letter-spacing:-0.105px;${WRAP}`))
          : kitP(escapeHtml(title), kitType("sans", 16, 20.8, 500, KIT.black, `letter-spacing:-0.12px;${WRAP}`)),
        ...linesHtml.map((line) =>
          typeof line === "string"
            ? kitP(line, kitType("sans", 14, 18.2, 400, KIT.muted, `letter-spacing:-0.105px;${WRAP}`))
            : kitP(line.mono, kitType("mono", 14, 18.2, 400, KIT.muted, WRAP)),
        ),
      ],
      8,
    ) +
    `</td></tr></table>`
  );
}

export type KitIcon = "calendar" | "pin" | "info";

export interface KitDetailRow {
  icon: KitIcon;
  /** Plain text. */
  title: string;
  /** Plain text, muted. */
  lines?: ReadonlyArray<string>;
  /** The underlined link under the lines (trusted markup), e.g. calendar links. */
  linkHtml?: string;
  /**
   * The title and lines in IBM Plex Mono Regular 14/24 (the title black, the lines muted), as Figma "Ticket email
   * v3" sets the ticket emails' date and venue rows; the link stays Instrument Sans. Left out: Instrument Sans.
   */
  mono?: boolean;
}

/** Each icon's tile: the grey rounded square and the black icon in one image (dark mode can't lose either). */
const ICON_TILES: Record<KitIcon, string> = {
  calendar: TICKET_EMAIL_ASSETS.calendarTile,
  pin: TICKET_EMAIL_ASSETS.pinTile,
  info: TICKET_EMAIL_ASSETS.infoTile,
};

/**
 * Detail rows (date, venue, event info, host): a 40px grey icon tile, then the title, muted lines and a link; 24px
 * apart. The tile is the image itself (ICON_TILES), not a cell colour behind a transparent icon: a client that
 * darkens the page in dark mode recolours cells but never images, so the black icon keeps its light tile.
 */
export function kitDetails(siteUrl: string, rows: ReadonlyArray<KitDetailRow>): string {
  const row = (r: KitDetailRow) =>
    `<table ${FULL}><tr>` +
    `<td width="40" valign="top" style="width:40px;font-size:0;line-height:0">` +
    `<img src="${escapeHtml(ticketAssetUrl(siteUrl, ICON_TILES[r.icon]))}" width="40" height="40" alt="" style="display:block;border:0;width:40px;height:40px"></td>` +
    `<td width="16" style="width:16px;font-size:0;line-height:0">&nbsp;</td>` +
    `<td valign="top">` +
    kitStack(
      [
        r.mono
          ? kitP(escapeHtml(r.title), kitType("mono", 14, 18.2, 400, KIT.black, WRAP))
          : kitP(escapeHtml(r.title), kitType("sans", 16, 20.8, 500, KIT.black, `letter-spacing:-0.12px;${WRAP}`)),
        ...(r.lines ?? []).map((l) =>
          kitP(escapeHtml(l), r.mono ? kitType("mono", 14, 18.2, 400, KIT.muted, WRAP) : kitType("sans", 16, 20.8, 400, KIT.muted, `letter-spacing:-0.12px;${WRAP}`)),
        ),
        r.linkHtml ? kitP(r.linkHtml, kitType("sans", 16, 20.8, 500, KIT.black, `letter-spacing:-0.12px;${WRAP}`)) : "",
      ],
      8,
    ) +
    `</td></tr></table>`;
  return kitStack(rows.map(row), 24);
}

export interface KitButton {
  label: string;
  href: string;
  /** The orange call to action (with its arrow) or the white outlined one. */
  kind: "primary" | "secondary";
  /** A shorter label on a phone (the frames' "Reply" for "Reply to organiser"). */
  phoneLabel?: string;
  /** false: no arrow on a phone (as the ticket emails' 375 frames draw "View your ticket"). */
  phoneArrow?: boolean;
}

/**
 * The primary button's arrow: a 20 x 20 black right arrow (a 40 x 40 PNG, sharp
 * at 2x, transparent; drawn by scripts/render-email-icons.ts), hosted on the
 * site's origin like the detail rows' icons. Decorative: the label says it all.
 */
export const KIT_ARROW_PATH = "/email/icons/arrow-right-black.png";
/** The arrow inline (`cid:`), for the emails that load nothing remote (the admin emails): send kitArrowImage() with them. */
export const KIT_ARROW_CID = "arrow-right@sheltuh.com.au";
/** The same PNG as public/email/icons/arrow-right-black.png (a test keeps them equal). */
export const KIT_ARROW_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAYAAACM/rhtAAAAZ0lEQVR42u3YOwoAIRAE0b7d3P8ansBMEWbBwMRAadYqmPyBiB+JiGguJJWccAQOWMupjsgZaImMRIEECRIkyMPIWJwKJ2cbeRP3TfkV0H6Jn9zJ4MCBA/fCjcX+2Wn/cLf/+iCi23UCwO4hGYWoYAAAAABJRU5ErkJggg==";

/** The arrow's inline attachment, for `kitButtons(…, { inlineArrow: true })`. */
export function kitArrowImage(): InlineImage {
  return { cid: KIT_ARROW_CID, contentType: "image/png", content: Buffer.from(KIT_ARROW_PNG_BASE64, "base64"), filename: "arrow.png" };
}

function buttonCell(siteUrl: string, b: KitButton, phoneSize = true, inlineArrow = false, phoneClass = "kbp"): string {
  if (b.kind === "primary") {
    // Medium 18 (24px line: 16 + 24 + 16 = the frames' 56px), -0.135px tracking; the 20px arrow 8px after the
    // label, centred on it. One line (white-space:nowrap). On a phone, 48px with a Medium 16 label.
    const src = inlineArrow ? `cid:${KIT_ARROW_CID}` : ticketAssetUrl(siteUrl, KIT_ARROW_PATH);
    const arrow = `<img${b.phoneArrow === false ? ' class="kna"' : ""} src="${escapeHtml(src)}" width="20" height="20" alt="" style="display:inline-block;border:0;width:20px;height:20px;margin:0 0 0 8px;vertical-align:-4px">`;
    return (
      `<table ${FULL}><tr><td align="center" bgcolor="${KIT.orange}" style="background-color:${KIT.orange};border-radius:8px;mso-padding-alt:16px 24px">` +
      `<a${phoneSize ? ` class="${phoneClass}"` : ""} href="${escapeHtml(b.href)}" style="display:block;padding:16px 24px;${kitType("sans", 18, 24, 500, KIT.black, "letter-spacing:-0.135px;text-align:center;text-decoration:none;white-space:nowrap")}">${b.phoneLabel ? `<span class="kna">${escapeHtml(b.label)}</span><!--[if !mso]><!--><span style="display:none;max-height:0;overflow:hidden" class="kpl">${escapeHtml(b.phoneLabel)}</span><!--<![endif]-->` : escapeHtml(b.label)}${arrow}</a>` +
      `</td></tr></table>`
    );
  }
  return (
    `<table ${FULL} style="border-collapse:separate"><tr><td align="center" bgcolor="${KIT.white}" style="background-color:${KIT.white};border:1.5px solid ${KIT.black};border-radius:8px;mso-padding-alt:14px 24px">` +
    `<a class="kbs" href="${escapeHtml(b.href)}" style="display:block;padding:14.5px 24px;${kitType("sans", 16, 24, 500, KIT.black, "letter-spacing:-0.12px;text-align:center;text-decoration:none;white-space:nowrap")}">${escapeHtml(b.label)}</a>` +
    `</td></tr></table>`
  );
}

/**
 * The actions row (`siteUrl`: the origin the primary button's arrow is hosted on; `inlineArrow`: the arrow inline
 * instead, KIT_ARROW_CID). Two buttons: equal halves 16px apart (8 on a phone, still side by side). One button:
 * the full width; `centre`, as wide as its label and centred (the 1125 frames), 48px on a phone; `hug`, as wide as
 * its label on the left (the organiser emails), the full width on a phone at its desktop size.
 */
export function kitButtons(
  siteUrl: string,
  buttons: ReadonlyArray<KitButton>,
  options: { hug?: boolean; centre?: boolean; inlineArrow?: boolean } = {},
): string {
  const inline = options.inlineArrow ?? false;
  if (buttons.length === 0) return "";
  if (buttons.length === 1) {
    if (options.centre) return `<table ${TABLE} align="center" style="margin:0 auto"><tr><td>${buttonCell(siteUrl, buttons[0], true, inline, "kbh")}</td></tr></table>`;
    // The organiser frames keep the 56px button with its 18px label on a phone, full width.
    return options.hug
      ? `<table ${TABLE} class="kw"><tr><td>${buttonCell(siteUrl, buttons[0], false, inline)}</td></tr></table>`
      : buttonCell(siteUrl, buttons[0], true, inline);
  }
  const [a, b] = buttons;
  return (
    `<table ${FULL}><tr>` +
    `<td class="kl" width="50%" valign="top" style="width:50%;padding-right:8px">${buttonCell(siteUrl, a, true, inline)}</td>` +
    `<td class="kr" width="50%" valign="top" style="width:50%;padding-left:8px">${buttonCell(siteUrl, b, true, inline)}</td>` +
    `</tr></table>`
  );
}

export interface KitSummaryRow {
  /** Plain text. */
  label: string;
  /** Plain text. */
  value: string;
  /** The value in IBM Plex Mono (the order reference). */
  mono?: boolean;
}

/**
 * The order / refund summary (Figma "Order summary", 769:12126): hairlines above and below, padding 24 0, 8px
 * between everything; the title H4 (Bold 20 / 24, -0.15); each row's label Body/M muted, its value IBM Plex Mono
 * 14 (Instrument Sans Medium 16 when not mono); the total Medium 16 both sides; then the notes, Body/S muted.
 */
export function kitSummary(input: { title: string; rows: ReadonlyArray<KitSummaryRow>; total: KitSummaryRow; notes?: ReadonlyArray<string> }): string {
  const row = (r: KitSummaryRow, total = false) =>
    `<tr><td valign="top" style="padding:8px 12px 0 0;${kitType("sans", 16, 20.8, total ? 500 : 400, total ? KIT.black : KIT.muted, "letter-spacing:-0.12px")}">${escapeHtml(r.label)}</td>` +
    `<td align="right" valign="top" style="padding:8px 0 0 0;white-space:nowrap;${
      r.mono && !total ? kitType("mono", 14, 20.8, 400, KIT.black) : kitType("sans", 16, 20.8, 500, KIT.black, "letter-spacing:-0.12px")
    }">${escapeHtml(r.value)}</td></tr>`;
  return (
    `<table ${FULL}><tr><td style="border-top:1px solid ${KIT.line};border-bottom:1px solid ${KIT.line};padding:24px 0">` +
    `<h2 style="margin:0;${kitType("sans", 20, 24, 700, KIT.black, "letter-spacing:-0.15px")}">${escapeHtml(input.title)}</h2>` +
    `<table ${FULL}>${input.rows.map((r) => row(r)).join("")}${row(input.total, true)}</table>` +
    (input.notes ?? []).map((n) => kitP(escapeHtml(n), kitType("sans", 14, 18.2, 400, KIT.muted, "letter-spacing:-0.105px;padding-top:8px"))).join("") +
    `</td></tr></table>`
  );
}

/** "Going with friends?" (Figma "Email / Tell a friend", 769:12136): a cream box, radius 12, padding 24; the title H4, the line Body/M muted, the chips Medium 14 (white, 1.5px black outline), 8px apart. */
export function kitTellAFriend(links: ReadonlyArray<{ label: string; href: string }>): string {
  const chip = (l: { label: string; href: string }) =>
    `<a href="${escapeHtml(l.href)}" style="display:inline-block;margin:8px 8px 0 0;padding:8px 16px;border:1.5px solid ${KIT.black};border-radius:8px;background-color:${KIT.white};${kitType("sans", 14, 18.2, 500, KIT.black, "letter-spacing:-0.105px;text-decoration:none;white-space:nowrap")}">${escapeHtml(l.label)}</a>`;
  return (
    `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:12px;border-collapse:separate"><tr><td style="padding:24px">` +
    `<h2 style="margin:0;${kitType("sans", 20, 24, 700, KIT.black, "letter-spacing:-0.15px")}">Going with friends?</h2>` +
    kitP("Send them the event so you can go together.", kitType("sans", 16, 20.8, 400, KIT.muted, "letter-spacing:-0.12px;padding-top:8px")) +
    // The chips' right margins (8 each) sit in an 8px-wider box, so a full row's last chip doesn't wrap early.
    `<div style="padding-top:8px;margin-right:-8px;font-size:0;line-height:0">${links.map(chip).join("")}</div>` +
    `</td></tr></table>`
  );
}

/** A link without an underline, as the 1125 frames draw the detail rows' and the help line's links. `labelHtml` is trusted markup. */
export function kitBareLink(href: string, labelHtml: string, colour: string = KIT.black): string {
  return `<a href="${escapeHtml(href)}" style="color:${colour};text-decoration:none">${labelHtml}</a>`;
}

/**
 * "Need a hand? support@…" (customer: Body/M 16/1.3, -0.12px, left; the address a link without an underline, as
 * the 1125 frames draw it) or "Need help? support@…" (organiser: 14/18, -0.105px, centred, underlined).
 */
export function kitHelp(tone: EmailTone): string {
  return tone === "customer"
    ? kitP(`Need a hand? ${kitBareLink(`mailto:${SUPPORT_EMAIL}`, escapeHtml(SUPPORT_EMAIL))}`, kitType("sans", 16, 20.8, 400, KIT.black, "letter-spacing:-0.12px"))
    : kitP(`Need help? ${kitLink(`mailto:${SUPPORT_EMAIL}`, escapeHtml(SUPPORT_EMAIL))}`, kitType("sans", 14, 18, 400, KIT.black, "letter-spacing:-0.105px;text-align:center"));
}

/** The help line as plain text. */
export function kitHelpText(tone: EmailTone): string {
  return `${tone === "customer" ? "Need a hand?" : "Need help?"} ${SUPPORT_EMAIL}`;
}

export const KIT_TAGLINE = "Find your place, find your people.";

export interface KitFooterInput {
  siteUrl: string;
  /** The email's tone (the footer itself is the same in both). */
  tone: EmailTone;
  /** Why the reader got this email (plain text); no line when absent. */
  reason?: string;
  /** An optional link after the reason, e.g. "Stop these emails", and plain text after it. */
  reasonLink?: { label: string; href: string; after?: string };
  /** More links on a line of their own under the reason (underlined, " · " between): e.g. "Report this message". */
  links?: ReadonlyArray<{ label: string; href: string }>;
}

function footerLinks(siteUrl: string) {
  const site = siteUrl.replace(/\/+$/, "");
  return [
    { label: "Privacy policy", href: `${site}/privacy` },
    { label: "Terms", href: `${site}/terms` },
    { label: "Help centre", href: `${site}/help` },
  ];
}

/**
 * The footer, the same in both tones (the final organiser and customer
 * frames): a hairline, the orange wordmark, the tagline, then in IBM Plex
 * Mono Regular 12/16, muted, untracked and 8px apart: "Sheltüh · Melbourne",
 * Privacy policy · Terms · Help centre (links without an underline, two
 * spaces either side of each dot), and why the reader got this email.
 * Centred; every line wraps. (The frames' company line is left out until the
 * owner confirms the company details.)
 */
export function kitFooter({ siteUrl, reason, reasonLink, links }: KitFooterInput): string {
  const small = kitType("mono", 12, 15.6, 400, KIT.muted, WRAP);
  const linkLine = footerLinks(siteUrl)
    .map((l) => `<a href="${escapeHtml(l.href)}" style="color:${KIT.muted};text-decoration:none">${escapeHtml(l.label)}</a>`)
    .join("&nbsp;&nbsp;&middot;&nbsp;&nbsp;");
  return (
    `<table ${FULL}><tr><td align="center" style="border-top:1px solid ${KIT.line};padding:24px 0 0 0">` +
    // The frames' footer wordmark box is 88 x 26 (the 20px artwork at its top): 6px under it, as kitHeader.
    `<table ${TABLE} align="center"><tr><td style="padding:0 0 6px 0">${wordmarkTag(88, 20)}</td></tr></table>` +
    kitP(KIT_TAGLINE, kitType("sans", 14, 18.2, 400, KIT.muted, "letter-spacing:-0.105px;text-align:center;padding-top:8px")) +
    kitP("Shelt&uuml;h &middot; Melbourne", `${small};text-align:center;padding-top:8px`) +
    kitP(linkLine, `${small};text-align:center;padding-top:8px`) +
    (reason
      ? kitP(
          escapeHtml(reason) +
            (reasonLink ? ` ${kitLink(reasonLink.href, escapeHtml(reasonLink.label), KIT.muted)}${escapeHtml(reasonLink.after ?? "")}` : ""),
          `${small};text-align:center;padding-top:8px`,
        )
      : "") +
    (links?.length
      ? kitP(links.map((l) => kitLink(l.href, escapeHtml(l.label), KIT.muted)).join("&nbsp;&nbsp;&middot;&nbsp;&nbsp;"), `${small};text-align:center;padding-top:8px`)
      : "") +
    `</td></tr></table>`
  );
}

/** The footer as plain text. */
export function kitFooterText({ siteUrl, reason, reasonLink, links }: KitFooterInput): string {
  return [
    KIT_TAGLINE,
    "Sheltüh · Melbourne",
    footerLinks(siteUrl)
      .map((l) => `${l.label}: ${l.href}`)
      .join(" · "),
    ...(reason ? [reason] : []),
    ...(reasonLink ? [`${reasonLink.label}${(reasonLink.after ?? "").replace(/\.$/, "")}: ${reasonLink.href}`] : []),
    ...(links ?? []).map((l) => `${l.label}: ${l.href}`),
  ].join("\n");
}

// --- The 1125 customer pieces ---

/** The deadline band's clock: 16 x 16 in the band's brown (a 40 x 40 PNG; scripts/render-email-icons.ts). */
export const KIT_CLOCK_BROWN_PATH = "/email/icons/clock-brown.png";
/** The deadline band ("Confirm by Sat 14 Nov, 3:12 pm"): its colours, from the 1125 frames. */
export const KIT_BAND = { bg: "#fcebd6", text: "#8a4b0f" } as const;
const BAND = KIT_BAND;

export interface KitEventSummaryInput {
  siteUrl: string;
  /** Plain text. */
  title: string;
  /** "Sat 14 Nov · 5–9 pm" (Mono/M, black). */
  dateLine: string;
  /** "Interconnect Studio · Coburg North" (Mono/M, muted). */
  venueLine: string;
  /** The event image's absolute https URL, or null (no image cell). */
  imageUrl: string | null;
  /** "View event →" under the text, on the right (Medium 14, underlined). */
  viewLink?: { label: string; href: string };
  /** The band along the card's foot (Mono/M brown on peach, a 16px clock): "Confirm by Sat 14 Nov, 3:12 pm". */
  deadline?: string;
}

/**
 * "Email / Event summary · 1125": white, a 1px border/subtle outline, radius 16; a row, padding 16, gap 16: the
 * 88px image (radius 8) and the text (gap 8): the title (Bold 20/1.2, -0.15px), the date line (Mono/M black) and
 * the venue line (Mono/M muted) and an optional "View event →" on the right, the row's items centred (top-aligned
 * on a phone, `.kv`); and an optional deadline band along the foot (padding 8/16, gap 8, its bottom
 * corners rounded with the card's).
 */
export function kitEventSummary(card: KitEventSummaryInput): string {
  const image = card.imageUrl
    ? `<td class="kv" width="88" valign="middle" style="width:88px"><img src="${escapeHtml(card.imageUrl)}" width="88" height="88" alt="${escapeHtml(card.title)}" style="display:block;border:0;width:88px;height:88px;object-fit:cover;border-radius:8px;${kitType("sans", 12, 16, 400, KIT.muted)}"></td><td width="16" style="width:16px;font-size:0;line-height:0">&nbsp;</td>`
    : "";
  const text = kitStack(
    [
      kitP(escapeHtml(card.title), kitType("sans", 20, 24, 700, KIT.black, `letter-spacing:-0.15px;${WRAP}`)),
      card.dateLine ? kitP(escapeHtml(card.dateLine), kitType("mono", 14, 18.2, 400, KIT.black, WRAP)) : "",
      card.venueLine ? kitP(escapeHtml(card.venueLine), kitType("mono", 14, 18.2, 400, KIT.muted, WRAP)) : "",
      card.viewLink
        ? kitP(kitLink(card.viewLink.href, `${escapeHtml(card.viewLink.label)}&nbsp;&rarr;`, KIT.black), kitType("sans", 14, 18.2, 500, KIT.black, "letter-spacing:-0.105px;text-align:right"))
        : "",
    ],
    8,
  );
  const band = card.deadline
    ? `<tr><td bgcolor="${BAND.bg}" style="background-color:${BAND.bg};border-radius:0 0 15px 15px;padding:8px 16px">` +
      `<table ${TABLE}><tr><td width="16" valign="middle" style="width:16px;font-size:0;line-height:0"><img src="${escapeHtml(ticketAssetUrl(card.siteUrl, KIT_CLOCK_BROWN_PATH))}" width="16" height="16" alt="" style="display:block;border:0;width:16px;height:16px"></td>` +
      `<td width="8" style="width:8px;font-size:0;line-height:0">&nbsp;</td>` +
      `<td valign="middle">${kitP(escapeHtml(card.deadline), kitType("mono", 14, 18.2, 400, BAND.text, WRAP))}</td></tr></table>` +
      `</td></tr>`
    : "";
  return (
    `<table ${FULL} bgcolor="${KIT.white}" style="background-color:${KIT.white};border:1px solid ${KIT.line};border-radius:16px;border-collapse:separate">` +
    `<tr><td style="padding:16px"><table ${FULL}><tr>${image}<td class="kv" valign="middle">${text}</td></tr></table></td></tr>` +
    band +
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
 * The organiser's message ("Organiser message · 1125"): cream, radius 16, padding 24, gap 16; a Mono/S muted line
 * ("From Here & Now Collective · 13 Nov, 4:10 pm"), then the paragraphs in Body/M. Plain text in, escaped here;
 * the message's own line breaks are kept inside each paragraph.
 */
export function kitOrganiserMessage(fromLine: string, paragraphs: ReadonlyArray<string>): string {
  return (
    `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:16px;border-collapse:separate"><tr><td style="padding:24px">` +
    kitStack(
      [
        kitP(escapeHtml(fromLine), kitType("mono", 12, 15.6, 400, KIT.muted, WRAP)),
        ...paragraphs.map((para) => kitP(escapeHtml(para).replace(/\n/g, "<br>"), kitType("sans", 16, 20.8, 400, KIT.black, `letter-spacing:-0.12px;${WRAP}`))),
      ],
      16,
    ) +
    `</td></tr></table>`
  );
}

/**
 * The member welcome's steps (578:12753): cream cards (radius 16, padding 16), 16px apart; each a black chip
 * (padding 8, radius 8) with its number in white Mono/M, then, 16px across, the title (Body/S Strong: Medium
 * 14/1.3, -0.105px) over the description (Body/S muted), 8px apart.
 */
export function kitNumberedCards(steps: ReadonlyArray<{ title: string; description: string }>): string {
  const card = (st: { title: string; description: string }, i: number) =>
    `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:16px;border-collapse:separate"><tr><td style="padding:16px"><table ${FULL}><tr>` +
    `<td valign="top" style="width:1px"><table ${TABLE}><tr><td bgcolor="${KIT.black}" style="background-color:${KIT.black};border-radius:8px;padding:8px;white-space:nowrap;${kitType("mono", 14, 18.2, 400, KIT.white)}">${String(i + 1).padStart(2, "0")}</td></tr></table></td>` +
    `<td width="16" style="width:16px;font-size:0;line-height:0">&nbsp;</td>` +
    `<td valign="top">` +
    kitStack(
      [
        kitP(escapeHtml(st.title), kitType("sans", 14, 18.2, 500, KIT.black, `letter-spacing:-0.105px;${WRAP}`)),
        kitP(escapeHtml(st.description), kitType("sans", 14, 18.2, 400, KIT.muted, `letter-spacing:-0.105px;${WRAP}`)),
      ],
      8,
    ) +
    `</td></tr></table></td></tr></table>`;
  return kitStack(steps.map(card), 16);
}

/**
 * "More from people you follow": a hairline, 16px under it a Body/S Strong label, then chips 8px apart (1px black
 * outline, radius 8, padding 8/16, Body/S), each a link. `chips` are plain text.
 */
export function kitChips(label: string, chips: ReadonlyArray<{ label: string; href: string }>): string {
  const chip = (c: { label: string; href: string }) =>
    `<a href="${escapeHtml(c.href)}" style="display:inline-block;margin:8px 8px 0 0;padding:8px 16px;border:1px solid ${KIT.black};border-radius:8px;background-color:${KIT.white};${kitType("sans", 14, 18.2, 400, KIT.black, "letter-spacing:-0.105px;text-decoration:none;white-space:nowrap")}">${escapeHtml(c.label)}</a>`;
  return (
    `<table ${FULL}><tr><td style="border-top:1px solid ${KIT.line};padding:16px 0 0 0">` +
    kitP(escapeHtml(label), kitType("sans", 14, 18.2, 500, KIT.black, "letter-spacing:-0.105px")) +
    `<div style="font-size:0;line-height:0">${chips.map(chip).join("")}</div>` +
    `</td></tr></table>`
  );
}

/** A lone underlined link line (Medium 14/1.3, -0.105px): "Unfollow Here & Now Collective". Plain-text label. */
export function kitLinkLine(label: string, href: string): string {
  return kitP(kitLink(href, escapeHtml(label)), kitType("sans", 14, 18.2, 500, KIT.black, "letter-spacing:-0.105px"));
}

/** A photo across the column (the invite frames: 536 x 200, 343 x 160 on a phone, radius 16), cropped to fill. */
export function kitPhoto(src: string, alt: string): string {
  if (!/^https?:\/\//i.test(src)) return "";
  return `<img class="kph" src="${escapeHtml(src)}" width="536" height="200" alt="${escapeHtml(alt)}" style="display:block;border:0;width:100%;max-width:536px;height:200px;object-fit:cover;border-radius:16px">`;
}

// --- The compact Ticket card (the reminder; the accept and transfer emails) ---

export interface KitTicketCardInput {
  /** "Sat 14 Nov · 5–9 pm" (plain text). */
  dateLine: string;
  title: string;
  venue: string;
  /** The event image's absolute https URL, or null (no image cell). */
  imageUrl: string | null;
  /** The title as a link (the event's page), e.g. in the follower email. */
  href?: string;
  /** An optional holder row: "Sam Lee · Second release" and "1 of 1". */
  holder?: { name: string; count: string };
}

/** The 1120 Ticket card, Active, without its status bar or button: white, 1px border/subtle, radius 16, padding 16; an 88px image, then date, title, venue. */
export function kitTicketCard(card: KitTicketCardInput): string {
  const image = card.imageUrl
    ? `<td width="88" valign="middle" style="width:88px"><img src="${escapeHtml(card.imageUrl)}" width="88" height="88" alt="${escapeHtml(card.title)}" style="display:block;border:0;width:88px;height:88px;object-fit:cover;border-radius:8px;${kitType("sans", 12, 16, 400, KIT.muted)}"></td><td width="16" style="width:16px;font-size:0;line-height:0">&nbsp;</td>`
    : "";
  const text = kitStack(
    [
      card.dateLine ? kitP(escapeHtml(card.dateLine), kitType("mono", 12, 16, 400, KIT.black)) : "",
      kitP(card.href ? kitLink(card.href, escapeHtml(card.title), KIT.black, "text-decoration:none") : escapeHtml(card.title), kitType("sans", 20, 28, 600, KIT.black, WRAP)),
      card.venue ? kitP(escapeHtml(card.venue), kitType("sans", 14, 20, 400, KIT.black, WRAP)) : "",
    ],
    4,
  );
  const holder = card.holder
    ? `<tr><td style="padding:16px 0 0 0"><table ${FULL}><tr><td valign="top" style="${kitType("sans", 14, 20, 600, KIT.black, WRAP)}">${escapeHtml(card.holder.name)}</td><td align="right" valign="top" style="padding-left:12px;white-space:nowrap;${kitType("mono", 12, 16, 400, KIT.black)}">${escapeHtml(card.holder.count)}</td></tr></table></td></tr>`
    : "";
  return (
    `<table ${FULL} bgcolor="${KIT.white}" style="background-color:${KIT.white};border:1px solid ${KIT.line};border-radius:16px;border-collapse:separate"><tr><td style="padding:16px">` +
    `<table ${FULL}><tr><td><table ${FULL}><tr>${image}<td valign="middle">${text}</td></tr></table></td></tr>${holder}</table>` +
    `</td></tr></table>`
  );
}

// --- Organiser pieces ---

/**
 * The organiser hero: a black panel, radius 16, an orange mono eyebrow and,
 * 16px under it, a two-line heading (white, then orange), Bold 24/29 with
 * -0.18px tracking (20/24, -0.15px on a phone). Without `photo` (A3 to A5,
 * the member welcome and the invite, admin and ops emails), the panel is
 * 40 / 32 padded (32 / 24 on a phone). With `photo` (A1, A2 and B1's final
 * frames), the 2:1 photo sits on top, 16px in from the panel's top and sides;
 * 24px under it the text, 8px further in (24 from the panel's sides), 32
 * above the panel's bottom.
 *
 * `photo.src` is a hosted asset's absolute URL off the site's origin
 * (ticketAssetUrl, as the detail rows' icons), so a local http dev server
 * shows it too; anything that isn't http(s) is left out. It fills its cell:
 * 504 wide in the 600 column (less its 32px padding and the panel's 16; the
 * `width` Outlook uses), the panel's width less 32 on a phone, height auto.
 */
export function kitHero(input: { eyebrow: string; line1: string; line2: string; photo?: { src: string; alt: string } }): string {
  const photo =
    input.photo && /^https?:\/\//i.test(input.photo.src)
      ? `<tr><td style="padding:16px 16px 0 16px"><img src="${escapeHtml(input.photo.src)}" width="504" alt="${escapeHtml(input.photo.alt)}" style="display:block;border:0;width:100%;max-width:100%;height:auto;border-radius:16px"></td></tr>`
      : "";
  const text =
    kitP(escapeHtml(input.eyebrow), kitType("mono", 12, 16, 400, KIT.orange)) +
    `<h1 class="khh" style="margin:0;padding-top:16px;${kitType("sans", 24, 29, 700, KIT.white, `letter-spacing:-0.18px;${WRAP}`)}">${escapeHtml(input.line1)}<br><span style="color:${KIT.orange}">${escapeHtml(input.line2)}</span></h1>`;
  return (
    `<table ${FULL} bgcolor="${KIT.black}" style="background-color:${KIT.black};border-radius:16px;border-collapse:separate">` +
    photo +
    (photo ? `<tr><td style="padding:24px 24px 32px 24px">${text}</td></tr>` : `<tr><td class="khp" style="padding:40px 32px">${text}</td></tr>`) +
    `</table>`
  );
}

/** The organiser body: the greeting (Medium) and paragraphs, 16/21 with -0.12px tracking, 16px apart. Plain text. */
export function kitBody(greeting: string, paragraphs: ReadonlyArray<string>): string {
  const body = (weight: number) => kitType("sans", 16, 21, weight, KIT.black, `letter-spacing:-0.12px;${WRAP}`);
  return kitStack(
    [
      greeting ? kitP(escapeHtml(greeting), body(500)) : "",
      ...paragraphs.map((p) => kitP(escapeHtml(p), body(400))),
    ],
    16,
  );
}

export interface KitStep {
  title: string;
  description: string;
  link?: { label: string; href: string };
}

const stepNumber = (i: number) => String(i + 1).padStart(2, "0");

/**
 * Numbered steps, as the final organiser frames draw them (B1, A1 to A5): a
 * mono 12 muted eyebrow, an optional Bold 20/1.2 heading (-0.15px), then
 * cream cards (radius 16, padding 24), all 16px apart. Each card: a 48px
 * orange chip (radius 8) with its number in IBM Plex Mono Regular 14/1.3,
 * black; 16px across, the title (Medium 16/1.3, -0.12px, black), 8px under it
 * the description (Regular 14/1.3, -0.105px, muted) and an optional link
 * (Medium 14/1.3, -0.105px, underlined, muted). The 1.3 and 1.2 line heights
 * are rounded to whole pixels (21, 18, 24), which Outlook renders as the
 * browsers do. The member welcome shares these cards.
 */
export function kitSteps(input: { eyebrow?: string; heading?: string; steps: ReadonlyArray<KitStep> }): string {
  const card = (s: KitStep, i: number) =>
    `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:16px;border-collapse:separate"><tr><td style="padding:24px"><table ${FULL}><tr>` +
    `<td width="48" valign="top" style="width:48px"><table ${TABLE}><tr><td width="48" height="48" align="center" valign="middle" bgcolor="${KIT.orange}" style="width:48px;height:48px;border-radius:8px;background-color:${KIT.orange};${kitType("mono", 14, 18, 400, KIT.black)}">${stepNumber(i)}</td></tr></table></td>` +
    `<td width="16" style="width:16px;font-size:0;line-height:0">&nbsp;</td>` +
    `<td valign="top">` +
    kitStack(
      [
        kitP(escapeHtml(s.title), kitType("sans", 16, 21, 500, KIT.black, `letter-spacing:-0.12px;${WRAP}`)),
        kitP(escapeHtml(s.description), kitType("sans", 14, 18, 400, KIT.muted, `letter-spacing:-0.105px;${WRAP}`)),
        s.link ? kitP(kitLink(s.link.href, escapeHtml(s.link.label), KIT.muted), kitType("sans", 14, 18, 500, KIT.muted, "letter-spacing:-0.105px")) : "",
      ],
      8,
    ) +
    `</td></tr></table></td></tr></table>`;
  return kitStack(
    [
      input.eyebrow ? kitP(escapeHtml(input.eyebrow), kitType("mono", 12, 16, 400, KIT.muted)) : "",
      input.heading ? kitP(escapeHtml(input.heading), kitType("sans", 20, 24, 700, KIT.black, `letter-spacing:-0.15px;${WRAP}`)) : "",
      ...input.steps.map(card),
    ],
    16,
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

/**
 * Stat tiles, two by two, 16px apart: cream, radius 16, padding 24, the number
 * (Bold 24/1.2, -0.15px; 20/24 on a phone) over its label (14/1.3, muted), 8px
 * apart. Plain text.
 */
export function kitStats(tiles: ReadonlyArray<{ value: string; label: string }>): string {
  const tile = (t: { value: string; label: string }) =>
    `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:16px;border-collapse:separate"><tr><td style="padding:24px">` +
    kitP(escapeHtml(t.value), kitType("sans", 24, 29, 700, KIT.black, "letter-spacing:-0.15px"), "ksv") +
    kitP(escapeHtml(t.label), kitType("sans", 14, 18, 400, KIT.muted, "padding-top:8px")) +
    `</td></tr></table>`;
  const rows: string[] = [];
  for (let i = 0; i < tiles.length; i += 2) {
    const pair = tiles.slice(i, i + 2);
    rows.push(
      `<table ${FULL}><tr>` +
        `<td width="50%" valign="top" style="width:50%;padding-right:8px">${tile(pair[0])}</td>` +
        `<td width="50%" valign="top" style="width:50%;padding-left:8px">${pair[1] ? tile(pair[1]) : ""}</td>` +
        `</tr></table>`,
    );
  }
  return kitStack(rows, 16);
}

/** The sign-off, 16/21: line 1 regular, line 2 Medium, each 8px down. Plain text. */
export function kitSignOff(line1: string, line2: string): string {
  return (
    kitP(escapeHtml(line1), kitType("sans", 16, 21, 400, KIT.black, "padding-top:8px")) +
    kitP(escapeHtml(line2), kitType("sans", 16, 21, 500, KIT.black, "padding-top:8px"))
  );
}
