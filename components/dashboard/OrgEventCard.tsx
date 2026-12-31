"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import EventArt from "@/components/EventArt";
import type { OrganiserEventSummary } from "@/lib/api/types";
import { eventMeta, nothingTakenYet, salesLine, soldLine } from "@/lib/organiser-dashboard";
import { assignPoster } from "@/lib/live/assign-poster";
import { manageEventHref } from "@/lib/organiser-nav";
import { continuesStage, STAGE_PILL } from "./event-stage";
import ProgressBar from "./ui/ProgressBar";
import StatusPill from "./ui/StatusPill";

type CardAction = "Manage" | "Continue" | "View" | "Fix and resubmit";

/** Each action's `data-card-action`, for tests. */
const ACTION_KEY: Record<CardAction, string> = { Manage: "manage", Continue: "continue", View: "view", "Fix and resubmit": "fix" };

/**
 * The card's foot: sales and "Manage →" (or "Continue →" for one still being made); an event sent back, Sheltüh's note
 * (or what it means) and "Fix and resubmit →"; one taken down, the note and "Continue →"; one in review, how long a
 * review takes and "View →".
 */
function footFor(event: OrganiserEventSummary): { line: ReactNode; action: CardAction } {
  const reason = event.rejectionReason?.trim();
  switch (event.stage) {
    case "changes_needed":
      return { line: reason || "Sheltüh asked for changes", action: "Fix and resubmit" };
    case "in_review":
      return { line: "Sent for review · usually 1 business day", action: "View" };
    case "unpublished":
      return { line: reason || "Taken off Sheltüh", action: "Continue" };
    default: {
      const line = nothingTakenYet(event) ? (
        <>
          {soldLine(event)} · <span aria-hidden="true">—</span>
          <span className="sr-only">nothing sold yet</span>
        </>
      ) : (
        salesLine(event)
      );
      return { line, action: continuesStage(event.stage) ? "Continue" : "Manage" };
    }
  }
}

/** A title longer than this many characters takes more than two lines beside "Changes needed" on a phone. */
const LONG_TITLE = 28;

/** The grid of event cards (its parent is the `@container`): one column, two once each card gets about 330px. */
export const EVENT_CARD_GRID = "grid grid-cols-1 gap-3 @2xl:grid-cols-2";

/**
 * An organiser's event as a compact horizontal card (the Events tab and the Overview's Upcoming events;
 * docs/design/organiser-dashboard.md): a 1px border/subtle edge, radius 16, 12px in. The photo (or the event's generated art) is at the left; beside
 * it the title (Bold 16, two lines at most) with its small status pill, the date and place (Regular 14), a thin sales
 * bar, and the foot: the sales (or what's next, footFor) and the action. With large text the words drop under the
 * photo rather than get less than 9rem beside it.
 *
 * The whole card takes a press: its one link (named with the event, "Manage Here & Now") is laid over it, exactly its
 * size, so a browser that scrolls to the focused link brings the whole card clear of the sticky header; the card draws
 * the focus ring. The action's words in the foot are that link's, drawn. `details` (the Events tab's payouts line for
 * a paid draft) sits above the link, so it can be pressed itself. The bar is decorative (the foot says the same in
 * words); an event sold on another site has no Sheltüh sales, so no bar.
 */
export default function OrgEventCard({
  event,
  now,
  headingLevel = 3,
  details,
}: {
  event: OrganiserEventSummary;
  now: Date;
  headingLevel?: 2 | 3;
  details?: ReactNode;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const title = event.title.trim() || "Untitled event";
  const pill = STAGE_PILL[event.stage];
  const foot = footFor(event);
  const meta = eventMeta(event, now);
  return (
    <article
      data-org-event-card={event.eventId}
      data-stage={event.stage}
      className="group/card relative flex w-full min-w-0 flex-wrap items-start gap-3 rounded-card border border-surface-border bg-card p-3 text-left has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-3 has-[[data-card-link]:focus-visible]:outline-foreground"
    >
      {/* 72px square (80 from 768px), in px so larger text gets the room. Decorative: the title names the event. Without
          a photo, or if it doesn't load, the art the event's own page has (assignPoster, by its slug). */}
      <EventArt
        poster={assignPoster(event.slug || event.eventId)}
        title={title}
        imageUrl={event.imageUrl}
        imageFocus={event.imageFocus}
        sizes="80px"
        className="size-[72px] shrink-0 rounded-control md:size-[80px]"
      />
      <div className="flex min-w-0 flex-[1_1_9rem] flex-col gap-2 self-stretch">
        <div className="flex flex-col gap-1">
          {/* The pill drops under a title left too little room beside it: 5.5rem, or 9rem for a long one, so its two
              lines still tell it from the next ("Changes needed" on a phone). */}
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <Heading className={`dash-label line-clamp-2 min-w-0 font-bold wrap-anywhere ${title.length > LONG_TITLE ? "flex-[1_1_9rem]" : "flex-[1_1_5.5rem]"}`}>{title}</Heading>
            <StatusPill size="sm" tone={pill.tone}>
              {pill.label}
            </StatusPill>
          </div>
          {meta && (
            <p data-card-meta="" className="dash-body-s break-words text-muted">
              {meta}
            </p>
          )}
        </div>
        {event.ticketingMode !== "external" && (
          <ProgressBar value={event.ticketsSold} max={event.capacity} size="thin" track="bg-hover" />
        )}
        {/* Above the card's link, so its words can be selected and its links pressed. */}
        {details && <div className="relative z-10 empty:hidden">{details}</div>}
        {/* "Fix and resubmit" drops under a note left less than 10rem beside it; the short actions stay beside the sales. */}
        <div data-card-foot="" className="dash-body-s mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
          <p className={`min-w-0 break-words text-muted tabular-nums ${foot.action === "Fix and resubmit" ? "flex-[1_1_10rem]" : "flex-[1_1_6rem]"}`}>{foot.line}</p>
          <span
            aria-hidden="true"
            data-card-action={ACTION_KEY[foot.action]}
            className="ml-auto shrink-0 font-medium whitespace-nowrap text-foreground underline-offset-4 group-has-[[data-card-link]:hover]/card:underline"
          >
            {foot.action} →
          </span>
        </div>
      </div>
      {/* data-card-link: the card draws the focus ring around itself (globals.css), so the link's own is dropped. */}
      <Link
        href={manageEventHref(event.eventId)}
        aria-label={`${foot.action} ${title}`}
        data-card-link=""
        className="absolute inset-0 scroll-my-2 rounded-card"
      />
    </article>
  );
}
