import { SUPPORT_EMAIL } from "@/lib/contact";
import { containsEmailAddress, containsWebAddress } from "@/lib/contact-detail";
import { organiserPageLink } from "@/lib/event-url";
import { zoneSuffix } from "@/lib/format";
import { personaliseHolderText } from "@/lib/holder-message-rules";
import { cachedDateTimeFormat, PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import { KIT, kitCopy, kitFooter, kitFooterText, kitHelpText, kitLink, kitMono, kitP, kitPage, kitSans, kitStack } from "./email-kit";
import { SANS, ticketWordmarkImage } from "./email-ticket-layout";
import { eventPublicLink } from "./share-email";
import { eventImageEmailUrl, eventImageFocus, ticketAddressLine } from "./ticket-email";
import type { EventRecord } from "./types";

/**
 * An organiser's message to the people holding tickets for their event
 * (docs/architecture.md, "Messages to ticket holders"), to the owner's Jan 2027
 * design: the event row (a small photo, the title, "Dec 13, 12:00 PM · venue,
 * address" and an arrow to the event page) over a hairline; the host's tile
 * (their photo, or their initial) and name; their words; an orange "View
 * event" button; why the reader got it ("…part of {event} on Sheltüh. To
 * contact the host, reply to this email."); then "Report this message" and
 * "Stop messages from {host}" in the shared footer.
 *
 * The text is the organiser's plain text, escaped. "[First name]" in the
 * subject or the message becomes the reader's first name (`firstName`, from
 * their order's buyer name), or "there". Sheltüh sends it from its own
 * address; replies go to the host's own confirmed account address
 * (`replyTo`), and the email promises replies only when there is one. Every
 * copy carries the stop link and the List-Unsubscribe / List-Unsubscribe-Post
 * headers; it is sent as an automatic message (`Auto-Submitted`).
 */

/** The report link: a mailto to support naming the message (its id reveals nothing about the reader). */
export function holderMessageReportLink(messageId: string, organiserName: string): string {
  const subject = subjectLine(`Report a message from ${organiserName}`);
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`Message reference: ${messageId}\n\nWhat's wrong with it?\n`)}`;
}

/** The "Stop messages from {organiser}" page. The token is in the fragment, which browsers never send. */
export function holderMessageStopLink(siteUrl: string, token: string): string {
  return `${siteUrl}/holder-messages/stop#token=${token}`;
}

/** The List-Unsubscribe URL: the API endpoint, so a mail client's one-click POST (RFC 8058) reaches it; opening it in a browser redirects to the page. */
export function holderMessageOneClickUrl(siteUrl: string, token: string): string {
  return `${siteUrl}/api/holder-messages/stop?token=${encodeURIComponent(token)}`;
}

/** The longest first name used (code points); a longer first word is cut. */
const FIRST_NAME_MAX = 40;

/**
 * The first name for "[First name]", from an order's buyer name: its first word, cleaned as other supplied text is
 * (subjectLine: no control, invisible or bidi characters), without punctuation around it, at most 40 characters.
 * Null when there's nothing usable (no name, or one that reads as a link or an address), so the reader gets "there".
 */
export function holderFirstName(buyerName: string | null | undefined): string | null {
  const word = subjectLine(buyerName ?? "").split(/\s+/)[0] ?? "";
  const bare = [...word.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "")].slice(0, FIRST_NAME_MAX).join("");
  if (!bare || containsWebAddress(bare) || containsEmailAddress(bare)) return null;
  return bare;
}

/** The message's paragraphs: split on blank lines, each keeping its own line breaks. */
function paragraphsOf(body: string): string[] {
  return body
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n+/)
    .map((para) => para.replace(/^\n+|\n+$/g, ""))
    .filter((para) => para.trim() !== "");
}

/** "Dec 13, 12:00 PM" in the event's zone, as the design shows it, with "Perth time" and the like outside Melbourne's clock. */
export function holderMessageWhen(event: Pick<EventRecord, "startsAt" | "timeZone" | "state">): string {
  if (Number.isNaN(Date.parse(event.startsAt))) return "";
  const timeZone = event.timeZone ?? PLATFORM_TIME_ZONE;
  const at = new Date(event.startsAt);
  const day = cachedDateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(at);
  const clock = cachedDateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(at);
  return `${day}, ${clock}${zoneSuffix(event.timeZone, event.state, event.startsAt)}`;
}

/** "Artful Yoga Gallery, 1 Vale St, St Kilda": the venue, then its address (without the state), cleaned. */
export function holderMessageWhere(event: Pick<EventRecord, "venueName" | "venueAddress" | "suburb" | "state">): string {
  const venue = subjectLine(event.venueName ?? "");
  const address = subjectLine(ticketAddressLine(event)).replace(/,? (?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT|OT)$/, "");
  return [venue, address && address !== venue ? address : ""].filter(Boolean).join(", ");
}

/** The site's orange for small text (app/globals.css --signal-text): 4.8:1 on white. */
const ORANGE_TEXT = "#d03e00";

const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;

/** The photo crops, only where `object-fit` works (in a `<style>` of its own: Gmail drops a block with a rule it doesn't know). */
const CROP_CSS = `<style>@supports (object-fit:cover){.khm{height:64px!important;object-fit:cover!important}.kha{height:36px!important;object-fit:cover!important}\n}</style>`;

/** A square photo, `size` px, radius 10, cropped where the client can. Decorative (`alt=""`): the text beside it says what it is. */
function squarePhoto(src: string, size: number, cls: string, focus: string | null = null): string {
  return (
    `<div style="width:${size}px;height:${size}px;max-height:${size}px;overflow:hidden;border-radius:10px">` +
    `<img class="${cls}" src="${escapeHtml(src)}" width="${size}" alt="" style="display:block;border:0;width:${size}px;height:auto;border-radius:10px${focus ? `;object-position:${focus}` : ""}"></div>`
  );
}

/** The orange "View event" button: black Bold 16 on #FF4800 (6.2:1), radius 10. */
function viewEventButton(href: string): string {
  const pad = "14px 24px";
  return (
    `<table ${TABLE}><tr><td align="center" bgcolor="${KIT.orange}" style="background-color:${KIT.orange};border-radius:10px;mso-padding-alt:${pad}">` +
    `<a href="${escapeHtml(href)}" style="display:inline-block;padding:${pad};font-family:${SANS};font-size:16px;line-height:20px;font-weight:700;color:${KIT.black};text-decoration:none;border-radius:10px">View event</a>` +
    `</td></tr></table>`
  );
}

const HAIRLINE = `<table ${TABLE} width="100%"><tr><td height="1" bgcolor="${KIT.line}" style="height:1px;background-color:${KIT.line};font-size:1px;line-height:1px">&nbsp;</td></tr></table>`;

export function buildHolderMessageEmail(input: {
  to: string;
  messageId: string;
  eventTitle: string;
  organiserName: string;
  organiserId: string;
  /** Their page's address, when they have one (linked over the id). */
  organiserSlug?: string;
  subject: string;
  body: string;
  siteUrl: string;
  /** The recipient's stop token (32 random bytes, base64url): only its hash is stored. */
  stopToken: string;
  /** The event, for its photo, date, venue, link and the host's photo (left out, or not published: the title alone). */
  event?: EventRecord;
  /** The reader's first name for "[First name]" (holderFirstName); null or absent: "there". */
  firstName?: string | null;
  /** The host's confirmed account address: the Reply-To, and the footer says replies reach them. Absent: neither. */
  replyTo?: string;
}): EmailMessage {
  const { to, messageId, organiserId, siteUrl } = input;
  // The event title and the organiser's name are organiser-supplied: control, invisible and bidi characters
  // become a space and line breaks go, so neither can hide, reorder or bend what the reader sees.
  const eventTitle = subjectLine(input.eventTitle);
  const organiserName = subjectLine(input.organiserName);
  const firstName = input.firstName ?? null;
  const topic = personaliseHolderText(input.subject, firstName);
  const body = personaliseHolderText(input.body, firstName);
  const subject = subjectLine(`${eventTitle}: ${topic}`);
  // The stop link: a page with a button (nothing changes on opening it), and the same endpoint for a mail client's one-click.
  const stopLink = holderMessageStopLink(siteUrl, input.stopToken);
  const stopLabel = `Stop messages from ${organiserName}`;
  const organiserLink = organiserPageLink(siteUrl, organiserId, input.organiserSlug);
  const reportLink = holderMessageReportLink(messageId, organiserName);
  const event = input.event && input.event.status === "published" ? input.event : null;
  const eventLink = event?.slug ? eventPublicLink(siteUrl, event.slug) : null;
  const detailLine = event ? [holderMessageWhen(event), holderMessageWhere(event)].filter(Boolean).join(" · ") : "";
  const photo = event ? eventImageEmailUrl(siteUrl, event.imageUrl) : null;
  const hostPhoto = event ? eventImageEmailUrl(siteUrl, event.organiserLogoThumbUrl) : null;
  const replyLine = input.replyTo ? " To contact the host, reply to this email." : "";
  const actionLinks = [
    { label: "Report this message", href: reportLink },
    { label: stopLabel, href: stopLink },
  ];

  // 1. The event: photo, title and "Dec 13, 12:00 PM · venue, address", the arrow on the right; a hairline under it.
  const eventRow =
    `<table ${TABLE} width="100%"><tr>` +
    (photo && event
      ? `<td width="64" valign="middle" style="width:64px;padding:0 14px 0 0">${squarePhoto(photo, 64, "khm", eventImageFocus(event))}</td>`
      : "") +
    `<td valign="middle"><h1 style="margin:0;${kitSans(18, 1.3)}">${escapeHtml(eventTitle)}</h1>` +
    (detailLine ? kitP(escapeHtml(detailLine), `${kitMono(13, 1.45)};padding-top:4px`) : "") +
    `</td>` +
    (eventLink
      ? `<td width="28" align="right" valign="middle" style="width:28px;padding:0 0 0 12px">` +
        `<a href="${escapeHtml(eventLink)}" title="View event" aria-label="View event" style="font-family:${SANS};font-size:22px;line-height:22px;font-weight:400;color:${KIT.black};text-decoration:none">&#8599;</a></td>`
      : "") +
    `</tr></table>`;

  // 2. The host: their photo or initial in a 36px tile (radius 10), and their name, linked to their page.
  const initial = ([...organiserName.trim()][0] ?? "?").toUpperCase();
  const hostTile = hostPhoto
    ? squarePhoto(hostPhoto, 36, "kha")
    : `<table ${TABLE}><tr><td width="36" height="36" align="center" valign="middle" bgcolor="${KIT.black}" style="width:36px;height:36px;background-color:${KIT.black};border-radius:10px;text-align:center;${kitSans(16, 1.2, KIT.white)}">${escapeHtml(initial)}</td></tr></table>`;
  const hostRow =
    `<table ${TABLE}><tr>` +
    `<td width="36" valign="middle" style="width:36px;padding:0 12px 0 0">${hostTile}</td>` +
    `<td valign="middle">${kitP(`<a href="${escapeHtml(organiserLink)}" style="color:${KIT.black};text-decoration:none">${escapeHtml(organiserName)}</a>`, kitSans(17, 1.3))}</td>` +
    `</tr></table>`;

  // 3. Their words: escaped plain text, their line breaks kept.
  const message = kitStack(paragraphsOf(body).map((para) => kitP(escapeHtml(para).replace(/\n/g, "<br>"), kitCopy(16, 1.55))), 16);

  // 5. Why they got it: the event linked in orange (the design's; the site's darker orange for small text, 4.8:1,
  // since #FF4800 is 3.4:1: docs/design/brand-guidelines.md), and the reply line only when replies reach the host.
  const titleHtml = eventLink ? kitLink(eventLink, escapeHtml(eventTitle), ORANGE_TEXT) : escapeHtml(eventTitle);
  const reason = kitP(`You received this email because you are part of ${titleHtml} on Sheltüh.${escapeHtml(replyLine)}`, kitCopy(13, 1.55, KIT.muted));

  const html = kitPage({
    title: subject,
    preheader: topic,
    siteUrl,
    tone: "customer",
    head: CROP_CSS,
    body: kitStack(
      [
        eventRow,
        { before: 20, html: HAIRLINE },
        { before: 24, html: hostRow },
        { before: 20, html: message },
        eventLink ? { before: 28, html: viewEventButton(eventLink) } : "",
        { before: 36, html: reason },
        // "Need help?", then Report and Stop under the footer's hairline in its small grey type, with the shared brand block.
        { before: 24, html: kitFooter({ siteUrl, tone: "customer", links: actionLinks }) },
      ],
      0,
    ),
  });

  const text = [
    eventTitle,
    ...(detailLine ? [detailLine] : []),
    "",
    organiserName,
    "",
    body,
    "",
    ...(eventLink ? [`View event: ${eventLink}`, ""] : []),
    `You received this email because you are part of ${eventTitle} on Sheltüh.${replyLine}`,
    "",
    ...actionLinks.map((l) => `${l.label}: ${l.href}`),
    "",
    kitHelpText("customer"),
    "",
    kitFooterText({ siteUrl, tone: "customer" }),
  ].join("\n");

  return {
    to,
    subject,
    text,
    html,
    inlineImages: [ticketWordmarkImage()],
    ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    headers: {
      "Auto-Submitted": "auto-generated",
      "List-Unsubscribe": `<${holderMessageOneClickUrl(siteUrl, input.stopToken)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
