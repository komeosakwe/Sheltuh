import { useId, type ReactNode } from "react";
import { ticketCardClass, ticketCardTitleClass } from "@/components/tickets/TicketCalendarCard";

/**
 * The parts the ticket pages share (Latte's 1201 frames). The ticket's column (both pages) and, for My ticket
 * (MyTicketView), the intro: the order line and the ticket email's headline as the h1. For a received ticket
 * (ReceivedTicket), the layout, the title block on the right (an orange Mono eyebrow, the event as the h1, its date
 * and venue in Mono) and the Ticket details card.
 */

/**
 * A received ticket's layout: the ticket's column and the details beside it from 768 (stacked on phones). My ticket
 * lays itself out (a grid, so its intro can come first). The column is 296 from 768 and 360 from 1024; where the page
 * has room (an `@container` round the page at least 896 wide: the 1440 frames' 936) a ticket on offer takes 412 and
 * a sent one 558, as Latte's Waiting and Sent frames draw them.
 */
export const ticketPageClass = "flex flex-col gap-6 md:flex-row md:items-start lg:gap-12";
const COLUMN_WIDTHS = {
  default: "",
  waiting: "@4xl:w-103",
  sent: "@4xl:w-139.5",
} as const;
export function ticketColumnClass(width: keyof typeof COLUMN_WIDTHS = "default"): string {
  return `flex min-w-0 flex-col gap-4 md:w-74 md:shrink-0 lg:w-90 ${COLUMN_WIDTHS[width]}`.trim();
}
export const quietLinkClass = "body-s inline-flex min-h-11 items-center font-semibold text-foreground underline-offset-4 hover:underline";

export function TicketTitleBlock({
  eyebrow,
  title,
  when,
  where,
  children,
}: {
  /** "Order #7C1F2E0A · Waiting for Sam", "From Alex · Accepted 3 Dec": IBM Plex Mono 14 in orange. */
  eyebrow: ReactNode;
  title: string;
  /** "Sat 14 Nov · 5:00 – 9:00 pm AEDT". */
  when?: string;
  /** "Interconnect Studio · Coburg North". */
  where?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      {/* Small orange text: the darker --signal-text on a light page (4.5:1), the frame's orange in Dark. */}
      <p className="font-mono text-sm leading-5 break-words text-signal-text">{eyebrow}</p>
      <h1 className="heading-ticket break-words text-foreground">{title}</h1>
      {when && <p className="font-mono text-sm leading-5 text-muted">{when}</p>}
      {where && <p className="font-mono text-sm leading-5 break-words text-muted">{where}</p>}
      {children}
    </div>
  );
}

/**
 * The My ticket page's opening, as the ticket email has it (Figma "Ticket email v3"): the order line in orange IBM Plex
 * Mono over the page's h1 ("Hi, you’re in. Here’s your ticket."), Instrument Sans Bold 24/32 (20/28 on phones), then
 * anything under it (the order's email line).
 */
export function TicketIntro({ eyebrow, headline, children, className = "" }: { eyebrow: ReactNode; headline: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div data-ticket-intro="" className={`flex flex-col gap-2 ${className}`.trim()}>
      {/* Small orange text: the darker --signal-text on a light page (4.5:1), the frame's orange in Dark. */}
      <p className="font-mono text-sm leading-5 break-words text-signal-text">{eyebrow}</p>
      <h1 className="text-xl leading-7 font-bold tracking-tight break-words text-balance text-foreground md:text-2xl md:leading-8">{headline}</h1>
      {children}
    </div>
  );
}

export interface TicketDetailRow {
  label: string;
  value: ReactNode;
  /** Set off from the rows above with a rule (TOTAL PAID). */
  ruled?: boolean;
}

/** The Ticket details card: Mono labels and their values, then its links and buttons, then a note. */
export function TicketDetailsCard({ rows, actions, note }: { rows: TicketDetailRow[]; actions?: ReactNode; note?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className={ticketCardClass}>
      <h2 id={`${id}-title`} className={ticketCardTitleClass}>
        Ticket details
      </h2>
      <dl className="flex flex-col gap-4">
        {rows.map((row) => (
          <div key={row.label} className={`flex items-center justify-between gap-4 ${row.ruled ? "border-t border-surface-border pt-4" : ""}`.trim()}>
            <dt className="font-mono text-xs leading-4 text-muted uppercase">{row.label}</dt>
            <dd className="body-m min-w-0 text-right break-words text-foreground">{row.value}</dd>
          </div>
        ))}
      </dl>
      {actions && <div className="-my-2 flex flex-wrap items-center gap-x-6 print:hidden">{actions}</div>}
      {note && <p className="body-s text-muted">{note}</p>}
    </section>
  );
}
