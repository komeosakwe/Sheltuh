import { escapeHtml } from "./email-layout";
import { KIT, kitP, kitPage, kitStack, kitType } from "./email-kit";
import { wordmarkTag } from "./email-ticket-layout";

/**
 * The admin and ops emails' template, Figma's "02 · Admin & ops" (579:12160, one template for every admin email,
 * 1125): a white 600px column (padding 32, blocks 24 apart) on the warm grey page (padding 24; on a phone the
 * column edge to edge, padding 24/16); the wordmark with a black "Admin" pill; an optional alert banner; a
 * status line (an 8px dot and a Mono/S label) over the heading (Bold 24/1.2; 20/1.2 on a phone) and an optional
 * lead; label / value rows between hairlines; an optional cream box; one or two 48px buttons (no arrow); the
 * "In Admin: Admin → …" path; and the admin footer.
 *
 * Nothing remote: the wordmark is inline (cid), the dot and pill are cells. Email-client safe as the rest of the
 * kit (tables, inline styles, bgcolor beside every background, mso padding on the buttons). Every builder escapes
 * plain text before it reaches these helpers, except where a parameter says it takes trusted markup.
 */

const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;
const FULL = `${TABLE} width="100%"`;
const WRAP = "overflow-wrap:break-word;word-wrap:break-word";

/** The status dot's colours: orange (needs a person), green (done: published, joined), black (a heads-up). */
export const ADMIN_DOT = { orange: KIT.orange, green: "#2e6b3a", black: KIT.black } as const;
export type AdminDot = keyof typeof ADMIN_DOT;

/** The phone values (≤620px): the page without padding, the column 24/16. */
const ADMIN_PHONE_CSS = `.kao{padding:0!important}
.kap{padding:24px 16px!important}
.kah{font-size:20px!important;line-height:24px!important;letter-spacing:-0.15px!important}
.kal{width:112px!important}`;

/** The page. `body`: the column's blocks (trusted markup), 24px apart. */
export function adminPage(input: { title: string; preheader: string; siteUrl: string; blocks: ReadonlyArray<string> }): string {
  return kitPage({
    title: input.title,
    preheader: input.preheader,
    siteUrl: input.siteUrl,
    tone: "organiser",
    phoneCss: ADMIN_PHONE_CSS,
    variant: "admin",
    body: kitStack(input.blocks, 24),
  });
}

/** The wordmark (106 x 24, its 31px box) and, on the right, the black "Admin" pill (h24, px8, Medium 12, white). */
export function adminHeader(): string {
  return (
    `<table ${FULL}><tr>` +
    `<td valign="middle" style="padding:0 0 7px 0">${wordmarkTag(106, 24)}</td>` +
    `<td align="right" valign="middle"><table ${TABLE}><tr><td bgcolor="${KIT.black}" style="background-color:${KIT.black};border-radius:100px;padding:3px 8px;white-space:nowrap;${kitType("sans", 12, 18, 500, KIT.white, "letter-spacing:-0.09px")}">Admin</td></tr></table></td>` +
    `</tr></table>`
  );
}

/** The alert banner: radius 8, padding 16, Medium 14: orange with black text (a payment problem) or black with white (a surge). Plain text. */
export function adminBanner(text: string, tone: "orange" | "black"): string {
  const bg = tone === "orange" ? KIT.orange : KIT.black;
  const fg = tone === "orange" ? KIT.black : KIT.white;
  return `<table ${FULL}><tr><td bgcolor="${bg}" style="background-color:${bg};border-radius:8px;padding:16px;${kitType("sans", 14, 18.2, 500, fg, `letter-spacing:-0.105px;${WRAP}`)}">${escapeHtml(text)}</td></tr></table>`;
}

/** The status line (the dot, 8px across, and a Mono/S muted label), the heading and an optional lead (Body/M), 8px apart. Plain text. */
export function adminIntro(input: { dot: AdminDot; status: string; heading: string; lead?: string }): string {
  const status =
    `<table ${TABLE}><tr>` +
    `<td width="8" valign="middle" style="width:8px;font-size:0;line-height:0"><table ${TABLE}><tr><td width="8" height="8" bgcolor="${ADMIN_DOT[input.dot]}" style="width:8px;height:8px;background-color:${ADMIN_DOT[input.dot]};border-radius:2px;font-size:0;line-height:0">&nbsp;</td></tr></table></td>` +
    `<td width="8" style="width:8px;font-size:0;line-height:0">&nbsp;</td>` +
    `<td valign="middle">${kitP(escapeHtml(input.status), kitType("mono", 12, 15.6, 400, KIT.muted, WRAP))}</td>` +
    `</tr></table>`;
  return kitStack(
    [
      status,
      `<h1 class="kah" style="margin:0;${kitType("sans", 24, 28.8, 700, KIT.black, `letter-spacing:-0.18px;${WRAP}`)}">${escapeHtml(input.heading)}</h1>`,
      input.lead ? kitP(escapeHtml(input.lead), kitType("sans", 16, 20.8, 400, KIT.black, `letter-spacing:-0.12px;${WRAP}`)) : "",
    ],
    8,
  );
}

export interface AdminRow {
  /** Plain text. */
  label: string;
  /** Plain text. */
  value: string;
  /** The value in IBM Plex Mono 14 (dates, the organiser's approval), else Instrument Sans Medium 14. */
  mono?: boolean;
}

/** Label / value rows: a hairline above each, padding 16 0, the label Mono/S muted in a 144px column (112 on a phone), 16px before the value. */
export function adminRows(rows: ReadonlyArray<AdminRow>): string {
  if (rows.length === 0) return "";
  const row = (r: AdminRow) =>
    `<tr>` +
    `<td class="kal" width="144" valign="top" style="width:144px;border-top:1px solid ${KIT.line};padding:16px 16px 16px 0;${kitType("mono", 12, 18.2, 400, KIT.muted, WRAP)}">${escapeHtml(r.label)}</td>` +
    `<td valign="top" style="border-top:1px solid ${KIT.line};padding:16px 0;${r.mono ? kitType("mono", 14, 18.2, 400, KIT.black, WRAP) : kitType("sans", 14, 18.2, 500, KIT.black, `letter-spacing:-0.105px;${WRAP}`)}">${escapeHtml(r.value)}</td>` +
    `</tr>`;
  return `<table ${FULL} style="table-layout:fixed">${rows.map(row).join("")}</table>`;
}

/**
 * The rows under a caption (Mono/S muted, 8px above the first hairline): the
 * admin emails' "As submitted by the organiser:", so an organiser's own text
 * never reads as ours.
 */
export function adminSubmittedRows(caption: string, rows: ReadonlyArray<AdminRow>): string {
  if (rows.length === 0) return "";
  return kitStack([kitP(escapeHtml(caption), kitType("mono", 12, 15.6, 400, KIT.muted, WRAP)), adminRows(rows)], 8);
}

/** The cream box ("What changed", "What to check"): radius 16, padding 24; the title Medium 14, the lines Body/S muted, 8px apart. Plain text. */
export function adminBox(title: string, lines: ReadonlyArray<string>): string {
  return (
    `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:16px;border-collapse:separate"><tr><td style="padding:24px">` +
    kitStack(
      [
        kitP(escapeHtml(title), kitType("sans", 14, 18.2, 500, KIT.black, `letter-spacing:-0.105px;${WRAP}`)),
        ...lines.map((l) => kitP(escapeHtml(l), kitType("sans", 14, 18.2, 400, KIT.muted, `letter-spacing:-0.105px;${WRAP}`))),
      ],
      8,
    ) +
    `</td></tr></table>`
  );
}

export interface AdminButton {
  label: string;
  href: string;
  kind: "primary" | "secondary";
}

function adminButtonCell(b: AdminButton): string {
  const primary = b.kind === "primary";
  const bg = primary ? KIT.orange : KIT.white;
  const border = primary ? "" : `border:1.5px solid ${KIT.black};`;
  const pad = primary ? 12 : 10.5;
  return (
    `<table ${FULL} style="border-collapse:separate"><tr><td align="center" bgcolor="${bg}" style="background-color:${bg};${border}border-radius:8px;mso-padding-alt:${Math.floor(pad)}px 24px">` +
    `<a href="${escapeHtml(b.href)}" style="display:block;padding:${pad}px 24px;${kitType("sans", 16, 24, 500, KIT.black, "letter-spacing:-0.12px;text-align:center;text-decoration:none;white-space:nowrap")}">${escapeHtml(b.label)}</a>` +
    `</td></tr></table>`
  );
}

/** One button, as wide as its label and centred, or two equal halves 16px apart (8 on a phone): 48px, Medium 16, no arrow. */
export function adminButtons(buttons: ReadonlyArray<AdminButton>): string {
  if (buttons.length === 0) return "";
  if (buttons.length === 1) return `<table ${TABLE} align="center" style="margin:0 auto"><tr><td>${adminButtonCell(buttons[0])}</td></tr></table>`;
  return (
    `<table ${FULL}><tr>` +
    `<td class="kl" width="50%" valign="top" style="width:50%;padding-right:8px">${adminButtonCell(buttons[0])}</td>` +
    `<td class="kr" width="50%" valign="top" style="width:50%;padding-left:8px">${adminButtonCell(buttons[1])}</td>` +
    `</tr></table>`
  );
}

/** "In Admin: Admin → Events → Waiting for review" (Mono/S muted). Plain text. */
export function adminPath(path: string): string {
  return kitP(escapeHtml(`In Admin: ${path}`), kitType("mono", 12, 15.6, 400, KIT.muted, WRAP));
}

/** The admin footer: a hairline, then why (Body/S muted) and "Sheltüh · Admin · Naarm / Melbourne" (Mono/S muted), 8px apart, on the left. Plain text. */
export function adminFooter(reason: string): string {
  return (
    `<table ${FULL}><tr><td style="border-top:1px solid ${KIT.line};padding:24px 0 0 0">` +
    kitP(escapeHtml(reason), kitType("sans", 14, 18.2, 400, KIT.muted, `letter-spacing:-0.105px;${WRAP}`)) +
    kitP(escapeHtml(ADMIN_FOOTER_LINE), kitType("mono", 12, 15.6, 400, KIT.muted, `padding-top:8px;${WRAP}`)) +
    `</td></tr></table>`
  );
}

export const ADMIN_FOOTER_LINE = "Sheltüh · Admin · Naarm / Melbourne";

/** The rows as plain text: "Label: value". */
export function adminRowsText(rows: ReadonlyArray<AdminRow>): string[] {
  return rows.map((r) => `${r.label}: ${r.value}`);
}
