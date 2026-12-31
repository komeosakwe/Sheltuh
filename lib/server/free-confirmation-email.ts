import { EMAIL_DISPLAY } from "./email-display";
import { DETAILS_NOTICE } from "@/lib/buyer-details";
import { formatEventDateShort } from "@/lib/format";
import { formatSeatLine } from "@/lib/seating/format";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import { KIT, kitButtons, kitFooter, kitFooterText, kitHelpText, kitIntro, kitIntroText, kitPage, kitRowLine, kitRows, kitStack, kitText } from "./email-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { emailSummaryCard, formatTicketDate, formatTicketTime, ticketBeforeYouGo } from "./ticket-email";
import type { EventRecord, OrderLineItem, TicketSeat } from "./types";

/**
 * The link a guest must follow before free tickets are issued. The token is
 * in the URL fragment, which browsers never send to a server (so it's not in
 * request logs or Referers), and the page only confirms when the button is
 * pressed (so a mail scanner that opens links can't confirm by accident).
 */
export function freeOrderConfirmLink(siteUrl: string, token: string): string {
  return `${siteUrl}/checkout/confirm#token=${token}`;
}

/** The origin of a link we built (for the footer image), or "" for anything that isn't a URL. */
function linkOrigin(link: string): string {
  try {
    return new URL(link).origin;
  } catch {
    return "";
  }
}

/** "2 × General admission, 1 × Kids" */
function summarise(lineItems: OrderLineItem[]): string {
  return lineItems.map((l) => `${l.quantity} × ${l.ticketTypeName}`).join(", ");
}

/** Shown with a seated booking's seats: nothing is held until the link is confirmed (decision 7). */
export const SEATS_NOT_HELD_NOTE = "Your seats are only held once you confirm, if they're still free.";

/**
 * The confirm-your-free-tickets email, to the owner's design: "Free tickets · One step left", the headline, the
 * event card, what was asked for and when in ruled rows, "Confirm my tickets", then how the link works, who sees
 * the reader's details and that ignoring it books nothing. `seats`: a seated booking's, in a row of their own with
 * SEATS_NOT_HELD_NOTE. The organiser's "Before you go" is in the plain text alone (the design has none). The design's footer gives no
 * reason line: the "Didn't ask for this?" line says it.
 */
export function buildFreeConfirmationEmail(
  to: string,
  event: EventRecord,
  lineItems: OrderLineItem[],
  link: string,
  hoursValid: number,
  seats?: TicketSeat[],
): EmailMessage {
  // In the event's zone, as the tickets email that follows will say it.
  const when = `${formatTicketDate(event.startsAt, event.endsAt, event)}, ${formatTicketTime(event.startsAt, event.endsAt, event)}`;
  const tickets = summarise(lineItems);
  const seatLines = (seats ?? []).map(formatSeatLine);
  // The site's origin, from the confirm link the handler built on it (freeOrderConfirmLink).
  const siteUrl = linkOrigin(link);
  // The When row has the whole date and time, so the card says the day alone.
  const card = emailSummaryCard(event, siteUrl, {
    dateLine: formatEventDateShort(event.startsAt, event.timeZone ?? PLATFORM_TIME_ZONE),
    venueLine: subjectLine(event.venueName ?? "") || subjectLine(event.suburb ?? ""),
  });
  const eyebrow = "Free tickets · One step left";
  const display = { siteUrl, image: EMAIL_DISPLAY.confirmTickets };
  const before = ticketBeforeYouGo(event);
  // Nothing is held before the link is confirmed (the pending order holds nothing): the tickets are issued "then", not kept.
  const how = `The link works for ${hoursValid} hours. Open it and press Confirm: your tickets are issued then, and emailed to you.`;
  const ignore = "Didn’t ask for this? Ignore this email: no tickets will be issued.";
  const footer = { siteUrl, tone: "customer" as const };
  const seated = seatLines.length > 0;
  const text = [
    ...kitIntroText(eyebrow, display.image.alt, { display }),
    "",
    ...card.text,
    `Tickets: ${tickets}`,
    `When: ${when}`,
    ...(seated ? [`Seats: ${seatLines.join("; ")}`, SEATS_NOT_HELD_NOTE] : []),
    "",
    `Confirm my tickets: ${link}`,
    "",
    how,
    DETAILS_NOTICE,
    ...before.text,
    "",
    ignore,
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  const html = kitPage({
    title: "Confirm your free tickets",
    preheader: `The link works for ${hoursValid} hours.`,
    siteUrl,
    tone: "customer",
    body: kitStack(
      [
        kitIntro(eyebrow, display.image.alt, { display }),
        { before: 28, html: card.html },
        kitRows([
          { label: "Tickets", html: escapeHtml(tickets) },
          { label: "When", html: escapeHtml(when) },
          ...(seated ? [{ label: "Seats", html: seatLines.map(escapeHtml).join("<br>") + kitRowLine(escapeHtml(SEATS_NOT_HELD_NOTE), KIT.muted) }] : []),
        ]),
        { before: 22, html: kitButtons(siteUrl, [{ label: "Confirm my tickets", href: link, kind: "primary" }]) },
        kitText(escapeHtml(how)),
        kitText(escapeHtml(DETAILS_NOTICE)),
        kitText(escapeHtml(ignore), { muted: true }),
        kitFooter(footer),
      ],
      18,
    ),
  });

  return {
    to,
    subject: subjectLine(`Confirm your free tickets: ${event.title}`),
    text,
    html,
    // The wordmark, inline like the tickets email's.
    inlineImages: [ticketWordmarkImage()],
  };
}
