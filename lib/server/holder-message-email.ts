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
  kitHeader,
  kitHelp,
  kitHelpText,
  kitIntro,
  kitOrganiserMessage,
  kitPage,
  kitStack,
  kitText,
} from "./email-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";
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
 * Its look is Figma's "Message from the organiser" (578:12167 / 578:12216,
 * 1125): "Message from {organiser}" over "An update about {event}.", the
 * event's summary card, the message in a cream box under "From {organiser} ·
 * {sent}", who it went to, "Reply to organiser" (their page) and "View order",
 * the event's detail rows, help and the footer. The organiser's subject is the
 * email's subject and preheader (the frame shows no topic line).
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
  const organiserLink = organiserPageLink(siteUrl, organiserId);
  const reportLink = holderMessageReportLink(messageId, organiserName);
  const eyebrow = `Message from ${organiserName}`;
  const heading = `An update about ${eventTitle}.`;
  const event = input.event && input.event.status === "published" ? input.event : null;
  const sentAt = input.sentAt && !Number.isNaN(Date.parse(input.sentAt)) ? emailDayTime(input.sentAt, event ?? {}) : "";
  const fromLine = sentAt ? `From ${organiserName} · ${sentAt}` : `From ${organiserName}`;
  const paragraphs = paragraphsOf(body);
  const card = event ? emailSummaryCard(event, siteUrl) : null;
  const details = event ? ticketDetails(event, siteUrl) : { rows: [], text: [] };
  // No Reply-To, by design (docs/architecture.md, "Messages to ticket holders"): a reply would hand the organiser
  // the reader's address. "Reply to organiser" opens the organiser's page, where their own links are.
  const sentTo = `Sent to everyone with a ticket to ${eventTitle}.`;
  const buttons: KitButton[] = [
    { label: "Reply to organiser", phoneLabel: "Reply", href: organiserLink, kind: "primary" },
    ...(input.orderId ? [{ label: "View order", href: ticketPageLink(siteUrl, input.orderId), kind: "secondary" as const }] : []),
  ];
  const reason = `Sheltüh sent this for ${organiserName}. You’re getting it because you have tickets for ${eventTitle} on Sheltüh.`;
  const footer = { siteUrl, tone: "customer" as const, reason, links: [
      { label: stopLabel, href: stopLink },
      { label: "Report this message", href: reportLink },
    ] };

  const html = kitPage({
    title: subject,
    preheader: topic,
    siteUrl,
    tone: "customer",
    body: kitStack([
      kitHeader(),
      kitIntro(eyebrow, heading),
      card?.html ?? "",
      // The organiser's own words, escaped plain text, their line breaks kept.
      kitOrganiserMessage(fromLine, paragraphs),
      kitText(escapeHtml(sentTo), { muted: true }),
      kitButtons(siteUrl, buttons, { centre: true }),
      details.rows.length ? kitDetails(siteUrl, details.rows) : "",
      kitHelp("customer"),
      kitFooter(footer),
    ]),
  });

  const text = [
    eyebrow,
    heading,
    "",
    ...(card ? [...card.text, ""] : []),
    fromLine,
    `Subject: ${topic}`,
    "",
    body,
    "",
    sentTo,
    "",
    `Reply to organiser (their page on Sheltüh): ${organiserLink}`,
    ...(input.orderId ? [`View order: ${ticketPageLink(siteUrl, input.orderId)}`] : []),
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
