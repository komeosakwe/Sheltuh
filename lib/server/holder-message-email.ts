import { SUPPORT_EMAIL } from "@/lib/contact";
import { organiserPageLink } from "@/lib/event-url";
import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import {
  type KitButton,
  kitButtons,
  kitDetails,
  kitFooter,
  kitFooterText,
  kitEventSummary,
  kitHelpText,
  kitLink,
  kitOrganiserMessage,
  kitPage,
  kitStack,
  kitText,
} from "./email-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { eventPublicLink } from "./share-email";
import { emailDayTime, emailSummaryCard, ticketDetails, ticketPageLink } from "./ticket-email";
import type { EventRecord } from "./types";

/**
 * An organiser's message to the people holding tickets for their event
 * (docs/architecture.md, "Messages to ticket holders"). Sheltüh sends it from
 * its own address with no Reply-To (a reply would hand the organiser the
 * buyer's address); the footer says who it is from and why the reader got it,
 * links the organiser's page and offers a way to report it and a way to stop
 * this organiser's messages (a "Stop messages from {organiser}" link, plus
 * List-Unsubscribe and List-Unsubscribe-Post headers). The text is the
 * organiser's, shown as escaped plain text in a labelled block; there is no
 * marketing, and it is sent as an automatic message (`Auto-Submitted`).
 * It shows the event card, the host's initial,
 * name and "Message from the host · {sent}", their words, who it went
 * to, "View event" (and "View order"), "About {host} · Report this message ·
 * Stop messages from {host}", the When / Where panel and the quiet footer,
 * which says replies don't reach the host. The host's subject is the email's
 * subject and preheader.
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

/** The message's paragraphs: split on blank lines, each keeping its own line breaks. */
function paragraphsOf(body: string): string[] {
  return body
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n+/)
    .map((para) => para.replace(/^\n+|\n+$/g, ""))
    .filter((para) => para.trim() !== "");
}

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
  /** The event, for its summary card and detail rows (left out: neither). */
  event?: EventRecord;
  /** The reader's order, for "View order" (left out: no button). */
  orderId?: string;
  /** When the organiser sent it, for "From … · 13 Nov, 4:10 pm". */
  sentAt?: string;
}): EmailMessage {
  const { to, messageId, organiserId, subject: topic, body, siteUrl } = input;
  // The event title and the organiser's name are organiser-supplied: control, invisible and bidi characters
  // become a space and line breaks go, so neither can hide, reorder or bend what the reader sees.
  const eventTitle = subjectLine(input.eventTitle);
  const organiserName = subjectLine(input.organiserName);
  // The stop link: a page with a button (nothing changes on opening it), and the same endpoint for a mail client's one-click.
  const stopLink = holderMessageStopLink(siteUrl, input.stopToken);
  const stopLabel = `Stop messages from ${organiserName}`;
  const subject = subjectLine(`${eventTitle}: ${topic}`);
  const organiserLink = organiserPageLink(siteUrl, organiserId, input.organiserSlug);
  const reportLink = holderMessageReportLink(messageId, organiserName);
  const eyebrow = `Message from ${organiserName}`;
  const heading = `An update about ${eventTitle}.`;
  const event = input.event && input.event.status === "published" ? input.event : null;
  const sentAt = input.sentAt && !Number.isNaN(Date.parse(input.sentAt)) ? emailDayTime(input.sentAt, event ?? {}) : "";
  // The line under the host's name: "Message from the host · Fri 11 Dec, 4:10 pm".
  const meta = sentAt ? `Message from the host · ${sentAt}` : "Message from the host";
  const paragraphs = paragraphsOf(body);
  const card = event ? emailSummaryCard(event, siteUrl, { heading: true }) : null;
  const details = event ? ticketDetails(event, siteUrl) : { rows: [], text: [] };
  const eventLink = event?.slug ? eventPublicLink(siteUrl, event.slug) : null;
  // No Reply-To, by design (docs/architecture.md, "Messages to ticket holders"): a reply would hand the host the
  // reader's address, so the email says replies don't reach them and links their page ("About {host}").
  const sentTo = `Sent to everyone with a ticket to ${eventTitle}.`;
  const buttons: KitButton[] = [
    ...(eventLink ? [{ label: "View event", href: eventLink, kind: "primary" as const }] : []),
    ...(input.orderId ? [{ label: "View order", href: ticketPageLink(siteUrl, input.orderId), kind: eventLink ? ("secondary" as const) : ("primary" as const) }] : []),
  ];
  const aboutLabel = `About ${organiserName}`;
  const reason = `Sheltüh sent this for ${organiserName}. You’re getting it because you have tickets for ${eventTitle} on Sheltüh. Replies don’t reach the host.`;
  const footer = { siteUrl, tone: "customer" as const, reason };
  const actionLinks = [
    { label: aboutLabel, href: organiserLink },
    { label: "Report this message", href: reportLink },
    { label: stopLabel, href: stopLink },
  ];

  const html = kitPage({
    title: subject,
    preheader: topic,
    siteUrl,
    tone: "customer",
    body: kitStack([
      // The event card first (its title is the heading), then the host's message.
      card?.html ?? kitEventSummary({ siteUrl, title: eventTitle, dateLine: "", venueLine: "", imageUrl: null, heading: true }),
      // The host's own words, escaped plain text, their line breaks kept.
      kitStack([kitOrganiserMessage({ name: organiserName, meta, paragraphs }), kitText(escapeHtml(sentTo), { muted: true })], 24),
      { before: 22, html: kitButtons(siteUrl, buttons) },
      { before: 22, html: kitText(actionLinks.map((l) => kitLink(l.href, escapeHtml(l.label))).join(" &middot; ")) },
      details.rows.length ? kitDetails(siteUrl, details.rows) : "",
      kitFooter(footer),
    ]),
  });

  const text = [
    eyebrow,
    heading,
    "",
    ...(card ? [...card.text, ""] : []),
    `${organiserName} · ${meta}`,
    `Subject: ${topic}`,
    "",
    body,
    "",
    sentTo,
    "",
    ...(eventLink ? [`View event: ${eventLink}`] : []),
    ...(input.orderId ? [`View order: ${ticketPageLink(siteUrl, input.orderId)}`] : []),
    ...actionLinks.map((l) => `${l.label}: ${l.href}`),
    ...(details.text.length ? ["", ...details.text] : []),
    "",
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  return {
    to,
    subject,
    text,
    html,
    inlineImages: [ticketWordmarkImage()],
    headers: {
      "Auto-Submitted": "auto-generated",
      "List-Unsubscribe": `<${holderMessageOneClickUrl(siteUrl, input.stopToken)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
