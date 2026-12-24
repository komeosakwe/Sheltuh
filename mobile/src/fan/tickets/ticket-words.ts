import { eventZone, formatEventDateShort, formatEventTime, formatEventWhen, zoneSuffix, type MyTicketItem, type MyTicketsPage } from "~/shared";

/**
 * Me → Tickets' words (docs/design/app-fan-b4.md §5.10, §6.7, §6.8), pure so they're tested on their own.
 */

export const NO_TICKETS_TITLE = "No tickets yet";
export const NO_TICKETS_BODY = "Tickets you get in the app or on sheltuh.com.au show up here.";
export const LOAD_TICKETS_FAILED = "Couldn’t load your tickets";
export const LOAD_TICKET_FAILED = "Couldn’t load your ticket";
export const NOT_LISTED_WHEN = "No longer listed";
export const ROW_HINT = "Opens your tickets";
/** Under the full-screen QR: the app can't turn the brightness up itself (no brightness module). */
export const AT_THE_DOOR = "Turn your brightness up for the door. Your screen stays on while this is open.";
export const SUPPORT_EMAIL = "support@sheltuh.com.au";

/** A row's status line and its tone. */
export interface RowStatus {
  text: string;
  tone: "muted" | "foreground";
  /** There's something of theirs in progress (a ticket waiting to be accepted): F1 sets the line in orange. */
  action?: boolean;
}

function ticketsWord(n: number): string {
  return n === 1 ? "1 ticket" : `${n.toLocaleString("en-AU")} tickets`;
}

/** The status line under a Tickets row (§5.10's table). */
export function rowStatus(item: MyTicketItem): RowStatus {
  if (item.kind === "received") {
    if (item.status === "void") return { text: "No longer valid", tone: "foreground" };
    if (item.checkedInAt) return { text: "Checked in", tone: "foreground" };
    return { text: `From ${item.fromName}`, tone: "muted" };
  }
  if (item.status === "oversold_refund_required" || item.refundReason === "oversold") {
    return { text: "Refunded · no tickets issued", tone: "foreground" };
  }
  if (item.status === "refunded") return { text: "Refunded", tone: "foreground" };
  if (item.ticketCount > 0 && item.heldCount === 0) {
    // Every ticket was sent to someone who accepted it (the web's lib/my-tickets.ts).
    const sent = item.ticketCount;
    return { text: sent === 1 ? "Sent. This QR code no longer works." : `${sent} sent. These QR codes no longer work.`, tone: "foreground" };
  }
  const onOffer = item.pendingCount > 0 ? ` · ${item.pendingCount} waiting` : "";
  if (item.checkedInCount > 0) {
    const checkedIn = item.checkedInCount >= item.heldCount ? "Checked in" : `Checked in · ${item.checkedInCount} of ${item.heldCount}`;
    return { text: checkedIn + onOffer, tone: "foreground" };
  }
  return { text: ticketsWord(item.heldCount) + onOffer, tone: "muted", ...(onOffer ? { action: true } : {}) };
}

/** A row's (or a ticket's) date line: the event's dates in its zone, or "No longer listed". */
export function whenLine(item: Pick<MyTicketItem, "eventListed" | "eventStartsAt" | "eventEndsAt" | "eventTimeZone" | "eventState">): string {
  if (!item.eventListed || !item.eventStartsAt) return NOT_LISTED_WHEN;
  return formatEventWhen(item.eventStartsAt, item.eventEndsAt, item.eventTimeZone, item.eventState);
}

/**
 * The wallet card's date line, as App v8 F3 writes it: the start's date and time, "Sat 14 Nov · 5 pm" (":00" left
 * off, the zone's city where it isn't Melbourne's clock), or "No longer listed".
 */
export function cardWhenLine(item: Pick<MyTicketItem, "eventListed" | "eventStartsAt" | "eventTimeZone" | "eventState">): string {
  if (!item.eventListed || !item.eventStartsAt) return NOT_LISTED_WHEN;
  const zone = eventZone(item.eventTimeZone);
  const time = formatEventTime(item.eventStartsAt, zone).replace(/:00(?=\s*[ap]m$)/, "");
  return `${formatEventDateShort(item.eventStartsAt, zone)} · ${time}${zoneSuffix(item.eventTimeZone, item.eventState, item.eventStartsAt)}`;
}

/**
 * Order details' date line, as App v8 H2 writes it: the date and the start to the end, "Sat 14 Nov · 5–9 pm" (":00"
 * left off, "am"/"pm" said once when both share it). An end on another day, or none, gives the start alone.
 */
export function orderWhenLine(item: Pick<MyTicketItem, "eventListed" | "eventStartsAt" | "eventEndsAt" | "eventTimeZone" | "eventState">): string {
  if (!item.eventListed || !item.eventStartsAt) return NOT_LISTED_WHEN;
  const zone = eventZone(item.eventTimeZone);
  const short = (iso: string) => formatEventTime(iso, zone).replace(/:00(?=\s*[ap]m$)/, "");
  const day = formatEventDateShort(item.eventStartsAt, zone);
  let time = short(item.eventStartsAt);
  if (item.eventEndsAt && formatEventDateShort(item.eventEndsAt, zone) === day) {
    const end = short(item.eventEndsAt);
    const half = /\s*([ap]m)$/;
    const startHalf = time.match(half)?.[1];
    time = `${startHalf && startHalf === end.match(half)?.[1] ? time.replace(half, "") : time}–${end}`;
  }
  return `${day} · ${time}${zoneSuffix(item.eventTimeZone, item.eventState, item.eventStartsAt)}`;
}

/** The venue and suburb, or null when neither is sent. */
export function venueLine(item: { venueName?: string; suburb?: string }): string | null {
  const parts = [item.venueName, item.suburb].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(", ") : null;
}

/** A row's accessible name: "{title}, {when}, {venue}, {status}" (no venue when absent). */
export function rowLabel(item: MyTicketItem): string {
  return [item.eventTitle, whenLine(item), venueLine(item), rowStatus(item).text].filter((part): part is string => Boolean(part)).join(", ");
}

/** Said once per load (§6.7): "Your tickets: 3 upcoming, 2 past." or "No tickets yet.". */
export function listAnnouncement(counts: MyTicketsPage["counts"]): string {
  if (counts.upcoming === 0 && counts.past === 0) return `${NO_TICKETS_TITLE}.`;
  return `Your tickets: ${counts.upcoming} upcoming, ${counts.past} past.`;
}

/** Me's Tickets row detail (§6.6): "{n} upcoming", "None upcoming" at 0. */
export function upcomingDetail(upcoming: number): string {
  return upcoming === 0 ? "None upcoming" : `${upcoming.toLocaleString("en-AU")} upcoming`;
}

/**
 * How a saved-copy notice starts: "Offline." while the session can't be refreshed (nothing was asked), "Couldn't
 * reach Sheltüh." when a read failed (no connection, or the server's own error).
 */
function noticeLead(readFailed: boolean): string {
  return readFailed ? "Couldn’t reach Sheltüh." : "Offline.";
}

/** The notice above the cached list (§6.7). `updated`: when it was saved ("Sat 14 Nov, 7:41 pm"). */
export function cachedListNotice(updated: string, readFailed: boolean): string {
  return `${noticeLead(readFailed)} Showing tickets saved on this phone, updated ${updated}.`;
}

/** The notice above a cached ticket (§6.8). */
export function cachedTicketNotice(updated: string, readFailed: boolean): string {
  return `${noticeLead(readFailed)} Showing your ticket saved on this phone, updated ${updated}. Check-in status may be out of date.`;
}

/** Said when the support address can't be opened (no mail app). */
export const NO_MAIL_APP = "No mail app on this phone. Press and hold the address to copy it.";

/** The pager's line (§6.8): "Ticket 2 of 4", ", checked in" when it is. */
export function pagerLine(index: number, total: number, checkedIn: boolean): string {
  return `Ticket ${index + 1} of ${total}${checkedIn ? ", checked in" : ""}`;
}

/** The order section's paid line (§6.8): "A$51.88 paid", "Free" for 0. */
export function paidLine(totalCents: number, formatAud: (cents: number) => string): string {
  return totalCents === 0 ? "Free" : `${formatAud(totalCents)} paid`;
}

/** The refunded state's line (§6.8). */
export function refundedBody(eventTitle: string): string {
  return `Your payment for ${eventTitle} was refunded, so these tickets are no longer valid.`;
}

/** The oversold state's line (§6.3, "Couldn't reserve"). */
export function oversoldBody(eventTitle: string): string {
  return `${eventTitle} sold out or stopped taking bookings before your payment was confirmed. You’re being refunded in full. No tickets were issued.`;
}
