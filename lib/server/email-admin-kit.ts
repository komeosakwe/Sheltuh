import { escapeHtml } from "./email-layout";
import { KIT, kitP, kitPage, kitStack, kitType } from "./email-kit";
import { wordmarkTag } from "./email-ticket-layout";

/**
 * The admin and ops emails' template: the plain Front page (no artwork, no band, no Bootzy), one template for
 * every admin email. The kit's white page and header, with a black "Admin" pill; an optional alert banner; a
 * status line (an 8px square and a mono label) over the heading (Instrument Sans Bold 34/38; 26/30 on a phone)
 * and an optional lead (17/26); label / value rows between grey-200 hairlines (mono 12 capitals in grey-600,
 * values 17/24); an optional cream box (radius 12); one or two 48px buttons (orange with a black label, or
 * outlined); the "In Admin: Admin → …" path; and the quiet footer.
 *
 * Nothing remote: the wordmark is inline (cid), the dot and pill are cells. Email-client safe as the rest of the
 * kit (tables, inline styles, bgcolor beside every background, mso padding on the buttons). Every builder escapes
 * plain text before it reaches these helpers, except where a parameter says it takes trusted markup.
 */

const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;
const FULL = `${TABLE} width="100%"`;
const WRAP = "overflow-wrap:break-word;word-wrap:break-word;word-break:break-word";

/** The status dot's colours: orange (needs a person), green (done: published, joined), black (a heads-up). */
export const ADMIN_DOT = { orange: KIT.orange, green: "#2e6b3a", black: KIT.black } as const;
export type AdminDot = keyof typeof ADMIN_DOT;

/** The phone values (≤620px): the page without padding, the column 24/16. */
const ADMIN_PHONE_CSS = `.kah{font-size:26px!important;line-height:30px!important;letter-spacing:-0.39px!important}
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

/** The header (the wordmark and the "Admin" pill) is kitPage's own (variant "admin"): an empty block, kept for the builders' stacks. */
export function adminHeader(): string {
  return "";
}

/** The alert banner: radius 8, padding 16, Medium 14: orange with black text (a payment problem) or black with white (a surge). Plain text. */
export function adminBanner(text: string, tone: "orange" | "black"): string {
  const bg = tone === "orange" ? KIT.orange : KIT.black;
  const fg = tone === "orange" ? KIT.black : KIT.white;
  return `<table ${FULL}><tr><td bgcolor="${bg}" style="background-color:${bg};border-radius:8px;padding:16px 20px;${kitType("sans", 16, 24, 600, fg, WRAP)}">${escapeHtml(text)}</td></tr></table>`;
}

/** The status line (the dot, 8px across, and a Mono/S muted label), the heading and an optional lead (Body/M), 8px apart. Plain text. */
export function adminIntro(input: { dot: AdminDot; status: string; heading: string; lead?: string }): string {
  const status =
    `<table ${TABLE}><tr>` +
    `<td width="8" valign="middle" style="width:8px;font-size:0;line-height:0"><table ${TABLE}><tr><td width="8" height="8" bgcolor="${ADMIN_DOT[input.dot]}" style="width:8px;height:8px;background-color:${ADMIN_DOT[input.dot]};border-radius:2px;font-size:0;line-height:0">&nbsp;</td></tr></table></td>` +
    `<td width="8" style="width:8px;font-size:0;line-height:0">&nbsp;</td>` +
    `<td valign="middle">${kitP(escapeHtml(input.status), kitType("mono", 13, 20, 500, KIT.black, `letter-spacing:0.08em;text-transform:uppercase;${WRAP}`))}</td>` +
    `</tr></table>`;
  return kitStack(
    [
      status,
      `<h1 class="kah" style="margin:0;${kitType("sans", 34, 38, 700, KIT.black, `letter-spacing:-0.68px;${WRAP}`)}">${escapeHtml(input.heading)}</h1>`,
      input.lead ? kitP(escapeHtml(input.lead), kitType("sans", 17, 26, 400, KIT.black, `letter-spacing:-0.085px;${WRAP}`)) : "",
    ],
    12,
  );
}

export interface AdminRow {
  /** Plain text. */
  label: string;
  /** Plain text. */
  value: string;
  /** The value in IBM Plex Mono 15/24 (dates, the organiser's approval), else Instrument Sans 17/24. */
  mono?: boolean;
}

/** Label / value rows: a grey-200 hairline above each, padding 14 0, the label (mono 12 capitals, grey-600) in a 144px column (112 on a phone), 16px before the value (17/24). */
export function adminRows(rows: ReadonlyArray<AdminRow>): string {
  if (rows.length === 0) return "";
  const row = (r: AdminRow) =>
    `<tr>` +
    `<td class="kal" width="144" valign="top" style="width:144px;border-top:1px solid ${KIT.line};padding:16px 16px 14px 0;${kitType("mono", 12, 22, 400, KIT.muted, `letter-spacing:0.08em;text-transform:uppercase;${WRAP}`)}">${escapeHtml(r.label)}</td>` +
    `<td valign="top" style="border-top:1px solid ${KIT.line};padding:14px 0;${r.mono ? kitType("mono", 15, 24, 400, KIT.black, WRAP) : kitType("sans", 17, 24, 400, KIT.black, `letter-spacing:-0.085px;${WRAP}`)}">${escapeHtml(r.value)}</td>` +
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
  return kitStack([kitP(escapeHtml(caption), kitType("mono", 13, 20, 400, KIT.muted, WRAP)), adminRows(rows)], 8);
}

/** The cream box ("What changed", "What to check"): radius 12, padding 24; the title a mono label (13, capitals), the lines 16/24, 8px apart. Plain text. */
export function adminBox(title: string, lines: ReadonlyArray<string>): string {
  return (
    `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:12px;border-collapse:separate"><tr><td class="kt" style="padding:24px">` +
    kitStack(
      [
        kitP(escapeHtml(title), kitType("mono", 13, 20, 500, KIT.black, `letter-spacing:0.08em;text-transform:uppercase;${WRAP}`)),
        ...lines.map((l) => kitP(escapeHtml(l), kitType("sans", 16, 24, 400, KIT.black, WRAP))),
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
  const border = `border:1.5px solid ${primary ? KIT.orange : KIT.black};`;
  const pad = 10.5;
  return (
    `<table ${FULL} style="border-collapse:separate"><tr><td align="center" bgcolor="${bg}" style="background-color:${bg};${border}border-radius:8px;mso-padding-alt:${Math.floor(pad)}px 24px">` +
    // No nowrap: two long labels side by side wrap on a phone rather than push the column wide (.kbs: 16px sides there).
    `<a class="kbs" href="${escapeHtml(b.href)}" style="display:block;padding:${pad}px 24px;${kitType("sans", 16, 24, 600, KIT.black, "letter-spacing:-0.08px;text-align:center;text-decoration:none")}">${escapeHtml(b.label)}</a>` +
    `</td></tr></table>`
  );
}

/** One button, as wide as its label, on the left, or two equal halves 16px apart (8 on a phone): 48px, SemiBold 16, no arrow. */
export function adminButtons(buttons: ReadonlyArray<AdminButton>): string {
  if (buttons.length === 0) return "";
  if (buttons.length === 1) return `<table ${TABLE}><tr><td>${adminButtonCell(buttons[0])}</td></tr></table>`;
  return (
    `<table ${FULL}><tr>` +
    `<td class="kl" width="50%" valign="top" style="width:50%;padding-right:8px">${adminButtonCell(buttons[0])}</td>` +
    `<td class="kr" width="50%" valign="top" style="width:50%;padding-left:8px">${adminButtonCell(buttons[1])}</td>` +
    `</tr></table>`
  );
}

/** "In Admin: Admin → Events → Waiting for review" (Mono/S muted). Plain text. */
export function adminPath(path: string): string {
  return kitP(escapeHtml(`In Admin: ${path}`), kitType("mono", 13, 20, 400, KIT.muted, WRAP));
}

/** The quiet footer (d1): 24px more down, a grey-200 hairline, the wordmark (20 high), why (14/22 grey-600) and "Sheltüh · Admin · Naarm / Melbourne" (mono 12/18 grey-600). Plain text. */
export function adminFooter(reason: string): string {
  return (
    `<table ${FULL} style="margin-top:24px"><tr><td style="border-top:1px solid ${KIT.line};padding:32px 0 0 0">` +
    wordmarkTag(88, 20) +
    kitP(escapeHtml(reason), kitType("sans", 14, 22, 400, KIT.muted, `padding-top:20px;${WRAP}`)) +
    kitP(escapeHtml(ADMIN_FOOTER_LINE), kitType("mono", 12, 18, 400, KIT.muted, `padding-top:12px;${WRAP}`)) +
    `</td></tr></table>`
  );
}

export const ADMIN_FOOTER_LINE = "Sheltüh · Admin · Naarm / Melbourne";

/** The rows as plain text: "Label: value". */
export function adminRowsText(rows: ReadonlyArray<AdminRow>): string[] {
  return rows.map((r) => `${r.label}: ${r.value}`);
}
