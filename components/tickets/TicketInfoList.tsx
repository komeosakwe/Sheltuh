"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { InfoIcon, UserIcon, UsersIcon } from "@/components/checkout/icons";
import { CalendarIcon, PinIcon } from "@/components/home/icons";
import { DirectionsSheet, type CalendarLinks } from "@/components/tickets/TicketSheets";
import type { TicketVenue } from "@/lib/ticket-venue";

/** A row's link or button: semibold and underlined, a 44px target that doesn't add to the row's height. */
const ticketRowLinkClass =
  "body-s -my-2.5 inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4 decoration-1 hover:decoration-2";
/** The calendar links sit in a sentence ("Add to calendar: Google · Apple · Outlook"): 24px targets, inline. */
const inlineLinkClass = "inline-flex min-h-6 items-center font-semibold text-foreground underline underline-offset-4 decoration-1 hover:decoration-2";

function Row({ icon, children, ...rest }: { icon: ReactNode; children: ReactNode; "data-ticket-info"?: string }) {
  return (
    <li className="flex gap-4" {...rest}>
      {/* The email's round grey tile with its line icon: decorative, the words say it all. */}
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface text-foreground">
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1 pt-2">{children}</div>
    </li>
  );
}

const monoTitle = "font-mono text-sm leading-5 break-words text-foreground";
const monoLine = "font-mono text-sm leading-5 break-words text-muted";
const sansTitle = "body-m font-semibold break-words text-foreground";
const sansLine = "body-s break-words text-muted";

export interface TicketInfoListProps {
  /** The When row: the date in full and its time line(s) (lib/ticket-times.ts ticketInfoWhen). */
  when?: { date: string; lines: string[] } | null;
  /** Google, Apple (the event's .ics) and Outlook, once they can be built (in the browser). */
  calendar?: CalendarLinks | null;
  /** The venue: its name, address and the directions sheet (Apple Maps, Google Maps, Copy address). */
  venue?: TicketVenue | null;
  /** The event's public page. */
  eventPath?: string | null;
  /** The host and their public profile. */
  host?: { name: string; href: string } | null;
  /** The event page's Who's Going. */
  whosGoingHref?: string | null;
}

/**
 * The ticket page's event rows, as the ticket email lists them (Figma "Ticket email v3"): a round grey icon tile
 * beside each. When (the date in full, its times, and Add to calendar: Google · Apple · Outlook), where (the venue,
 * its address and Get directions, which opens the directions sheet), Event info (View event page), Hosted by (View host
 * profile) and, on the web only, Who's Going. Dates and places in IBM Plex Mono (brand guidelines).
 * Each row is left out when there's nothing for it; nothing at all renders without a row.
 */
export default function TicketInfoList({ when, calendar, venue, eventPath, host, whosGoingHref }: TicketInfoListProps) {
  const [directions, setDirections] = useState(false);
  if (!when && !venue && !eventPath && !host && !whosGoingHref) return null;
  return (
    <section aria-label="Event details" data-ticket-info-list="">
      <ul className="flex flex-col gap-6">
        {when && (
          <Row icon={<CalendarIcon className="size-5" />} data-ticket-info="when">
            <p className={monoTitle}>{when.date}</p>
            {when.lines.map((line) => (
              <p key={line} className={monoLine}>
                {line}
              </p>
            ))}
            {/* Each name's space is outside its hidden part, which drops a leading space from the name in some tools. */}
            {calendar && (
              <p className="body-s text-foreground print:hidden">
                Add to calendar:{" "}
                <a href={calendar.google} target="_blank" rel="noopener noreferrer" className={inlineLinkClass}>
                  Google{" "}
                  <span className="sr-only">Calendar (opens in a new tab)</span>
                </a>
                <span aria-hidden="true" className="mx-1">·</span>
                <a href={calendar.ics} className={inlineLinkClass}>
                  Apple{" "}
                  <span className="sr-only">Calendar (downloads a file)</span>
                </a>
                <span aria-hidden="true" className="mx-1">·</span>
                <a href={calendar.outlook} target="_blank" rel="noopener noreferrer" className={inlineLinkClass}>
                  Outlook{" "}
                  <span className="sr-only">Calendar (opens in a new tab)</span>
                </a>
              </p>
            )}
          </Row>
        )}
        {venue && (
          <Row icon={<PinIcon className="size-5" />} data-ticket-info="where">
            <p className={monoTitle}>{venue.first}</p>
            {venue.address && <p className={monoLine}>{venue.address}</p>}
            {(venue.googleHref || venue.appleHref) && (
              <p className="print:hidden">
                <button type="button" aria-haspopup="dialog" onClick={() => setDirections(true)} className={ticketRowLinkClass}>
                  Get directions
                </button>
              </p>
            )}
            <DirectionsSheet
              open={directions}
              onClose={() => setDirections(false)}
              venueName={venue.first}
              address={venue.address}
              copyText={venue.copyText}
              appleHref={venue.appleHref}
              googleHref={venue.googleHref}
            />
          </Row>
        )}
        {eventPath && (
          <Row icon={<InfoIcon className="size-5" />} data-ticket-info="event">
            <p className={sansTitle}>Event info</p>
            <p className={sansLine}>Line-up, door times and what to bring</p>
            <p className="print:hidden">
              <Link href={eventPath} className={ticketRowLinkClass}>
                View event page
              </Link>
            </p>
          </Row>
        )}
        {host && (
          <Row icon={<UserIcon className="size-5" />} data-ticket-info="host">
            <p className={sansTitle}>Hosted by {host.name}</p>
            <p className={sansLine}>Questions about the event? See the host’s profile.</p>
            <p className="print:hidden">
              <Link href={host.href} className={ticketRowLinkClass}>
                View host profile
              </Link>
            </p>
          </Row>
        )}
        {whosGoingHref && (
          <Row icon={<UsersIcon className="size-5" />} data-ticket-info="going">
            <p className={sansTitle}>Who’s going</p>
            <p className={sansLine}>Let friends see you’ll be there.</p>
            <p className="print:hidden">
              <Link href={whosGoingHref} className={ticketRowLinkClass}>
                Add yourself to Who’s Going
              </Link>
            </p>
          </Row>
        )}
      </ul>
    </section>
  );
}
