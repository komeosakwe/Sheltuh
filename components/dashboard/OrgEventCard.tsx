"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { OrganiserEventSummary } from "@/lib/api/types";
import { eventMeta, nothingTakenYet, salesLine, soldLine } from "@/lib/organiser-dashboard";
import { manageEventHref } from "@/lib/organiser-nav";
import { responsivePhoto } from "@/lib/responsive-image";
import { continuesStage, STAGE_PILL } from "./event-stage";
import ProgressBar from "./ui/ProgressBar";
import StatusPill from "./ui/StatusPill";

/**
 * The event's photo, 140px tall with radius 16, cropped to fill around its focus point; without one
 * (or if it fails to load) the cream block Latte draws for a draft with no image. Decorative: the
 * title beside it names the event.
 */
function CardImage({ event, rowOnPhone }: { event: Pick<OrganiserEventSummary, "imageUrl" | "imageFocus">; rowOnPhone: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = event.imageUrl && failed !== event.imageUrl ? event.imageUrl : null;
  // The Events tab's one, two and three columns; the Overview's two at most.
  const photo = url ? responsivePhoto(url, "(min-width: 1280px) 33vw, (min-width: 640px) 50vw, 100vw") : null;
  return (
    <div
      data-card-image={url ? "photo" : "none"}
      className={`shrink-0 overflow-clip bg-brand-cream ${rowOnPhone ? "size-18 rounded-control sm:h-35 sm:w-full sm:rounded-card" : "h-35 w-full rounded-card"}`}
    >
      {url && photo && (
        // eslint-disable-next-line @next/next/no-img-element -- the event's own same-origin photo; sized by its box
        <img
          src={photo.src}
          srcSet={photo.srcSet}
          sizes={photo.sizes}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(url)}
          className="size-full object-cover"
          style={event.imageFocus ? { objectPosition: `${event.imageFocus.x}% ${event.imageFocus.y}%` } : undefined}
        />
      )}
    </div>
  );
}

/**
 * The card's foot as the FINAL Events frame (807:11451) writes it: sales and "Manage →" (or "Continue →" for one still
 * being made); an event sent back, Sheltüh's note (or what it means) and "Fix and resubmit →"; one in review, how long
 * a review takes and "View →".
 */
function footFor(event: OrganiserEventSummary): { line: ReactNode; action: string; actionName: string } {
  const reason = event.rejectionReason?.trim();
  switch (event.stage) {
    case "changes_needed":
      return { line: reason || "Sheltüh asked for changes", action: "Fix and resubmit", actionName: "Fix and resubmit" };
    case "in_review":
      return { line: "Sent for review · usually 1 business day", action: "View", actionName: "View" };
    case "unpublished":
      return { line: reason || "Taken off Sheltüh", action: "Continue", actionName: "Continue" };
    default: {
      const action = continuesStage(event.stage) ? "Continue" : "Manage";
      const line = nothingTakenYet(event) ? (
        <>
          {soldLine(event)} · <span aria-hidden="true">—</span>
          <span className="sr-only">nothing sold yet</span>
        </>
      ) : (
        salesLine(event)
      );
      return { line, action, actionName: action };
    }
  }
}

/**
 * "Org / Event card" (Latte's FINAL dashboard frames 807:11407 and 807:11451: the Overview's Upcoming events and the
 * Events tab's grid): white, a 1px border/subtle edge, radius 16, 16px in and its parts 16px apart: the photo (140
 * tall, radius 16), the title (Medium 16) with its status pill, the date and place in Mono/S text/secondary, the sales
 * bar, and the foot in Label/Tag (footFor), each row but the date 8px in from the card's sides. At 390 (807:11772,
 * `rowOnPhone`) it's a row: a 72px photo (radius 8) beside the title (Medium 14), date, a 4px bar and the foot in
 * Body/S, 8px apart.
 *
 * The whole card takes a press: the foot's link (named with the event, "Manage Here & Now") covers the card, so
 * keyboard focus rings the whole card. `details` (the Events tab's payouts line for a paid draft) sits above the foot.
 * The bar is decorative (the foot says the same in words); an event sold on another site has no Sheltüh sales, so no
 * bar.
 */
export default function OrgEventCard({
  event,
  now,
  headingLevel = 3,
  details,
  rowOnPhone = false,
}: {
  event: OrganiserEventSummary;
  now: Date;
  headingLevel?: 2 | 3;
  /** Below 640px, a row: the photo a 72px square at the left, the rest beside it (the Overview's 390 frame, 807:11772). */
  rowOnPhone?: boolean;
  details?: ReactNode;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const title = event.title.trim() || "Untitled event";
  const pill = STAGE_PILL[event.stage];
  const foot = footFor(event);
  const meta = eventMeta(event, now);
  const row = rowOnPhone;
  return (
    // On a phone row, the words drop under the photo when they would get less than 9rem beside it (large text).
    <article
      data-org-event-card={event.eventId}
      data-stage={event.stage}
      className={`relative flex w-full min-w-0 gap-4 rounded-card border border-surface-border bg-card p-4 text-left has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-3 has-[[data-card-link]:focus-visible]:outline-foreground ${
        row ? "flex-row flex-wrap items-center sm:flex-col sm:flex-nowrap sm:items-stretch" : "flex-col"
      }`}
    >
      <CardImage event={event} rowOnPhone={row} />
      <div className={`flex min-w-0 flex-col ${row ? "flex-[1_1_9rem] gap-2 sm:flex-1 sm:gap-4" : "flex-1 gap-4"}`}>
        {/* No column gap: as in 807:11451, a long title runs right up to its pill ("Late Night Listening"
            + "Changes needed" share the row on a 304px card); -me-1 lets the title's trailing side bearing
            sit under the pill's padding rather than push the pill to a new line. */}
        <div className={`flex flex-wrap items-center justify-between gap-y-2 ${row ? "sm:px-2" : "px-2"}`}>
          <Heading className={`min-w-0 -me-1 wrap-anywhere ${row ? "dash-body-s font-medium sm:dash-label" : "dash-label"}`}>{title}</Heading>
          <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
        </div>
        {meta && <p className="dash-mono-s break-words text-muted">{meta}</p>}
        {event.ticketingMode !== "external" && <ProgressBar
            value={event.ticketsSold}
            max={event.capacity}
            className={row ? "h-1 sm:h-2" : ""}
            track={row ? "bg-hover sm:bg-brand-cream" : "bg-brand-cream"}
          />}
        {/* Above the card's hit area, so its words can be selected and its links pressed. */}
        {details && <div className="relative z-10">{details}</div>}
        <div
          className={`flex items-center justify-between gap-x-3 ${
            row ? "dash-body-s items-start sm:dash-tag sm:items-center sm:px-2" : "dash-tag px-2"
          }`}
        >
          <p className={`min-w-0 break-words text-muted tabular-nums ${row ? "flex-1 font-normal sm:flex-none sm:font-medium" : ""}`}>{foot.line}</p>
          {/* data-card-link: the card draws the focus ring around itself (globals.css), so the link's own is dropped. */}
          <Link
            href={manageEventHref(event.eventId)}
            aria-label={`${foot.actionName} ${title}`}
            data-card-action={foot.action === "Manage" || foot.action === "Continue" ? foot.action.toLowerCase() : foot.action === "View" ? "view" : "fix"}
            data-card-link=""
            className="inline-flex shrink-0 items-center gap-1 font-medium whitespace-nowrap text-foreground underline-offset-4 after:absolute after:inset-0 after:rounded-card after:content-[''] hover:underline"
          >
            {foot.action}
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
    </article>
  );
}
