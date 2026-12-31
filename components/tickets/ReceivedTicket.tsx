"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import DemoNotice from "@/components/DemoNotice";
import EventArt from "@/components/EventArt";
import FullTicket from "@/components/tickets/FullTicket";
import MyTicketsBackLink from "@/components/tickets/MyTicketsBackLink";
import TicketCalendarCard, { useTicketCalendar } from "@/components/tickets/TicketCalendarCard";
import TicketFullScreen from "@/components/tickets/TicketFullScreen";
import TicketGettingThere from "@/components/tickets/TicketGettingThere";
import { quietLinkClass, TicketDetailsCard, ticketColumnClass, ticketPageClass, TicketTitleBlock } from "@/components/tickets/TicketPageParts";
import { useTicketEvent } from "@/components/tickets/useTicketEvent";
import { Button, ButtonLink } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { ApiError, isApiConfigured } from "@/lib/api/client";
import { getReceivedTicket } from "@/lib/api/ticket-transfers";
import type { ReceivedTicket as ReceivedTicketRecord } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { eventZone, formatDayMonth } from "@/lib/format";
import { firstName } from "@/lib/person-name";
import { refundTermsLine } from "@/lib/refund-policy";
import { bareSuburb } from "@/lib/place";
import { withNext } from "@/lib/safe-next-path";
import { ticketNameWithGroup } from "@/lib/ticket-groups";
import { ticketVenue } from "@/lib/ticket-venue";
import { ticketLastEntry, ticketStubDate, ticketStubTime, ticketWhenLine } from "@/lib/ticket-times";
import { TICKET_PHOTO_SIZES } from "@/lib/responsive-image";

/** A transfer id as the API issues them (a uuid): anything else is "not found" without asking. */
const TRANSFER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Load = { status: "loading" } | { status: "ready"; ticket: ReceivedTicketRecord } | { status: "error"; error: unknown };

const titleClass = "heading-ticket break-words text-foreground";

/**
 * A ticket someone sent the signed-in member, once accepted (`/tickets/received/{transferId}`; docs/architecture.md,
 * "Ticket transfers"; Latte's 1201 "Friend's received ticket", 769:12480 / 769:12533). "← My tickets", then the
 * ticket (360 wide from 1024; the full width on phones) with the member's own QR and their name, and beside it "From
 * Alex Chen · Accepted 3 Dec", the event as the h1 with its date and venue, Add to calendar, Getting there and
 * Ticket details (the ticket's type and the transfer's reference: never the order's, its amounts or its receipt,
 * which are the buyer's), then the help line. The QR opens the ticket full screen for the door ("Show ticket").
 *
 * Only for the account that accepted it: signed out, sign in first (the id in the address isn't a credential); any
 * other account gets "Ticket not found". A ticket that's no longer valid (the order it came from was refunded) says
 * so, with no code.
 */
export default function ReceivedTicket({ transferId }: { transferId: string }) {
  const auth = useAuth();
  const configured = isApiConfigured && auth.configured;
  const signedIn = auth.status === "signed-in";
  const wellFormed = TRANSFER_ID.test(transferId);
  const key = configured && signedIn && wellFormed ? `${transferId}#${auth.userId ?? ""}` : null;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; load: Load } | null>(null);
  const getToken = auth.getAccessToken;
  const loadKey = key ? `${key}#${attempt}` : null;

  useEffect(() => {
    if (!loadKey) return;
    let cancelled = false;
    getReceivedTicket(transferId, getToken).then(
      (ticket) => {
        if (!cancelled) setResult({ key: loadKey, load: { status: "ready", ticket } });
      },
      (error: unknown) => {
        if (!cancelled) setResult({ key: loadKey, load: { status: "error", error } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [loadKey, transferId, getToken]);

  const load: Load = loadKey && result?.key === loadKey ? result.load : { status: "loading" };

  if (!configured) {
    return (
      <>
        <MyTicketsBackLink />
        <Message title="Received tickets are on the live site">
          <DemoNotice>Tickets sent to you can’t be shown in this demo.</DemoNotice>
        </Message>
      </>
    );
  }
  if (auth.status === "loading") return <LoadingState text="Loading your ticket…" />;
  if (!signedIn) {
    return (
      <Message title="Sign in to see your ticket">
        <p className="body-m text-muted">Use the account you accepted the ticket with.</p>
        <ButtonLink variant="signal" href={withNext("/login", `/tickets/received/${transferId}`)} className="w-full sm:w-auto">
          Sign in
        </ButtonLink>
      </Message>
    );
  }
  if (!wellFormed || (load.status === "error" && load.error instanceof ApiError && load.error.status === 404)) {
    return (
      <>
        <MyTicketsBackLink />
        <Message title="Ticket not found">
          <p className="body-m text-muted">Check you’re signed in with the account that accepted it.</p>
          <Link href="/events" className={quietLinkClass}>
            Find events
          </Link>
        </Message>
      </>
    );
  }
  if (load.status === "error") {
    return (
      <Message title="Couldn’t load your ticket">
        <p role="alert" className="body-m text-danger error-icon">
          {load.error instanceof ApiError && load.error.status === 429 ? "Too many tries. Wait a little, then try again." : "Something went wrong. Try again."}
        </p>
        <Button variant="outline" onClick={() => setAttempt((n) => n + 1)} className="w-full sm:w-auto">
          Try again
        </Button>
      </Message>
    );
  }
  if (load.status === "loading") return <LoadingState text="Loading your ticket…" />;
  return <ReceivedTicketView ticket={load.ticket} />;
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex max-w-120 flex-col items-start gap-4">
      <h1 className={titleClass}>
        {title}
      </h1>
      {children}
    </div>
  );
}

function ReceivedTicketView({ ticket }: { ticket: ReceivedTicketRecord }) {
  const [fullScreen, setFullScreen] = useState(false);
  const listed = ticket.eventListed;
  const event = useTicketEvent(listed ? (ticket.eventSlug ?? null) : null);
  const zone = eventZone(ticket.eventTimeZone);
  const startsAt = listed ? ticket.eventStartsAt : undefined;
  const suburb = ticket.suburb ? bareSuburb(ticket.suburb, ticket.eventState) : "";
  const venueLine = listed ? [ticket.venueName?.trim() ?? "", suburb].filter(Boolean).join(" · ") : "";
  const venue = ticketVenue({ unlisted: !listed, event, venueName: ticket.venueName, suburb: ticket.suburb, state: ticket.eventState });
  const eventPath = listed && ticket.eventSlug ? `/events/${encodeURIComponent(ticket.eventSlug)}` : null;
  const sender = firstName(ticket.fromName);
  // The event's refund policy, from its public page once loaded (the frame's help line); until then, who refunds it.
  const refunds = listed && event?.refundPolicy ? refundTermsLine(event.refundPolicy, event.refundDays, startsAt, { timeZone: zone }) : null;
  const calendar = useTicketCalendar({
    slug: listed ? ticket.eventSlug : undefined,
    id: event?.id,
    title: ticket.eventTitle,
    description: event?.description,
    venueName: event?.venueName ?? ticket.venueName,
    venueAddress: event?.venueAddress,
    startsAt,
    endsAt: ticket.eventEndsAt,
  });
  const art = event ? (
    <EventArt poster={event.poster} title={event.title} imageUrl={event.imageUrl} imageFocus={event.imageFocus} sizes={TICKET_PHOTO_SIZES} className="size-full" />
  ) : undefined;
  const held = ticket.status === "valid" ? ticket.ticket : undefined;
  const ticketProps = held
    ? {
        eventTitle: ticket.eventTitle,
        image: art,
        address: venue?.ticketLine || venueLine || undefined,
        date: startsAt ? ticketStubDate(startsAt, ticket.eventTimeZone) : undefined,
        time: startsAt ? ticketStubTime(startsAt, ticket.eventEndsAt, ticket.eventTimeZone) : undefined,
        // Like the date: only while the event is listed.
        lastEntry: startsAt && ticket.eventLastEntryAt ? ticketLastEntry(ticket.eventLastEntryAt, startsAt, ticket.eventEndsAt, ticket.eventTimeZone) : undefined,
        ticketNote: listed ? ticket.ticketNote : undefined,
        holderName: ticket.holderName,
        typeName: held.ticketTypeName,
        group: held.group,
        seat: held.seat,
        code: held.ticketCode,
        eventUnlisted: !listed,
        checkedInAt: held.checkedInAt,
        timeZone: zone,
      }
    : null;

  return (
    <>
      <MyTicketsBackLink className="lg:mb-2" />
      <div data-received-ticket="" className={ticketPageClass}>
        <section aria-label="Your ticket" className={ticketColumnClass()}>
          {ticketProps ? (
            <FullTicket {...ticketProps} headingLevel={null} onShowFull={() => setFullScreen(true)} />
          ) : (
            <div data-ticket-status="" className="rounded-control bg-surface px-3 py-2">
              <p className="body-s font-semibold text-foreground">This ticket is no longer valid. The order it came from was refunded.</p>
            </div>
          )}
        </section>

        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <TicketTitleBlock
            eyebrow={`From ${ticket.fromName} · Accepted ${formatDayMonth(ticket.acceptedAt, zone)}`}
            title={ticket.eventTitle}
            when={startsAt ? ticketWhenLine(startsAt, ticket.eventEndsAt, ticket.eventTimeZone, ticket.eventState) : undefined}
            where={venueLine || undefined}
          />

          {calendar && held && (
            <TicketCalendarCard
              links={calendar}
              subtitle={startsAt ? `${ticket.eventTitle} · ${ticketStubDate(startsAt, ticket.eventTimeZone)}, ${ticketStubTime(startsAt, ticket.eventEndsAt, ticket.eventTimeZone)}` : ticket.eventTitle}
            />
          )}

          {venue && held && <TicketGettingThere venue={venue} event={event} />}

          <TicketDetailsCard
            rows={[
              // No "· 1 of 1": a count of one (minimalism audit, received #3).
              ...(held ? [{ label: "Ticket", value: ticketNameWithGroup(held.ticketTypeName, held.group) }] : []),
              // The transfer's own reference (never the order's: that's the buyer's).
              { label: "Reference", value: <span className="font-mono">{ticket.reference}</span> },
            ]}
            actions={
              eventPath && (
                <Link href={eventPath} className={quietLinkClass}>
                  View event page <span aria-hidden="true">&nbsp;→</span>
                </Link>
              )
            }
            // Only once the help line below gives the event's policy: until then it says "Refunds go through {sender}, who
            // bought it", the same fact (minimalism audit, received #2).
            note={refunds ? `${sender} paid for this ticket, so the order and receipt stay with ${sender}.` : undefined}
          />

          <p className="body-s text-muted">
            Need a hand?{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="underline-offset-2 hover:underline">
              {SUPPORT_EMAIL}
            </a>
            {refunds ? <> · {refunds.replace(/\.$/, "")} — you’re still covered by Australian Consumer Law.</> : <>. Refunds go through {sender}, who bought it. You’re still covered by Australian Consumer Law.</>}
          </p>
        </div>

        {ticketProps && (
          <TicketFullScreen
            open={fullScreen}
            onClose={() => setFullScreen(false)}
            tickets={[<FullTicket key={ticketProps.code} {...ticketProps} size="screen" />]}
          />
        )}
      </div>
    </>
  );
}
