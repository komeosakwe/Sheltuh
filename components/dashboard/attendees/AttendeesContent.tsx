"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import OrganiserGate from "@/components/dashboard/OrganiserGate";
import { STAGE_PILL } from "@/components/dashboard/event-stage";
import { DashButton } from "@/components/dashboard/ui/DashButton";
import { DashChip } from "@/components/dashboard/ui/DashChip";
import DashEmptyState from "@/components/dashboard/ui/DashEmptyState";
import { UsersIcon } from "@/components/dashboard/ui/icons";
import StatusPill from "@/components/dashboard/ui/StatusPill";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { formatCount } from "@/lib/analytics-format";
import { getOrganiserEventsSummary } from "@/lib/api/organiser-summary";
import type { OrganiserEventSummary } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { doorScans } from "@/lib/door-scans";
import { formatEventDateShort } from "@/lib/format";

type Filter = "live" | "past";

const FILTERS: { filter: Filter; label: string; empty: string }[] = [
  { filter: "live", label: "Upcoming", empty: "No upcoming events right now." },
  { filter: "past", label: "Past", empty: "No past events yet." },
];

// `attempt`: which Try again it answers (a newer one shows loading until it's back).
type Load =
  | { status: "loading" }
  | { status: "error"; filter: Filter; attempt: number; message: string }
  | { status: "ready"; filter: Filter; attempt: number; items: OrganiserEventSummary[]; nextCursor?: string };

/**
 * The organiser's Attendees page (/dashboard/attendees; the nav's place between Analytics and Payouts in Latte's FINAL
 * sidebar and tab row, which draw no page of its own): who's coming to each event ticketed on Sheltüh, as counts
 * (OrganiserEventSummary.attendance: tickets, checked in, passed on), upcoming or past, with the way to each event's
 * Orders (the buyers' names) and, while it's live, its door check-in. An event ticketed on another site has no
 * counts here. In the dashboard's pieces: the head, the chips, a card per event, an empty state, loading and error.
 */
export default function AttendeesContent() {
  return (
    <OrganiserGate title="Attendees" signInText="Sign in to see who’s coming.">
      {() => <Attendees />}
    </OrganiserGate>
  );
}

function Attendees() {
  const getToken = useAuth().getAccessToken;
  const [filter, setFilter] = useState<Filter>("live");
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [more, setMore] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });

  useEffect(() => {
    const controller = new AbortController();
    getOrganiserEventsSummary(getToken, { filter, signal: controller.signal })
      .then((page) => setLoad({ status: "ready", filter, attempt, items: page.items, nextCursor: page.nextCursor }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ status: "error", filter, attempt, message: err instanceof Error ? err.message : "Something went wrong." });
      });
    return () => controller.abort();
  }, [getToken, filter, attempt]);

  const shown: Load =
    load.status !== "loading" && (load.filter !== filter || load.attempt !== attempt) ? { status: "loading" } : load;

  function loadMore() {
    if (shown.status !== "ready" || !shown.nextCursor) return;
    const loaded = shown.filter;
    const seen = new Set(shown.items.map((item) => item.eventId));
    setMore({ loading: true, error: null });
    getOrganiserEventsSummary(getToken, { filter: loaded, cursor: shown.nextCursor })
      .then((page) => {
        setLoad((current) =>
          current.status !== "ready" || current.filter !== loaded
            ? current
            : { ...current, items: [...current.items, ...page.items.filter((item) => !seen.has(item.eventId))], nextCursor: page.nextCursor },
        );
        setMore({ loading: false, error: null });
      })
      .catch((err: unknown) => setMore({ loading: false, error: err instanceof Error ? err.message : "Couldn’t load more events." }));
  }

  const chosen = FILTERS.find((item) => item.filter === filter) ?? FILTERS[0];
  return (
    <div data-attendees="" className="flex flex-col gap-6">
      <div data-account-head="" className="flex flex-col gap-2">
        <h1 className="dash-h1 break-words">Attendees</h1>
      </div>
      <div role="group" aria-label="Show events" className="flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <DashChip
            key={item.filter}
            pressed={item.filter === filter}
            onClick={() => {
              setFilter(item.filter);
              // The other list's Load more starts afresh (not busy, no error from this one).
              setMore({ loading: false, error: null });
            }}
            data-attendees-filter={item.filter}
            className="pointer-coarse:min-h-11"
          >
            {item.label}
          </DashChip>
        ))}
      </div>
      {shown.status === "loading" && <LoadingState text="Loading your events…" />}
      {shown.status === "error" && (
        <div className="flex flex-col items-start gap-4 rounded-card border border-surface-border p-6">
          <div role="alert" className="flex flex-col gap-1">
            <p className="label-button">Your events couldn’t load.</p>
            <p className="body-s text-muted">{shown.message}</p>
          </div>
          <DashButton variant="outline" onClick={() => setAttempt((n) => n + 1)} className="pointer-coarse:min-h-11">
            Try again
          </DashButton>
        </div>
      )}
      {shown.status === "ready" &&
        (shown.items.length === 0 ? (
          filter === "live" ? (
            <DashEmptyState name="attendees" icon={UsersIcon} title="No one to show yet" headingLevel={2}>
              {chosen.empty} Once tickets sell, who&rsquo;s coming shows here.
            </DashEmptyState>
          ) : (
            <p data-attendees-empty={filter} className="dash-body-m rounded-card border border-surface-border p-6 text-muted">
              {chosen.empty}
            </p>
          )
        ) : (
          <>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 col-lg:grid-cols-3">
              {shown.items.map((event) => (
                <li key={event.eventId} className="flex min-w-0">
                  <AttendeeCard event={event} />
                </li>
              ))}
            </ul>
            {shown.nextCursor && (
              <div className="flex flex-col items-center gap-2">
                <DashButton variant="outline" onClick={loadMore} busy={more.loading} className="pointer-coarse:min-h-11">
                  {more.loading ? "Loading…" : "Load more"}
                </DashButton>
                {more.error && (
                  <p role="alert" className="body-s text-danger">
                    {more.error}
                  </p>
                )}
              </div>
            )}
          </>
        ))}
    </div>
  );
}

/** An event that's over with nothing scanned says so, as its report does (lib/door-scans.ts): a 0 would read as no one coming. */
function unscannedWords(event: OrganiserEventSummary, now: number | null): string | undefined {
  const attendance = event.attendance;
  if (event.stage !== "ended" || !attendance || attendance.tickets === 0) return undefined;
  const scans = doorScans({ checkedIn: attendance.checkedIn, ticketsSold: attendance.tickets }, event.endsAt, now);
  return scans === "not-scanned" ? "Not scanned" : scans === "deleted" ? "No record" : undefined;
}

/** Before the start this close, the door's counts mean something even at 0: from the event's day. */
const EVENT_DAY_MS = 24 * 60 * 60_000;

/** It's the event's day, or later (an ended event always is; no clock yet counts as before). */
function eventDay(event: OrganiserEventSummary, now: number | null): boolean {
  if (event.stage === "ended") return true;
  return now !== null && now >= Date.parse(event.startsAt) - EVENT_DAY_MS;
}

/** One event: its pill, name, date and place, then its counts and the ways on (Orders; Check-in while it's live). */
function AttendeeCard({ event }: { event: OrganiserEventSummary }) {
  const now = useMinuteNow();
  const pill = STAGE_PILL[event.stage];
  const external = event.ticketingMode === "external";
  const attendance = event.attendance;
  const path = encodeURIComponent(event.eventId);
  const live = event.stage === "live" || event.stage === "sold_out";
  const titleId = `attendees-${event.eventId}`;
  return (
    <article
      aria-labelledby={titleId}
      data-attendee-card={event.eventId}
      className="flex w-full min-w-0 flex-col gap-4 rounded-card border border-surface-border bg-card p-6 text-foreground"
    >
      <div className="flex flex-col gap-2">
        <StatusPill tone={pill.tone} className="self-start">
          {pill.label}
        </StatusPill>
        <h2 id={titleId} className="dash-h4 break-words">
          {event.title || "Untitled event"}
        </h2>
        <p className="dash-mono-s break-words text-muted">
          {formatEventDateShort(event.startsAt, event.timeZone)}
          {event.suburb ? ` · ${event.suburb}` : ""}
        </p>
      </div>
      {external ? (
        <p className="dash-body-s text-muted">Tickets are sold on another site, so there&rsquo;s no list here.</p>
      ) : (
        <dl className="flex flex-col rounded-control bg-surface px-4">
          {[
            { label: "Tickets", value: attendance?.tickets, door: false },
            { label: "Checked in", value: attendance?.checkedIn, words: unscannedWords(event, now), door: true },
            { label: "Passed on", value: attendance?.transfers, door: true },
          ]
            // Before the event's day, a 0 checked in or passed on says nothing yet.
            .filter((stat) => !stat.door || stat.value !== 0 || eventDay(event, now))
            .map((stat) => (
              // One row each, label left and count right (as Payouts' year rows): three side by side don't fit a card.
              <div key={stat.label} className="flex items-center justify-between gap-4 border-b border-surface-border py-2.5 last:border-b-0">
                <dt className="dash-body-s text-muted">{stat.label}</dt>
                <dd className="text-lg leading-[1.2] font-bold tabular-nums">
                  {stat.words ?? (stat.value === undefined ? "–" : formatCount(stat.value))}
                </dd>
              </div>
            ))}
        </dl>
      )}
      {!external && (
        <div className="mt-auto flex flex-wrap gap-x-6 gap-y-2">
          <Link
            href={`/dashboard/events/${path}/orders`}
            className="dash-body-s inline-flex min-h-11 items-center font-medium underline underline-offset-4 hover:decoration-2"
          >
            Orders<span aria-hidden="true">&nbsp;→</span>
            <span className="sr-only"> for {event.title || "this event"}</span>
          </Link>
          {live && (
            <Link
              href={`/dashboard/${path}/check-in`}
              className="dash-body-s inline-flex min-h-11 items-center font-medium underline underline-offset-4 hover:decoration-2"
            >
              Check-in<span aria-hidden="true">&nbsp;→</span>
              <span className="sr-only"> for {event.title || "this event"}</span>
            </Link>
          )}
        </div>
      )}
    </article>
  );
}
