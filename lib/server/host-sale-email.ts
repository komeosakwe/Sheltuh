import { formatAudExact } from "@/lib/analytics-format";
import { subjectLine, type EmailMessage } from "./email";
import { EMAIL_DISPLAY } from "./email-display";
import {
  type KitButton,
  kitButtons,
  kitFooter,
  kitFooterText,
  kitHelpText,
  kitIntro,
  kitIntroText,
  kitPage,
  kitRowLine,
  kitRows,
  kitStack,
  type KitSummaryRow,
  kitText,
} from "./email-kit";
import { escapeHtml } from "./email-layout";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { emailSummaryCard } from "./ticket-email";
import type { EventRecord } from "./types";

/**
 * The email to a host when tickets to their event sell (docs/architecture.md,
 * "Sale emails"): what sold, their share after fees, how many have sold so
 * far, and a link to the event's Orders tab. One email can cover several
 * orders. It never says anything about a buyer: the builder isn't given a
 * name, an address or an order id, so it can't.
 *
 * A service message, not a commercial one (Spam Act 2003): facts about the
 * host's own sales, no offer and nothing promoted. Keep it that way. It still
 * has an off switch (the footer's link).
 *
 * Built only from the shared kit (./email-kit), so it follows its look.
 */

/** One ticket type's sales in the email. */
export interface HostSaleLine {
  ticketTypeName: string;
  /** Tickets of the type (for a group ticket: groups). */
  quantity: number;
  /** People one ticket admits: 1, or a group ticket's size. */
  admits: number;
  /** Ticket price x quantity, before any fee. */
  amountCents: number;
}

export interface HostSaleEmailInput {
  to: string;
  event: EventRecord;
  siteUrl: string;
  /** How many orders the email covers. */
  orders: number;
  lines: readonly HostSaleLine[];
  /** The host's share: the ticket prices less the booking fees the host covers (never Support Sheltüh). */
  netCents: number;
  /** Tickets sold for the whole event now, out of `capacity`. */
  sold: number;
  capacity: number;
  /** Set on the last email before the daily ceiling: how many go out a day. */
  dailyLimitReached?: number;
}

/** The event's Orders tab. */
export function eventOrdersLink(siteUrl: string, eventId: string): string {
  return `${siteUrl}/dashboard/events/${encodeURIComponent(eventId)}/orders`;
}

/** The sale emails switch in the organiser's Settings (components/dashboard/SaleEmailsCard.tsx). */
export function saleEmailsSettingLink(siteUrl: string): string {
  return `${siteUrl}/dashboard/profile#sale-emails`;
}

const count = (n: number) => n.toLocaleString("en-AU");
const ticketsOf = (n: number) => `${count(n)} ${n === 1 ? "ticket" : "tickets"}`;

export function buildHostSaleEmail(input: HostSaleEmailInput): EmailMessage {
  const { to, event, siteUrl, orders, lines, netCents, sold, capacity, dailyLimitReached } = input;
  const title = subjectLine(event.title);
  const tickets = lines.reduce((sum, l) => sum + l.quantity * l.admits, 0);
  const priceCents = lines.reduce((sum, l) => sum + l.amountCents, 0);
  const free = priceCents === 0;
  const inOrders = orders > 1 ? ` in ${count(orders)} ${free ? "bookings" : "orders"}` : "";

  const subject = subjectLine(`${free ? `${count(tickets)} free ${tickets === 1 ? "ticket" : "tickets"} booked` : `${ticketsOf(tickets)} sold`}: ${title}`);
  const eyebrow = free ? (orders > 1 ? "New bookings" : "New booking") : orders > 1 ? "New sales" : "New sale";
  const heading = free
    ? `${count(tickets)} free ${tickets === 1 ? "ticket" : "tickets"} booked for ${title}${inOrders}.`
    : `You sold ${ticketsOf(tickets)} to ${title}${inOrders}.`;
  const headline = free
    ? tickets === 1 ? EMAIL_DISPLAY.ticketBooked : EMAIL_DISPLAY.ticketsBooked
    : tickets === 1 ? EMAIL_DISPLAY.ticketSold : EMAIL_DISPLAY.ticketsSold;
  const soSoldFar = `${count(sold)} of ${count(capacity)}`;
  const preheader = `${soSoldFar} tickets ${free ? "booked" : "sold"} so far.`;

  const soldRows: KitSummaryRow[] = lines.map((l) => ({
    label: `${count(l.quantity)} × ${subjectLine(l.ticketTypeName)}${l.admits > 1 ? ` (${ticketsOf(l.quantity * l.admits)})` : ""}`,
    value: l.amountCents === 0 ? "Free" : formatAudExact(l.amountCents),
  }));
  const coveredFeesCents = priceCents - netCents;
  const feeRows: KitSummaryRow[] = coveredFeesCents > 0 ? [{ label: "Booking fees you cover", value: `−${formatAudExact(coveredFeesCents)}` }] : [];
  const total: KitSummaryRow = free ? { label: "Total", value: "Free" } : { label: "Your share, after fees", value: formatAudExact(netCents) };
  const notes = free
    ? []
    : [
        coveredFeesCents > 0
          ? "This is after Sheltüh’s booking fees, and before any refunds."
          : "This is after fees: buyers paid the booking fees on top of the ticket price. It’s before any refunds.",
      ];
  const stats = [
    { value: soSoldFar, label: free ? "Tickets booked so far" : "Tickets sold so far" },
    { value: count(Math.max(0, capacity - sold)), label: "Tickets left" },
  ];
  const about = [
    ...(orders > 1 ? ["Sales close together are grouped into one email."] : []),
    ...(dailyLimitReached !== undefined
      ? [`This event has had ${count(dailyLimitReached)} sale emails in a day, which is the most we send. The next one will cover everything sold in the meantime.`]
      : []),
  ];

  const ordersLink = eventOrdersLink(siteUrl, event.eventId);
  const buttons: KitButton[] = [{ label: "View orders", href: ordersLink, kind: "primary" }];
  const card = emailSummaryCard(event, siteUrl);
  const footer = {
    siteUrl,
    tone: "organiser" as const,
    reason: "You’re getting this email because you host this event on Sheltüh.",
    reasonLink: { label: "Turn off sale emails", href: saleEmailsSettingLink(siteUrl) },
  };

  // The tickets are one row's value, a name with its amount under it: the kit's labels are narrow and in capitals, and a ticket's name is neither.
  const soldHtml = soldRows
    .map((r, i) => `<div${i > 0 ? ' style="padding-top:12px"' : ""}>${escapeHtml(r.label)}</div>${kitRowLine(escapeHtml(r.value))}`)
    .join("");
  const fact = (r: { label: string; value: string }) => ({ label: r.label, html: escapeHtml(r.value) });
  // The share last, so the note about it is right under it.
  const rows = [...stats.map(fact), { label: free ? "What was booked" : "What sold", html: soldHtml }, ...[...feeRows, total].map(fact)];

  const html = kitPage({
    title: subject,
    preheader,
    siteUrl,
    tone: "organiser",
    body: kitStack([
      kitIntro(eyebrow, heading, { display: { siteUrl, image: headline }, summarySize: "lead" }),
      card.html,
      kitStack([kitRows(rows), ...notes.map((n) => kitText(escapeHtml(n), { muted: true }))], 14),
      kitButtons(siteUrl, buttons),
      about.length ? kitText(escapeHtml(about.join(" ")), { muted: true }) : "",
      kitFooter(footer),
    ]),
  });

  const text = [
    ...kitIntroText(eyebrow, heading),
    "",
    ...card.text,
    "",
    ...stats.map((s) => `${s.label}: ${s.value}`),
    "",
    ...[...soldRows, ...feeRows].map((r) => `${r.label}: ${r.value}`),
    `${total.label}: ${total.value}`,
    ...notes,
    "",
    `View orders: ${ordersLink}`,
    ...(about.length ? ["", ...about] : []),
    "",
    kitHelpText("organiser"),
    "",
    kitFooterText(footer),
  ].join("\n");

  return { to, subject, text, html, inlineImages: [ticketWordmarkImage()], headers: { "Auto-Submitted": "auto-generated" } };
}
