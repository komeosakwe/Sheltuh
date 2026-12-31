"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import EventArt from "@/components/EventArt";
import ShareStoryBox from "@/components/share/ShareStoryBox";
import { orderShareEvent } from "@/components/share/StoryShare";
import FullTicket from "@/components/tickets/FullTicket";
import TicketCalendarCard, { useTicketCalendar } from "@/components/tickets/TicketCalendarCard";
import TicketFullScreen from "@/components/tickets/TicketFullScreen";
import TicketGettingThere from "@/components/tickets/TicketGettingThere";
import { TicketBeforeYouGo, TicketOrderSummary } from "@/components/tickets/TicketOrderSummary";
import TicketPagerButton from "@/components/tickets/TicketPagerButton";
import { quietLinkClass, TicketDetailsCard, ticketColumnClass, ticketPageClass, TicketTitleBlock } from "@/components/tickets/TicketPageParts";
import { ManageOrderSheet, type ManageOrderRow } from "@/components/tickets/TicketSheets";
import WalletButtons from "@/components/tickets/WalletButtons";
import { Button } from "@/components/ui/Button";
import Sheet from "@/components/ui/Sheet";
import { useMediaQuery } from "@/components/ui/useMediaQuery";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import type { ToastPlacement } from "@/components/ui/Toast";
import type { CustomerOrder, CustomerTicket, TicketSeat, TransferredTicket } from "@/lib/api/types";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { eventZone, formatAudExact, formatDayMonth, formatEventTime } from "@/lib/format";
import { bareSuburb } from "@/lib/place";
import { firstName } from "@/lib/person-name";
import { REFUND_ACL_STATEMENT, refundTermsLine } from "@/lib/refund-policy";
import { compareSeats } from "@/lib/seating/format";
import { SUPPORT_REFUND_NOTE } from "@/lib/support";
import { ticketNameWithGroup } from "@/lib/ticket-groups";
import { ticketInfoWhen, ticketLastEntry, ticketStubDate, ticketStubTime, ticketWhenLine } from "@/lib/ticket-times";
import { ticketVenue } from "@/lib/ticket-venue";
import type { SheltuhEvent } from "@/lib/types";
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
  /** The tickets' region, for the caller to move focus to (the share prompt closing). */
  regionRef?: RefObject<HTMLElement | null>;
  /** The Who's Going offer (components/whos-going/BookedGoing.tsx), while the shown ticket is one they hold: straight after the ticket on phones, above the share box from 768. */
  goingSlot?: ReactNode;
  /** The page's toast (components/ui/Toast.tsx), for where it's shown: the page, and over the full-screen ticket while that's open. */
  toast?: (placement: ToastPlacement) => ReactNode;
}

const pagerButtonClass = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-foreground hover:bg-surface";

/**
 * The My ticket page for one paid order, as Latte's 1201 frames draw it: "← My tickets" (the caller's), then the
 * ticket (FullTicket: 360 wide from 1024, 296 from 768; where the page has room, 412 while it waits and 558 once
 * sent) and beside it from 768 (under it on phones) the event: the order line in orange Mono ("Order #A90133C9
 * Confirmed"), the event's name as the h1, its date and venue in Mono, then the cards.
 *
 * The shown ticket sets the page's state, as the frames do:
 * - **Active** (805:9140 / 805:9073): the QR and backup code (the QR opens the ticket full screen for the door), the
 *   wallet badges under it; "Share to your story" (the story share: components/share/ShareStoryBox.tsx) while
 *   the event is still to come, Add to calendar, Getting there, Ticket details, the help line.
 * - **Waiting** (769:12592 / 769:12645): the ticket's Waiting banner, its QR paused; "Cancel send" and when the offer
 *   runs out under it; Add to calendar, Getting there, Ticket details.
 * - **Sent** (769:12704 / 769:12740): the Sent ticket, no code ever, and when it was accepted under it; only Ticket
 *   details (with View receipt) and the help line beside it.
 *
 * Ticket details: TICKET ("Second release · 1 of 1"), ORDER, then TOTAL PAID ("A$25.94 incl. fees") under a rule;
 * View event page and Manage order (Send ticket to a friend, Request a refund, and the refund terms), or View receipt
 * (the order's amounts) once sent. The frames' rows whose data the page doesn't get are left out, not shown empty:
 * when a ticket was sent, and a sender's Copy accept link. PURCHASED (the order's date) is the receipt's "Ordered".
 *
 * An order of several tickets shows one at a time at every width, as the full-screen ticket does: Previous / Next
 * with "Ticket 1 of 2" between (said politely on each change). Printing prints them all.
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
  regionRef,
  goingSlot,
  toast,
}: MyTicketViewProps) {
  const [sheet, setSheet] = useState<"manage" | "receipt" | null>(null);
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
  const ownTicketsRef = useRef<HTMLElement>(null);
  const ticketsRef = regionRef ?? ownTicketsRef;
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
  }, [stripFor, ticketsRef]);

  // The full-screen ticket shows only tickets that can be shown at the door: once the last of them goes on offer
  // (sent from its own Send), it closes (adjusting state while rendering), and a frame later focus (on the dialog,
  // now gone) comes to the tickets, where the ticket now waits.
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
  }, [refocusTickets, ticketsRef]);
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
  // Not in the frame's Manage order: the receipt (the order's lines, fee and any support), which the page had and
  // the frames only show for a sent ticket. Kept here so every order can still see it.
  const manageRows: ManageOrderRow[] = [
    ...(sendRow ? [sendRow] : []),
    { title: "View receipt", sub: "What you paid, line by line", onClick: () => setSheet("receipt") },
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
  const openFullScreen = (number: number) => setFullScreen({ open: true, start: Math.max(tickets.findIndex((slide) => slide.number === number), 0) });

  // The shown ticket's state, for the order line: "Order #A90133C9 · Waiting for Sam". Plain confirmed, just
  // "Confirmed": the reference is Ticket details' Order row (minimalism audit, fan #23).
  const sentTo = shown?.kind === "sent" ? shown.sent.holderName : undefined;
  const orderLine = offer
    ? `Order ${order.reference} · Waiting for ${offer.toName ? firstName(offer.toName) : "them to accept"}`
    : shown?.kind === "sent"
      ? `Order ${order.reference} · ${sentTo ? `Sent to ${firstName(sentTo)}` : "Sent"}`
      : "Confirmed";
  // Every ticket sent on: the event's practical cards are for whoever holds them now.
  const holdsAny = order.tickets.length > 0;
  const sentShown = shown?.kind === "sent";
  const now = useMinuteNow();
  const beforeYouGo = !unlisted && holdsAny && !sentShown ? (order.beforeYouGo ?? []) : [];
  const shownTicket = shown ? (shown.kind === "live" ? shown.ticket : shown.sent) : null;
  const shareEvent = showable ? orderShareEvent(order, listedEvent, now) : null;
  // Moved in the page, not just on the screen, so it's read and tabbed to where it's seen. Keyed, so turning the phone
  // moves the same one: a half-filled form, or Undo, is still there.
  const wide = useMediaQuery("(min-width: 48rem)");
  const offerGoing = shareEvent && goingSlot ? <Fragment key="going">{goingSlot}</Fragment> : null;
  const titleBlock = (
    <TicketTitleBlock
      key="title"
      // The reference is a machine code: mono, so 0 and O read apart.
      eyebrow={orderLine}
      title={order.eventTitle}
      when={startsAt ? ticketWhenLine(startsAt, order.eventEndsAt, order.eventTimeZone, order.eventState) : undefined}
      where={venueLine || undefined}
    >
      {emailSlot && <div className="body-s pt-1 text-muted">{emailSlot}</div>}
    </TicketTitleBlock>
  );
  const totalPaid = paid ? `${formatAudExact(order.totalCents)}${order.buyerFeeCents > 0 ? " incl. fees" : ""}` : "Free";

  return (
    <div data-my-ticket="" className="@container">
      <div data-my-ticket-layout="" className={ticketPageClass}>
        {/*
          The ticket first, then the details, at every width (the frames' reading order on phones). The tickets are a
          named region, and each ticket's title (the event's name) isn't a heading: the h1 beside it names the event.
          A group ticket's people each have one: the name counts them.
        */}
        <section
          ref={ticketsRef}
          // Focus comes here (by script only) when the control that had it goes: Cancel send.
          tabIndex={-1}
          aria-label={order.tickets.some((ticket) => ticket.group) ? `Your tickets (${count})` : "Your tickets"}
          className={`${ticketColumnClass(offer ? "waiting" : sentShown ? "sent" : "default")} outline-offset-4`}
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
                    detail={`Back to you ${dayTimeLine(entry.ticket.transfer.expiresAt, zone)}`}
                    headingLevel={null}
                  />
                ) : entry.kind === "live" ? (
                  <FullTicket {...ticketProps(entry.ticket, entry.number)} headingLevel={null} onShowFull={() => openFullScreen(entry.number)} />
                ) : (
                  // Sent and accepted: no QR, no code, ever.
                  <FullTicket
                    {...eventProps}
                    state="sent"
                    typeName={entry.sent.ticketTypeName}
                    group={entry.sent.group}
                    seat={entry.sent.seat}
                    // The buyer's name, as Latte's Sent frame draws it ("Alex Chen · Second release · Now Sam's ticket"):
                    // the banner and the line beside it say whose it is now.
                    holderName={order.buyerName}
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
          {/* The shown ticket's wallet badges (Apple's then Google's, 48 tall, side by side), under it. */}
          {showable && walletFor(showable.number, "")}
          {/* Apple's badge rules: say how to add the pass from a device without Wallet. */}
          {showable && hasWallet && order.wallet?.apple && <p className="text-xs leading-4 text-muted print:hidden">{appleWalletDeviceNote("page", count)}</p>}
        </section>

        <div data-ticket-details="" className="flex min-w-0 flex-1 flex-col gap-6">
          {wide ? [titleBlock, offerGoing] : [offerGoing, titleBlock]}

          {shareEvent && order.eventSlug && (
            <ShareStoryBox
              event={shareEvent}
              inviteTitle={order.eventTitle}
              inviteDate={startsAt ? ticketInfoWhen(startsAt, order.eventEndsAt, order.eventTimeZone, order.eventState).date : ""}
            />
          )}

          {holdsAny && !sentShown && calendar && (
            <TicketCalendarCard
              links={calendar}
              subtitle={startsAt ? `${order.eventTitle} · ${ticketStubDate(startsAt, order.eventTimeZone)}, ${ticketStubTime(startsAt, order.eventEndsAt, order.eventTimeZone)}` : order.eventTitle}
            />
          )}

          {holdsAny && !sentShown && venue && <TicketGettingThere venue={venue} event={listedEvent} />}

          <TicketBeforeYouGo items={beforeYouGo} />

          <TicketDetailsCard
            rows={[
              ...(shownTicket && shown ? [{ label: "Ticket", value: `${ticketNameWithGroup(shownTicket.ticketTypeName, shownTicket.group)} · ${shown.number} of ${count}` }] : []),
              { label: "Order", value: order.reference },
              { label: "Total paid", value: totalPaid, ruled: true },
            ]}
            actions={
              sentShown ? (
                <button type="button" aria-haspopup="dialog" onClick={() => setSheet("receipt")} className={quietLinkClass}>
                  View receipt
                </button>
              ) : (
                <>
                  {eventPath && (
                    <Link href={eventPath} className={quietLinkClass}>
                      View event page <span aria-hidden="true">&nbsp;→</span>
                    </Link>
                  )}
                  <button type="button" aria-haspopup="dialog" onClick={() => setSheet("manage")} className={quietLinkClass}>
                    Manage order
                  </button>
                </>
              )
            }
          />

          <p className="body-s text-muted">
            Need a hand?{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="underline-offset-2 hover:underline">
              {SUPPORT_EMAIL}
            </a>
            {refunds && <> · {refunds.replace(/\.$/, "")} — you’re still covered by Australian Consumer Law.</>}
          </p>
        </div>
      </div>

      <ManageOrderSheet
        open={sheet === "manage"}
        // Only if it's still the one open: its dialog's close event comes after View receipt has opened the receipt.
        onClose={() => setSheet((open) => (open === "manage" ? null : open))}
        subtitle={`Order ${order.reference} · ${count} ${count === 1 ? "ticket" : "tickets"}`}
        rows={manageRows}
        note={refunds ? `${refunds} ${REFUND_ACL_STATEMENT}` : undefined}
      />
      <Sheet open={sheet === "receipt"} onClose={() => setSheet((open) => (open === "receipt" ? null : open))} title="Receipt" subtitle={`Order ${order.reference}`}>
        <TicketOrderSummary
          reference={order.reference}
          orderedAt={order.createdAt}
          ticketsLabel={ticketsLabel}
          amounts={{ subtotalCents: order.subtotalCents, buyerFeeCents: order.buyerFeeCents, supportCents: order.supportCents, totalCents: order.totalCents }}
          notes={
            // The event's refund policy (the API sends it for listed events only).
            refunds ? (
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
            ) : order.supportCents !== undefined && order.supportCents > 0 ? (
              <p>{SUPPORT_REFUND_NOTE}</p>
            ) : undefined
          }
        />
      </Sheet>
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
