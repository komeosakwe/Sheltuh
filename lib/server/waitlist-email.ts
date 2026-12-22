import { EMAIL_DISPLAY } from "./email-display";
import { publicEventUrl } from "@/lib/event-url";
import { eventPlaceName } from "@/lib/place";
import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import { kitButtons, kitDetails, kitFooter, kitFooterText,  kitHelpText, kitIntro, kitIntroText, kitNotice, kitPage, kitStack, kitText } from "./email-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { emailSummaryCard, eventHero, formatTicketDate, formatTicketTime, ticketDetails } from "./ticket-email";
import type { EventRecord } from "./types";

/**
 * The waitlist's two emails (docs/architecture.md, "Waitlist"): a guest's
 * confirmation link, and "tickets are available again". Both are
 * transactional, about one event the person asked to hear about, and the
 * second carries a working leave link (Spam Act 2003: a functional
 * unsubscribe facility) in the body and as `List-Unsubscribe`.
 *
 * The brand look (white page, one white card, Signal Orange only on the button,
 * black text on it) is lib/server/email-kit.ts, shared with every email.
 * Everything essential is real text.
 */

/**
 * The link a guest follows to confirm joining. The token is in the fragment
 * (never sent to a server, so it's not in logs or Referers), and the page
 * only confirms when its button is pressed, so a mail scanner opening the
 * link can't join anyone.
 */
export function waitlistConfirmLink(siteUrl: string, token: string): string {
  return `${siteUrl}/waitlist/confirm#token=${token}`;
}

/** A notification's leave link: as the confirmation link, a page that POSTs the fragment's token when pressed. */
export function waitlistLeaveLink(siteUrl: string, token: string): string {
  return `${siteUrl}/waitlist/leave#token=${token}`;
}

/** The event page's tickets section. */
export function waitlistEventLink(siteUrl: string, slug: string): string {
  return `${publicEventUrl(slug, siteUrl)}#tickets`;
}

/** The event's date and time, in its zone (the ticket email's formatTicketDate and formatTicketTime). */
export function when(event: EventRecord): string {
  return `${formatTicketDate(event.startsAt, event.endsAt, event)}, ${formatTicketTime(event.startsAt, event.endsAt, event)}`;
}

export function where(event: EventRecord): string {
  return [event.venueName, eventPlaceName(event)].filter(Boolean).join(", ");
}

/** The site's origin, from a link the handler built on it. */
function linkOrigin(link: string): string {
  try {
    return new URL(link).origin;
  } catch {
    return "";
  }
}

/** A guest's confirm-to-join email (Figma "Waitlist confirm", 578:12363 / 578:12413). Nothing is added to the list until the link's page is confirmed. */
export function buildWaitlistConfirmationEmail(
  to: string,
  event: EventRecord,
  link: string,
  hoursValid: number,
): EmailMessage {
  const headline = "Confirm your spot on the waitlist.";
  const siteUrl = linkOrigin(link);
  const title = subjectLine(event.title);
  const lead = `${title} is sold out. Confirm below and we’ll email you the moment tickets come back.`;
  // Nothing is held for anyone on the list (first come, first served): the frame's "we hold them for you for 24
  // hours" isn't how the waitlist works, so the first line says what does happen.
  const how = [
    "When tickets come back, we email everyone on the waitlist — first come, first served.",
    "You only pay if you get them.",
    "Leave the waitlist any time from the event page.",
  ];
  const card = emailSummaryCard(event, siteUrl, { noImage: true });
  const display = { siteUrl, image: EMAIL_DISPLAY.confirmSpot };
  const footer = { siteUrl, tone: "customer" as const, reason: "You’re getting this email because you asked to join a waitlist on Sheltüh." };
  const text = [
    ...kitIntroText("Waitlist", headline, { display }),
    "",
    lead,
    "",
    ...card.text,
    "",
    "HOW THE WAITLIST WORKS",
    ...how,
    "",
    `Join the waitlist (the link works for ${hoursValid} hours): ${link}`,
    "Didn't ask for this? Ignore this email: you won't be added.",
    "",
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  const html = kitPage({
    title: headline,
    preheader: `${title} · ${when(event)}`,
    siteUrl,
    tone: "customer",
    hero: eventHero(event, siteUrl),
    body: kitStack([
      kitIntro("Waitlist", headline, { display }),
      kitText(escapeHtml(lead)),
      card.html,
      kitNotice("How the waitlist works", how.map(escapeHtml)),
      kitButtons(siteUrl, [{ label: "Join the waitlist", href: link, kind: "primary", large: true }]),
      kitFooter(footer),
    ]),
  });

  return { to, subject: subjectLine(`Confirm the waitlist: ${event.title}`), text, html, inlineImages: [ticketWordmarkImage()] };
}

/**
 * "Tickets are back", to someone on the waitlist (Figma "Waitlist available", 578:12464 / 578:12511). First come,
 * first served: nothing is held for them, so the frame's hold line and band aren't drawn. `eventLink` is the event
 * page's tickets section; `leaveLink` takes them off this event's list.
 */
export function buildWaitlistAvailableEmail(
  to: string,
  event: EventRecord,
  eventLink: string,
  leaveLink: string,
): EmailMessage {
  const title = subjectLine(event.title);
  const headline = `Tickets are back for ${title}.`;
  const siteUrl = linkOrigin(eventLink);
  const lead = "Some tickets have just been released. They’re first come, first served — the waitlist doesn’t hold one for you.";
  const card = emailSummaryCard(event, siteUrl, { noImage: true });
  const display = { siteUrl, image: EMAIL_DISPLAY.ticketsBack };
  const details = ticketDetails(event, siteUrl);
  const footer = {
    siteUrl,
    tone: "customer" as const,
    reason: `You’re getting this because you joined the waitlist for ${title} on Sheltüh.`,
    reasonLink: { label: "Leave the waitlist", href: leaveLink, after: " to stop emails about this event." },
  };
  const text = [
    ...kitIntroText("Waitlist · Tickets available", headline, { display }),
    "",
    lead,
    "",
    ...card.text,
    "",
    `Buy tickets: ${eventLink}`,
    `Leave the waitlist: ${leaveLink}`,
    ...(details.text.length ? ["", ...details.text] : []),
    "",
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  const html = kitPage({
    title: headline,
    preheader: `${title} · ${when(event)}`,
    siteUrl,
    tone: "customer",
    hero: eventHero(event, siteUrl),
    body: kitStack([
      kitIntro("Waitlist · Tickets available", headline, { display }),
      kitText(escapeHtml(lead)),
      card.html,
      kitButtons(siteUrl, [
        { label: "Buy tickets", href: eventLink, kind: "primary" },
        { label: "Leave the waitlist", href: leaveLink, kind: "secondary" },
      ]),
      details.rows.length ? kitDetails(siteUrl, details.rows) : "",
      kitFooter(footer),
    ]),
  });

  return {
    to,
    subject: subjectLine(`Tickets are available again: ${event.title}`),
    text,
    html,
    headers: { "List-Unsubscribe": `<${leaveLink}>` },
    inlineImages: [ticketWordmarkImage()],
  };
}
