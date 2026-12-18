"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import EventArt from "@/components/EventArt";
import FullTicket from "@/components/tickets/FullTicket";
import TicketFullScreen from "@/components/tickets/TicketFullScreen";
import TicketInfoList from "@/components/tickets/TicketInfoList";
import { TicketBeforeYouGo, TicketOrderSummary } from "@/components/tickets/TicketOrderSummary";
import TicketPagerButton from "@/components/tickets/TicketPagerButton";
import { useTicketCalendar } from "@/components/tickets/TicketCalendarCard";
import { ticketColumnClass, TicketIntro } from "@/components/tickets/TicketPageParts";
import { ManageOrderSheet, type ManageOrderRow } from "@/components/tickets/TicketSheets";
import TicketTellAFriend from "@/components/tickets/TicketTellAFriend";
import WalletButtons from "@/components/tickets/WalletButtons";
import { Button, buttonClass } from "@/components/ui/Button";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import type { ToastPlacement } from "@/components/ui/Toast";
import type { CustomerOrder, CustomerTicket, TicketSeat, TransferredTicket } from "@/lib/api/types";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { eventZone, formatDayMonth, formatEventTime } from "@/lib/format";
import { bareSuburb } from "@/lib/place";
import { firstName } from "@/lib/person-name";
import { REFUND_ACL_STATEMENT, refundTermsLine } from "@/lib/refund-policy";
import { compareSeats } from "@/lib/seating/format";
import { SUPPORT_REFUND_NOTE } from "@/lib/support";
import { ticketInfoWhen, ticketLastEntry, ticketStubDate, ticketStubTime } from "@/lib/ticket-times";
import { ticketVenue } from "@/lib/ticket-venue";
import type { SheltuhEvent } from "@/lib/types";
import { organiserProfileHref } from "@/lib/sample-organisers";
import { appleWalletDeviceNote } from "@/lib/wallet-badges";
import { TICKET_PHOTO_SIZES } from "@/lib/responsive-image";

/** A day and time on the event's clock, for when an offer runs out or was accepted: "14 Nov, 9:41 am". */
function dayTimeLine(iso: string, zone: string): string {
  return `${formatDayMonth(iso, zone)}, ${formatEventTime(iso, zone)}`;
}

function bySeatThenNumber(aSeat: TicketSeat | undefined, aNumber: number, bSeat: TicketSeat | undefined, bNumber: number) {
  return aSeat && bSeat ? compareSeats(aSeat, bSeat) : aSeat ? -1 : bSeat ? 1 : aNumber - bNumber;
}

/**
 * One of the order's tickets as the page shows it: one the buyer holds (`live`, with its code, maybe on
 * offer to someone), or one they sent that was accepted (`sent`: no code, ever).
 */
export type OrderTicketEntry =
  | { kind: "live"; ticket: CustomerTicket; number: number }
  | { kind: "sent"; sent: TransferredTicket; number: number };

/**
 * The order's tickets, held and sent, each with its own number (the email's and the door's), in that order;
 * seated ones by section, row, then seat.
 */
export function orderTicketEntries(order: CustomerOrder): OrderTicketEntry[] {
  const entries: OrderTicketEntry[] = [
    ...order.tickets.map((ticket, i): OrderTicketEntry => ({ kind: "live", ticket, number: ticket.ticketNumber ?? i + 1 })),
    ...(order.transferredTickets ?? []).map((sent): OrderTicketEntry => ({ kind: "sent", sent, number: sent.ticketNumber })),
  ];
  const seatOf = (entry: OrderTicketEntry) => (entry.kind === "live" ? entry.ticket.seat : entry.sent.seat);
  return entries.sort((a, b) => bySeatThenNumber(seatOf(a), a.number, seatOf(b), b.number));
}

interface MyTicketViewProps {
  /** A paid order (its tickets issued). */
  order: CustomerOrder;
  /** The order id the page was opened with: what the wallet passes are fetched by. Null where there is none (the demo). */
  sessionId: string | null;
  /**
   * The event as its public page has it, when it could be loaded: its image, street address and map links. The
   * page works without it (the order has the name, date, venue and suburb); it only adds to what's shown.
   */
  event?: SheltuhEvent | null;
  /** The order's email line and its change form (components/checkout/OrderEmail.tsx), under the title. */
  emailSlot?: ReactNode;
  /**
   * Send a ticket to a friend (the ticket's number in the order): Manage order's "Send ticket to a friend" and
   * the full-screen ticket's Send, for a ticket the API says can be sent now (CustomerTicket.canSend). Left
   * out (sending is off, or this visitor can't send): no Send anywhere.
   */
  onSendTicket?: (ticketNumber: number) => void;
  /**
   * Sending needs the buyer signed in (CustomerOrder.transfers.reason `sign_in`): Manage order's row says so
   * and this goes to sign in, coming back to the ticket (its number).
   */
  onSignInToSend?: (ticketNumber: number) => void;
  /** With onSignInToSend: someone is signed in, with an email that isn't the order's (Switch account), rather than no one. */
  signedInAsOther?: boolean;
  /**
   * Show this ticket (its number) in the pager: the one a `?send=n` link opened Send for. Each new number moves
   * the pager once; the buyer's own moves stay theirs.
   */
  showTicket?: number | null;
  /** Takes back an offer of a ticket ("Cancel send", under the waiting ticket). */
  onCancelTransfer?: (ticketNumber: number, transferId: string) => void;
  /** The ticket whose offer is being cancelled now. */
  cancelling?: number | null;
  /** Why a ticket's offer couldn't be cancelled, said under Cancel send. */
  transferError?: { ticketNumber: number; message: string } | null;
  /** The page's toast (components/ui/Toast.tsx), for where it's shown: the page, and over the full-screen ticket while that's open. */
  toast?: (placement: ToastPlacement) => ReactNode;
}

const pagerButtonClass = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-foreground hover:bg-surface";
const showTicketClass =
  "label-button flex min-h-14 w-full items-center justify-center gap-2 rounded-control bg-signal p-4 text-ink motion-safe:transition-colors motion-safe:duration-200 hover:bg-ink hover:text-signal focus-visible:bg-ink focus-visible:text-signal active:bg-ink active:text-signal md:hidden print:hidden";

/**
 * The My ticket page for one paid order, laid out as the ticket email reads (Figma "Ticket email v3", owner, 12 Dec
 * 2026) inside the web frame (Latte's 1201 My ticket frames: the full ticket on the left, 360 wide from 1024, 296 from
 * 768; where the page has room, 412 while it waits and 558 once sent, as those frames draw it). The ticket is the
 * cream 1201 poster ticket (FullTicket) with its QR and backup code, then the shown ticket's wallet badges and the
 * email's two buttons (on phones "Show ticket" for the door, and Manage order). Beside it from 768 (and, on phones,
 * the order line and headline above the ticket, then the rest below it): the order line ("Order #… · Confirmed"),
 * the headline ("Hi, you’re in. Here’s your ticket."), the event rows (when with Add to calendar, where with Get
 * directions, Event info, Hosted by, Who's Going), "Before you go" when the event has rows, the order summary with
 * the refund terms, "Going with friends?" and the help line.
 *
 * An order of several tickets shows one at a time at every width, as the full-screen ticket does: Previous / Next
 * with "Ticket 1 of 2" between (said politely on each change), in seat order for seated tickets but each with its
 * own number. The wallet badges and "Show ticket" are the shown ticket's, and the full-screen ticket opens on it.
 * Printing prints them all.
 *
 * The shown ticket sets the page's state:
 * - **Active**: its QR and backup code; on phones "Show ticket" opens it full screen for scanning.
 * - **Waiting** (sent, not yet accepted): the ticket's Waiting state ("Waiting for Sam to accept", its QR paused:
 *   hidden here, though the door still takes it until Sam accepts), "Cancel send" and when the offer runs out. No
 *   wallet badges or full-screen ticket for it.
 * - **Sent** (accepted): the ticket's Sent state, no code ever; the order and receipt stay the buyer's.
 *
 * Rows the email or the frames draw whose data the page doesn't get are left out, not shown empty: the order date,
 * the card, GST and ABN lines, when a ticket was sent, a sender's accept link, and Manage order's rename, resend and
 * contact rows. Sending a ticket (when the API says it can be sent) is Manage order's first row and the full-screen
 * ticket's Send.
 */
export default function MyTicketView({
  order,
  sessionId,
  event = null,
  emailSlot,
  onSendTicket,
  onSignInToSend,
  signedInAsOther = false,
  showTicket = null,
  onCancelTransfer,
  cancelling = null,
  transferError = null,
  toast,
}: MyTicketViewProps) {
  const [sheet, setSheet] = useState<"manage" | null>(null);
  const [fullScreen, setFullScreen] = useState<{ open: boolean; start: number }>({ open: false, start: 0 });
  // The ticket shown (by its place in `tickets`, the seat order): one at a time, at every width.
  const [shownIndex, setShownIndex] = useState(0);

  // An event that's no longer published: no date, venue, image or links to its page (which would be a 404).
  const unlisted = order.eventListed === false;
  const listedEvent = unlisted ? null : event;
  const eventPath = order.eventSlug && !unlisted ? `/events/${encodeURIComponent(order.eventSlug)}` : null;
  const zone = eventZone(order.eventTimeZone);
  const startsAt = unlisted ? undefined : order.eventStartsAt;
  const suburb = order.suburb ? bareSuburb(order.suburb, order.eventState) : "";
  const venueLine = unlisted ? "" : [order.venueName?.trim() ?? "", suburb].filter(Boolean).join(" · ");
  const entries = orderTicketEntries(order);
  // The full-screen ticket's slides: the tickets the buyer holds and can show (not one on offer: its QR is paused).
  const tickets = entries.flatMap((entry) => (entry.kind === "live" && !entry.ticket.transfer ? [{ ticket: entry.ticket, number: entry.number }] : []));
  const count = entries.length;
  const index = Math.min(shownIndex, Math.max(entries.length - 1, 0));
  const shown = entries[index];
  const current = shown?.kind === "live" ? { ticket: shown.ticket, number: shown.number } : null;
  const offer = current?.ticket.transfer ?? null;
  const showable = current && !offer ? current : null;
  const currentSlide = showable ? tickets.findIndex(({ number }) => number === showable.number) : -1;
  const canSend = (ticket: CustomerTicket) => Boolean(onSendTicket) && ticket.canSend === true && !ticket.transfer && !ticket.checkedInAt;

  // A `?send=n` link's ticket comes into view (adjusting state while rendering, once per number).
  const [shownFor, setShownFor] = useState<number | null>(null);
  if (showTicket !== null && showTicket !== shownFor) {
    setShownFor(showTicket);
    const at = entries.findIndex((entry) => entry.number === showTicket);
    if (at >= 0) setShownIndex(at);
  }

  // "Cancel send" goes once its offer is taken back (or accepted): focus was on it, so it would fall to the page.
  // A frame later, if it's nowhere, it comes to the tickets.
  const ticketsRef = useRef<HTMLElement>(null);
  const stripFor = offer && current ? current.number : null;
  const hadStrip = useRef(stripFor);
  useEffect(() => {
    const gone = hadStrip.current !== null && stripFor === null;
    hadStrip.current = stripFor;
    if (!gone) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) ticketsRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [stripFor]);

  // The full-screen ticket shows only tickets that can be shown at the door: once the last of them goes on offer
  // (sent from its own Send), it closes (adjusting state while rendering), and a frame later focus (on the dialog,
  // now gone, or on Show ticket, gone with it) comes to the tickets, where the ticket now waits.
  const [refocusTickets, setRefocusTickets] = useState(0);
  if (fullScreen.open && tickets.length === 0) {
    setFullScreen((was) => ({ ...was, open: false }));
    setRefocusTickets((n) => n + 1);
  }
  useEffect(() => {
    if (refocusTickets === 0) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body) ticketsRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [refocusTickets]);
  const hasWallet = Boolean(sessionId && !unlisted && (order.wallet?.apple || order.wallet?.google));
  const paid = order.totalCents > 0;
  // The refund policy: only where something was paid (a free order has nothing to refund) and the event is listed.
  const refunds = unlisted || !paid ? null : refundTermsLine(order.refundPolicy, order.refundDays, order.eventStartsAt, { timeZone: zone });

  // Where the venue is: the event's own fields when loaded (street address, the organiser's pin or place), else the order's.
  const venue = ticketVenue({ unlisted, event: listedEvent, venueName: order.venueName, suburb: order.suburb, state: order.eventState });

  const calendar = useTicketCalendar({
    slug: order.eventSlug,
    id: listedEvent?.id,
    title: order.eventTitle,
    description: listedEvent?.description,
    venueName: listedEvent?.venueName ?? order.venueName,
    venueAddress: listedEvent?.venueAddress,
    startsAt,
    endsAt: order.eventEndsAt,
  });

  // One kind of ticket (and no group tickets, whose people each hold one): "2 × Second release". Otherwise the plain label.
  const kinds = entries.map((entry) => (entry.kind === "live" ? entry.ticket : entry.sent));
  const types = new Set(kinds.map((ticket) => ticket.ticketTypeName));
  const oneKind = types.size === 1 && !kinds.some((ticket) => ticket.group);
  const ticketsLabel = oneKind ? `${count} × ${kinds[0].ticketTypeName}` : `${count} ${count === 1 ? "ticket" : "tickets"}`;

  // Send ticket to a friend (Latte's Manage order row), for the ticket shown: when it can be sent now, or
  // (signed out) to sign in first. Never for a ticket on offer, checked in or sent already.
  const sendable = current && !current.ticket.transfer && !current.ticket.checkedInAt ? current : null;
  const sendSub = (rest: string) => (count > 1 && sendable ? `Ticket ${sendable.number} of ${count}. ${rest}` : rest);
  const sendRow: ManageOrderRow | null =
    sendable && onSendTicket && canSend(sendable.ticket)
      ? { title: "Send ticket to a friend", sub: sendSub("They get their own QR code; yours stops working"), onClick: () => onSendTicket(sendable.number) }
      : sendable && onSignInToSend
        ? {
            title: "Send ticket to a friend",
            sub: sendSub(
              signedInAsOther
                ? `You’re signed in with another email. Switch to ${order.maskedEmail ?? "the email you bought with"} to send it`
                : `Sign in with ${order.maskedEmail ?? "the email you bought with"} to send it`,
            ),
            onClick: () => onSignInToSend(sendable.number),
          }
        : null;
  const manageRows: ManageOrderRow[] = [
    ...(sendRow ? [sendRow] : []),
    ...(paid ? [{ title: "Request a refund", sub: "Only if eligible under the policy", href: "/refunds" }] : []),
  ];

  const art = listedEvent ? (
    <EventArt poster={listedEvent.poster} title={listedEvent.title} imageUrl={listedEvent.imageUrl} imageFocus={listedEvent.imageFocus} sizes={TICKET_PHOTO_SIZES} className="size-full" />
  ) : undefined;
  // What every ticket of the order shares: the event's side of it.
  const eventProps = {
    eventTitle: order.eventTitle,
    image: art,
    address: venue?.ticketLine || venueLine || undefined,
    date: startsAt ? ticketStubDate(startsAt, order.eventTimeZone) : undefined,
    time: startsAt ? ticketStubTime(startsAt, order.eventEndsAt, order.eventTimeZone) : undefined,
    // Like the date: only while the event is listed (the API sends neither otherwise).
    lastEntry: startsAt && order.eventLastEntryAt ? ticketLastEntry(order.eventLastEntryAt, startsAt, order.eventEndsAt, order.eventTimeZone) : undefined,
    ticketNote: unlisted ? undefined : order.ticketNote,
    eventUnlisted: unlisted,
    timeZone: zone,
  };
  const ticketProps = (ticket: CustomerOrder["tickets"][number], number: number) => ({
    ...eventProps,
    // The buyer's name (sent only to a request that controls the order): on their own tickets, live and full screen.
    holderName: order.buyerName,
    typeName: ticket.ticketTypeName,
    group: ticket.group,
    seat: ticket.seat,
    code: ticket.ticketCode,
    ticketNumber: number,
    ticketCount: count,
    checkedInAt: ticket.checkedInAt,
  });
  const walletFor = (number: number, className: string) =>
    sessionId && hasWallet ? (
      <WalletButtons sessionId={sessionId} wallet={order.wallet} ticketNumber={number} ticketCount={count} className={className} />
    ) : null;

  // The shown ticket's state, for the order line: "Order #7C1F2E0A · Waiting for Sam".
  const sentTo = shown?.kind === "sent" ? shown.sent.holderName : undefined;
  const orderLine = offer
    ? `Order ${order.reference} · Waiting for ${offer.toName ? firstName(offer.toName) : "them to accept"}`
    : shown?.kind === "sent"
      ? `Order ${order.reference} · ${sentTo ? `Sent to ${sentTo}` : "Sent"}`
      : `Order ${order.reference} · Confirmed`;
  // Every ticket sent on: the event's practical rows are for whoever holds them now.
  const holdsAny = order.tickets.length > 0;
  // The ticket email's headline ("Hi, you’re in. Here’s your ticket."; a free order's has no "Hi,"), counting the tickets
  // the buyer still holds; once every one is sent on, what happened. The event's name ends it for screen readers
  // (and so names the page's h1): the ticket beside it shows the name, but isn't a heading. They hear "… your ticket
  // to Neon Static." and see "… your ticket.": the seen full stop is hidden from them, and the space before the
  // hidden words is outside them (a leading space inside a hidden part is lost by some name calculations).
  const held = order.tickets.length;
  const sentCount = order.transferredTickets?.length ?? 0;
  const said = holdsAny
    ? `${paid ? "Hi, you’re in. " : "You’re in. "}${held === 1 ? "Here’s your ticket" : `Here are your ${held} tickets`}`
    : sentCount === 1
      ? "You’ve sent your ticket"
      : "You’ve sent your tickets";
  const headline = (
    <>
      {said}
      <span aria-hidden="true">.</span>{" "}
      <span className="sr-only">
        {holdsAny ? "to" : "for"} {order.eventTitle}.
      </span>
    </>
  );
  // "Going with friends?" is for an event still to come (or on now): once it has ended there's nothing to invite to.
  const now = useMinuteNow();
  const endsAt = order.eventEndsAt ?? startsAt;
  const upcoming = now !== null && endsAt !== undefined && Date.parse(endsAt) > now;

  // The event rows (the ticket email's): when, where, the event's page, its host and Who's Going.
  const when = startsAt ? ticketInfoWhen(startsAt, order.eventEndsAt, order.eventTimeZone, order.eventState) : null;
  const hostHref = listedEvent?.organiserName ? organiserProfileHref(listedEvent) : null;
  const host = listedEvent && hostHref ? { name: listedEvent.organiserName, href: hostHref } : null;
  const beforeYouGo = !unlisted && holdsAny ? (order.beforeYouGo ?? []) : [];

  return (
    <div data-my-ticket="" className="@container">
      {/*
        The source order is the reading and focus order at every width, as the ticket email reads: the intro (the order
        line and the h1), the tickets, then the details. From 768 a grid puts the tickets in the left column across both
        rows (their own width: 296 / 360, or the waiting and sent frames' wider ones), with the intro and the details
        in the right column, one under the other; the right column's second row is flexible, so a ticket taller than
        the intro leaves no gap under it. The intro's h1 is the page's first heading. The tickets are a named region,
        and each ticket's title (the event's name) isn't a heading. A group ticket's people each have one: the name
        counts them.
      */}
      <div
        data-my-ticket-layout=""
        className="flex flex-col gap-6 md:grid md:grid-cols-[auto_minmax(0,1fr)] md:grid-rows-[auto_1fr] md:items-start md:gap-x-6 md:gap-y-8 lg:gap-x-12"
      >
        {/* The reference is a machine code: mono, so 0 and O read apart. */}
        <TicketIntro eyebrow={orderLine} headline={headline} className="min-w-0 md:col-start-2 md:row-start-1">
          {emailSlot}
        </TicketIntro>

        <section
          ref={ticketsRef}
          // Focus comes here (by script only) when the control that had it goes: Cancel send.
          tabIndex={-1}
          aria-label={order.tickets.some((ticket) => ticket.group) ? `Your tickets (${count})` : "Your tickets"}
          className={`${ticketColumnClass(offer ? "waiting" : shown?.kind === "sent" ? "sent" : "default")} outline-offset-4 md:col-start-1 md:row-span-2 md:row-start-1`}
        >
          {count > 1 && (
            <div className="-my-2 flex items-center justify-between gap-3 print:hidden" data-ticket-pager="">
              <TicketPagerButton direction="previous" atEnd={index === 0} onMove={() => setShownIndex(index - 1)} className={pagerButtonClass} />
              {/* Its own number in the order (the email's and the door's), even where seats set the order shown. */}
              <p className="font-mono text-sm leading-5 font-medium text-foreground" aria-live="polite" aria-atomic="true">
                <span className="uppercase">Ticket</span> {shown.number} of {count}
              </p>
              <TicketPagerButton direction="next" atEnd={index === count - 1} onMove={() => setShownIndex(index + 1)} className={pagerButtonClass} />
            </div>
          )}
          <ul className="flex flex-col gap-6">
            {/* Numbered as in the ticket email and at the door (ticket type, then code, as the API returns them);
                seated tickets are listed by section, row, then seat, keeping those numbers. One shows at a time;
                the rest are hidden on screen but all print, each on its own. */}
            {entries.map((entry, i) => (
              <li key={`${entry.kind}-${entry.number}`} className={i === index ? undefined : "hidden print:block"}>
                {entry.kind === "live" && entry.ticket.transfer ? (
                  // On offer: its QR is paused here (the door still takes it until it's accepted).
                  <FullTicket
                    {...eventProps}
                    state="waiting"
                    typeName={entry.ticket.ticketTypeName}
                    group={entry.ticket.group}
                    seat={entry.ticket.seat}
                    // Still the buyer's until it's accepted (decision D4).
                    holderName={order.buyerName}
                    toName={entry.ticket.transfer.toName ?? ""}
                    detail={`Back to you ${dayTimeLine(entry.ticket.transfer.expiresAt, zone)} if it isn’t accepted`}
                    headingLevel={null}
                  />
                ) : entry.kind === "live" ? (
                  <FullTicket {...ticketProps(entry.ticket, entry.number)} headingLevel={null} />
                ) : (
                  // Sent and accepted: no QR, no code, ever.
                  <FullTicket
                    {...eventProps}
                    state="sent"
                    typeName={entry.sent.ticketTypeName}
                    group={entry.sent.group}
                    seat={entry.sent.seat}
                    // Now the friend's (decision D4).
                    holderName={entry.sent.holderName}
                    toName={entry.sent.holderName ?? ""}
                    detail={`${entry.sent.holderName || "They"} accepted on ${formatDayMonth(entry.sent.acceptedAt, zone)}. This ticket is now theirs.`}
                    headingLevel={null}
                  />
                )}
              </li>
            ))}
          </ul>
          {current && offer && (
            <OfferControls
              ticketNumber={current.number}
              toName={offer.toName}
              expiresOn={dayTimeLine(offer.expiresAt, zone)}
              transferId={offer.canCancel ? offer.transferId : undefined}
              onCancel={onCancelTransfer}
              busy={cancelling === current.number}
              error={transferError?.ticketNumber === current.number ? transferError.message : null}
            />
          )}
          {shown?.kind === "sent" && (
            <div className="body-s flex flex-col gap-1 text-muted">
              <p>
                Accepted {dayTimeLine(shown.sent.acceptedAt, zone)}. You can still view your order{paid ? " and receipt" : ""}.
              </p>
              {shown.sent.acceptedByMaskedEmail && <p className="break-words">Accepted with {shown.sent.acceptedByMaskedEmail}, not the address you sent it to.</p>}
            </div>
          )}
          {/* The shown ticket's wallet badges (Apple's then Google's, 48 tall, side by side), as the email places them. */}
          {showable && walletFor(showable.number, "")}
          {/* Apple's badge rules: say how to add the pass from a device without Wallet. */}
          {showable && hasWallet && order.wallet?.apple && <p className="text-xs leading-4 text-muted print:hidden">{appleWalletDeviceNote("page", count)}</p>}
          {/* The email's two buttons: on phones "Show ticket" (full screen, for the door) beside Manage order. */}
          {(showable || manageRows.length > 0) && (
            <div data-ticket-actions="" className="flex flex-col gap-3 min-[360px]:flex-row print:hidden">
              {showable && (
                <button type="button" onClick={() => setFullScreen({ open: true, start: Math.max(currentSlide, 0) })} className={`${showTicketClass} min-w-0 flex-1`}>
                  Show ticket <span aria-hidden="true">→</span>
                  {count > 1 && <span className="sr-only"> {showable.number} of {count}</span>}
                </button>
              )}
              {manageRows.length > 0 && (
                <button type="button" aria-haspopup="dialog" onClick={() => setSheet("manage")} className={buttonClass("outline", "lg", "min-w-0 flex-1 px-4")}>
                  Manage order
                </button>
              )}
            </div>
          )}
        </section>

        {/* The details: under the tickets on phones, under the intro beside them from 768. */}
        <div data-ticket-details="" className="flex min-w-0 flex-col gap-6 md:col-start-2 md:row-start-2 md:gap-8">
          <TicketInfoList
            when={holdsAny ? when : null}
            calendar={holdsAny ? calendar : null}
            venue={holdsAny ? venue : null}
            eventPath={eventPath}
            host={host}
            whosGoingHref={eventPath && holdsAny ? `${eventPath}#whos-going` : null}
          />

          <TicketBeforeYouGo items={beforeYouGo} />

          <TicketOrderSummary
            reference={order.reference}
            ticketsLabel={ticketsLabel}
            amounts={{ subtotalCents: order.subtotalCents, buyerFeeCents: order.buyerFeeCents, supportCents: order.supportCents, totalCents: order.totalCents }}
            notes={
              // The event's refund policy (the API sends it for listed events only).
              refunds && (
                <div data-refund-policy="" className="flex flex-col gap-2">
                  <p>
                    <span className="font-semibold text-foreground">Refund policy:</span> {refunds}
                  </p>
                  <p>{REFUND_ACL_STATEMENT}</p>
                  {order.supportCents !== undefined && order.supportCents > 0 && <p>{SUPPORT_REFUND_NOTE}</p>}
                  <p>
                    To ask for one, use{" "}
                    <Link href="/refunds" className="text-foreground underline underline-offset-2">
                      Request a refund
                    </Link>
                    .
                  </p>
                </div>
              )
            }
          />

          {holdsAny && upcoming && when && order.eventSlug && !unlisted && <TicketTellAFriend title={order.eventTitle} date={when.date} slug={order.eventSlug} />}

          <p className="body-s text-foreground">
            Need a hand?{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-2">
              {SUPPORT_EMAIL}
            </a>
          </p>
        </div>
      </div>

      <ManageOrderSheet
        open={sheet === "manage"}
        onClose={() => setSheet(null)}
        subtitle={`Order ${order.reference} · ${count} ${count === 1 ? "ticket" : "tickets"}`}
        rows={manageRows}
        note={refunds ? `${refunds} ${REFUND_ACL_STATEMENT}` : undefined}
      />
      <TicketFullScreen
        open={fullScreen.open && tickets.length > 0}
        start={fullScreen.start}
        onClose={() => setFullScreen((was) => ({ ...was, open: false }))}
        tickets={tickets.map(({ ticket, number }) => (
          <FullTicket key={ticket.ticketCode} {...ticketProps(ticket, number)} size="screen" />
        ))}
        numbers={tickets.map(({ number }) => number)}
        footer={hasWallet ? (index) => walletFor(tickets[index].number, "") : undefined}
        onSend={onSendTicket ? (index) => onSendTicket(tickets[index].number) : undefined}
        canSend={(index) => canSend(tickets[index].ticket)}
        total={count}
        overlay={toast?.("screen")}
      />
      {toast?.("page")}
    </div>
  );
}

/**
 * Under a ticket on offer (Latte's 1201 "My ticket waiting"): "Cancel send" for the buyer (no confirm step: sending
 * again undoes it), the full width, and when the offer runs out. A failed cancel says why under it.
 */
function OfferControls({
  ticketNumber,
  toName,
  expiresOn,
  transferId,
  onCancel,
  busy,
  error,
}: {
  ticketNumber: number;
  toName?: string;
  /** "Sat 21 Nov": when the offer lapses unless accepted. */
  expiresOn: string;
  /** Set only when this visitor may cancel it. */
  transferId?: string;
  onCancel?: (ticketNumber: number, transferId: string) => void;
  busy: boolean;
  error: string | null;
}) {
  const who = toName ? firstName(toName) : "They";
  return (
    <div data-ticket-status="" className="flex flex-col gap-3 print:hidden">
      {transferId && onCancel && (
        <Button variant="outline" busy={busy} onClick={busy ? undefined : () => onCancel(ticketNumber, transferId)} className="w-full">
          {busy ? "Cancelling…" : "Cancel send"}
        </Button>
      )}
      {error && (
        <p role="alert" className="body-s text-danger error-icon">
          {error}
        </p>
      )}
      <p className="body-s text-muted">
        {who} {toName ? "has" : "have"} until {expiresOn} to accept. We’ll email you either way.
      </p>
    </div>
  );
}
