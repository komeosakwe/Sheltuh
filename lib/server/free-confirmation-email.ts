import { EMAIL_DISPLAY } from "./email-display";
import { DETAILS_NOTICE } from "@/lib/buyer-details";
import { formatSeatLine } from "@/lib/seating/format";
import { subjectLine, type EmailMessage } from "./email";
import { escapeHtml } from "./email-layout";
import { kitButtons, kitFooter, kitFooterText,  kitHelpText, kitIntro, kitIntroText, kitPage, kitStack, kitText } from "./email-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { emailSummaryCard, emailWeekdayTime, eventHero, formatTicketDate, formatTicketTime, ticketBeforeYouGo } from "./ticket-email";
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

/** The footer's reason line: the reader asked for the tickets (or someone did with their address). */
export const FREE_CONFIRMATION_REASON = "You’re getting this email because you asked for free tickets on Sheltüh.";

/**
 * The confirm-your-free-tickets email, Figma's "Confirm free tickets" (578:12266 / 578:12314, 1125): "Free event ·
 * Action needed" over "Confirm your free tickets.", what was asked for, the event's summary card with
 * "Coburg · Free · 2 tickets" and the link's deadline in its band, "Before you go" (the organiser's rows), the
 * centred "Confirm my tickets", "Didn't ask for these?", help and the footer. `seats`: a seated booking's seats,
 * one line each. `now`: when the link was made (its deadline is `hoursValid` after).
 */
export function buildFreeConfirmationEmail(
  to: string,
  event: EventRecord,
  lineItems: OrderLineItem[],
  link: string,
  hoursValid: number,
  seats?: TicketSeat[],
  now: Date = new Date(),
): EmailMessage {
  // In the event's zone, as the tickets email that follows will say it.
  const when = `${formatTicketDate(event.startsAt, event.endsAt, event)}, ${formatTicketTime(event.startsAt, event.endsAt, event)}`;
  const tickets = summarise(lineItems);
  const count = lineItems.reduce((sum, l) => sum + l.quantity, 0);
  const countLabel = `${count} free ${count === 1 ? "ticket" : "tickets"}`;
  const seatLines = (seats ?? []).map(formatSeatLine);
  // The site's origin, from the confirm link the handler built on it (freeOrderConfirmLink).
  const siteUrl = linkOrigin(link);
  const title = subjectLine(event.title);
  const deadline = `Confirm by ${emailWeekdayTime(new Date(now.getTime() + hoursValid * 3_600_000), event)}`;
  const venueLine = [subjectLine(event.suburb ?? "") || subjectLine(event.venueName ?? ""), "Free", `${count} ${count === 1 ? "ticket" : "tickets"}`]
    .filter(Boolean)
    .join(" · ");
  // The artwork goes full bleed above (d1), so the chip has none.
  const card = emailSummaryCard(event, siteUrl, { venueLine, deadline, noImage: true });
  const display = { siteUrl, image: EMAIL_DISPLAY.confirmTickets };
  const before = ticketBeforeYouGo(event);
  // Nothing is held before the link is confirmed (the pending order holds nothing): the copy says the link ends, not that tickets are kept.
  const lead = `You asked for ${countLabel} to ${title}. Confirm within ${hoursValid} hours to get them — after that the link stops working.`;
  const ignore = "Didn’t ask for these? Ignore this email and nothing will be booked.";
  const footer = { siteUrl, tone: "customer" as const, reason: FREE_CONFIRMATION_REASON };
  const seated = seatLines.length > 0;
  const text = [
    ...kitIntroText("Free event · Action needed", "Confirm your free tickets.", { display }),
    "",
    lead,
    "",
    ...card.text,
    `Tickets: ${tickets}`,
    when,
    ...(seated ? [`Seats: ${seatLines.join("; ")}`, SEATS_NOT_HELD_NOTE] : []),
    ...before.text,
    "",
    `Confirm my tickets: ${link}`,
    "",
    DETAILS_NOTICE,
    ignore,
    "",
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");

  const html = kitPage({
    title: "Confirm your free tickets",
    preheader: `${title} · ${when}`,
    siteUrl,
    tone: "customer",
    hero: eventHero(event, siteUrl),
    body: kitStack([
      kitIntro("Free event · Action needed", "Confirm your free tickets.", { display }),
      kitText(escapeHtml(lead)),
      card.html,
      seated
        ? kitStack([kitText(seatLines.map(escapeHtml).join("<br>")), kitText(escapeHtml(SEATS_NOT_HELD_NOTE), { muted: true })], 8)
        : "",
      before.html,
      kitButtons(siteUrl, [{ label: "Confirm my tickets", href: link, kind: "primary", large: true }]),
      kitStack([kitText(escapeHtml(DETAILS_NOTICE), { muted: true }), kitText(escapeHtml(ignore), { muted: true })], 8),
      kitFooter(footer),
    ]),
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
