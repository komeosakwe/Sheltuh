"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import JoinedWelcome, { useJoinedWelcome } from "@/components/dashboard/JoinedWelcome";
import OrganiserGate from "@/components/dashboard/OrganiserGate";
import OrgEventCard, { EVENT_CARD_GRID } from "@/components/dashboard/OrgEventCard";
import DashEmptyState from "@/components/dashboard/ui/DashEmptyState";
import { AlertIcon, TicketIcon } from "@/components/dashboard/ui/icons";
import { useToday } from "@/components/dashboard/useToday";
import { Button, ButtonLink } from "@/components/ui/Button";
import { ApiError } from "@/lib/api/client";
import { getOrganiserEventsSummary, getOrganiserOverview } from "@/lib/api/organiser-summary";
import type { OrganiserOverview, OrganiserRecord } from "@/lib/api/types";
import { accountKey } from "@/lib/auth/account";
import { AccountMismatchError, useAuth } from "@/lib/auth/AuthContext";
import { useAccountToken } from "@/lib/auth/useAccountToken";
import { useOrganiser } from "@/lib/auth/useOrganiser";
import { useFramedHint } from "@/lib/organiser-frame-hint";
import { EVENTS_HREF, isKnownOrganiser, NEW_EVENT_HREF } from "@/lib/organiser-nav";
import { formatEventDateShort, formatLongWeekdayDate } from "@/lib/format";
import { overviewShowsEvents } from "@/lib/organiser-dashboard";
import DraftsBar from "./DraftsBar";
import GetStarted from "./GetStarted";
import HighlightBanner from "./HighlightBanner";
import OverviewStats, { STAT_GRID } from "./OverviewStats";

/** The Events tab, showing the drafts. */
export const DRAFTS_HREF = "/dashboard/events?filter=drafts";

/** What Upcoming events says while there are none. */
const EMPTY_UPCOMING = "Live events and their sales will appear here.";

/** The Overview's numbers, and whether the organiser has any event (in any stage). */
interface OverviewData {
  overview: OrganiserOverview;
  hasEvents: boolean;
}

/** `reason`: what the server said for a refusal it explains (a 4xx, say too many requests); null for a network or server fault. */
type Load = { status: "loading" } | { status: "error"; reason: string | null } | { status: "ready"; data: OverviewData };

type OverviewLoad = ReturnType<typeof useOverview>;

/**
 * The Overview's numbers (GET /api/organisers/me/overview) once `enabled`, again on `retry`. When they show no
 * event selling, upcoming or in draft, the Events tab's counts (GET /api/organisers/me/events/summary, one item)
 * say whether there's any event at all: a new organiser gets the "Welcome to Sheltüh" page. While a retry runs the
 * error stays (its Try again busy, so focus isn't lost with it); `retrying` says so.
 */
function useOverview(enabled: boolean) {
  const auth = useAuth();
  // As the account the page shows, only (its numbers are that account's): with someone else's session by
  // then, no request is made, and the page stays loading until it re-renders for them (it starts again).
  const getToken = useAccountToken(auth);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const signal = controller.signal;
    getOrganiserOverview(getToken, { signal })
      .then(async (overview) => {
        const hasEvents = overviewShowsEvents(overview) || (await getOrganiserEventsSummary(getToken, { limit: 1, signal })).counts.all > 0;
        if (signal.aborted) return;
        setLoad({ status: "ready", data: { overview, hasEvents } });
        setRetrying(false);
      })
      .catch((err: unknown) => {
        if (signal.aborted) return;
        if (err instanceof AccountMismatchError) {
          setLoad({ status: "loading" });
          setRetrying(false);
          return;
        }
        setLoad({ status: "error", reason: err instanceof ApiError && err.status >= 400 && err.status < 500 ? err.message : null });
        setRetrying(false);
      });
    return () => controller.abort();
  }, [getToken, attempt, enabled]);
  function retry() {
    setRetrying(true);
    setAttempt((n) => n + 1);
  }
  return { load, retry, retrying };
}

/**
 * The organiser dashboard's Overview (/dashboard; docs/design/organiser-dashboard.md, over Latte's FINAL frames
 * 807:11407, 807:11605 for a new organiser and 807:11744 for an error).
 *
 * - An organiser with events: "Welcome back, {name}!" and today's date; the banner for the event selling now;
 *   this week's tickets, page views and new followers; the next two events as cards with their sales and
 *   "Manage →"; and the drafts bar.
 * - A new organiser (no event in any stage): "Welcome to Sheltüh, {name}" and a line ("Wed 25 Nov · Let's
 *   get your first event live"), then the same page with nothing in it yet: zeros on the cards, and the grey
 *   "No events yet" block.
 * - A new organiser also gets the get-set-up steps card under the heading (GetStarted: profile, an event, payouts),
 *   from what's on record only. The frame with events (807:11407) has no steps card, so it's for new organisers only.
 * - Just joined (`?welcome=organiser`): an organiser with events gets "Welcome, {name}!" and the welcome notice
 *   (JoinedWelcome), which takes focus. A new organiser's heading already welcomes them and the steps say the rest, so
 *   there's no notice: focus goes to the heading instead. Neither while the numbers load.
 * - Loading: grey skeleton blocks where the page will be (no spinner) and "Loading your dashboard…".
 * - Error: the heading stays, a card saying it couldn't load with Try again, and grey blocks under it.
 *
 * Everything is the organiser's own, from the API (no buyer data; followers a count only).
 */
export default function OverviewContent() {
  // One account's from start to finish: the dashboard's frame stays mounted across a sign-out and a
  // switch of accounts (OrganiserShell), so the page starts again for the next account rather than
  // keep the last one's numbers (or its request) on screen.
  const auth = useAuth();
  return <AccountOverview key={accountKey(auth) ?? ""} />;
}

function AccountOverview() {
  // The numbers are asked for alongside the organiser's record rather than after it, for an account
  // that's an approved organiser as far as the page knows (its record, or while that loads, this
  // browser's hint: lib/organiser-nav.ts isKnownOrganiser). The API checks it either way (403 for
  // anyone else), and the gate shows the numbers only to an approved organiser.
  const auth = useAuth();
  const record = useOrganiser();
  const signedIn = auth.configured && auth.status === "signed-in";
  const hinted = useFramedHint(signedIn ? auth.userId : undefined);
  const overview = useOverview(isKnownOrganiser({ signedIn, record, hinted }));
  return (
    <OrganiserGate title="Overview" signInText="Sign in to see your dashboard.">
      {(organiser) => <Overview organiser={organiser} overview={overview} />}
    </OrganiserGate>
  );
}

function Overview({ organiser, overview }: { organiser: OrganiserRecord; overview: OverviewLoad }) {
  const welcome = useJoinedWelcome();
  const { load, retry, retrying } = overview;
  const now = useToday();
  const data = load.status === "ready" ? load.data : null;
  const headingRef = useRef<HTMLHeadingElement>(null);
  // After Try again loads the page, focus goes to its heading (Try again itself is gone). In the same
  // commit that removes Try again, so focus is never left on the body.
  const focusOnLoad = useRef(false);
  useLayoutEffect(() => {
    if (load.status !== "ready" || !focusOnLoad.current) return;
    focusOnLoad.current = false;
    headingRef.current?.focus();
  }, [load.status]);
  function tryAgain() {
    focusOnLoad.current = true;
    retry();
  }

  const name = organiser.displayName;
  const isNew = data !== null && !data.hasEvents;

  // Just joined as a new organiser: the heading ("Welcome to Sheltüh") and the steps already welcome them, so there's
  // no notice repeating it; arriving puts focus on the heading instead. Until the numbers say which it is, neither.
  const arrivalFocused = useRef(false);
  useLayoutEffect(() => {
    if (!welcome || !isNew || arrivalFocused.current) return;
    arrivalFocused.current = true;
    headingRef.current?.focus();
  }, [welcome, isNew]);

  return (
    <div data-overview="" className="@container flex flex-col gap-5 md:gap-6">
      {load.status === "loading" ? (
        <>
          <h1 ref={headingRef} tabIndex={-1} className="sr-only">
            Overview
          </h1>
          <OverviewSkeleton />
        </>
      ) : (
        <div className="flex flex-col gap-1">
          <h1 ref={headingRef} tabIndex={-1} className="dash-greeting break-words focus:outline-none!">
            {isNew ? `Welcome to Sheltüh, ${name}` : `${welcome ? "Welcome" : "Welcome back"}, ${name}!`}
          </h1>
          <p data-overview-date="" className="dash-body-s text-muted md:text-base">
            {isNew ? `${formatEventDateShort(now.toISOString())} · Let’s get your first event live` : formatLongWeekdayDate(now)}
          </p>
        </div>
      )}
      {welcome && data !== null && !isNew && <JoinedWelcome name={name} />}
      {/* No profile picture (logo): needed for their next publish. Under the heading once the page has loaded. */}
      {load.status === "error" && (
        <>
          <OverviewError reason={load.reason} onRetry={tryAgain} retrying={retrying} />
          <OverviewBlocks className="bg-surface/50" />
        </>
      )}
      {data && (
        <>
          {isNew && <GetStarted organiser={organiser} hasEvents={data.hasEvents} />}
          {data.overview.highlight && <HighlightBanner event={data.overview.highlight} now={now} />}
          <OverviewStats week={data.overview.thisWeek} />
          <UpcomingEvents events={data.overview.upcoming} now={now} hasEvents={data.hasEvents} />
          <DraftsBar count={data.overview.draftsCount} href={DRAFTS_HREF} />
        </>
      )}
    </div>
  );
}

/** Grey blocks (radius 16) where the stat cards and Upcoming events' two cards will be, each about its card's height. */
function OverviewBlocks({ className }: { className: string }) {
  const block = `rounded-card ${className}`;
  return (
    <div aria-hidden="true" className="flex flex-col gap-5 md:gap-6">
      <div className={STAT_GRID}>
        <div className={`h-22 ${block}`} />
        <div className={`h-22 ${block}`} />
        <div className={`h-22 ${block}`} />
      </div>
      <div className="flex flex-col gap-3">
        <div className={`h-6 w-40 max-w-full ${block}`} />
        <div className={EVENT_CARD_GRID}>
          <div className={`h-27 ${block}`} />
          <div className={`h-27 ${block}`} />
        </div>
      </div>
    </div>
  );
}

/**
 * The Overview while it loads ("skeleton, no spinner"): grey blocks where the greeting, its date, the stat cards and
 * the event cards will be, then "Loading your dashboard…" (said once, as a status). The blocks pulse unless reduced
 * motion is asked for.
 */
function OverviewSkeleton() {
  const block = "bg-surface motion-safe:animate-pulse";
  return (
    <div data-overview-loading="" className="flex flex-col gap-5 md:gap-6">
      <div aria-hidden="true" className="flex flex-col gap-1">
        <div className={`h-7 w-70 max-w-full rounded-control md:h-8 ${block}`} />
        <div className={`h-5 w-40 max-w-full rounded-control ${block}`} />
      </div>
      <OverviewBlocks className={block} />
      <p role="status" className="dash-body-s text-muted">
        Loading your dashboard…
      </p>
    </div>
  );
}

/**
 * The Overview when it couldn't load (Latte's FINAL 807:11744): a card with a 1.5px edge in the text colour, the warning
 * triangle, "We couldn't load your dashboard." and the frame's reassurance, and Try again (busy while it
 * tries) at the right (under the words on a phone).
 */
function OverviewError({ reason, onRetry, retrying }: { reason: string | null; onRetry: () => void; retrying: boolean }) {
  return (
    <div
      data-overview-error=""
      className="border-control flex flex-col gap-3 rounded-card border-foreground bg-card p-4 sm:flex-row sm:items-start"
    >
      <AlertIcon className="size-6 shrink-0 text-foreground" />
      <div role="alert" className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="dash-body-s font-medium break-words text-foreground">We couldn’t load your dashboard.</p>
        <p className="dash-body-s break-words text-muted">
          {/* The frame's words for a network or server fault; a refusal the server explains says its own reason instead. */}
          {reason ? `${reason.trim().replace(/([^.!?])$/, "$1.")} ` : "Check your connection and try again. "}
          Your events, tickets and payouts are safe.
        </p>
      </div>
      <Button variant="signal" size="sm" onClick={onRetry} busy={retrying} className="w-32 shrink-0 self-start px-4">
        Try again
      </Button>
    </div>
  );
}

/**
 * "Upcoming events" (Heading/H3) and the next two live or sold-out events as the Events tab's cards, side by side
 * where there's room (with "All events →" beside the heading on a phone). With none, the compact grey empty block:
 * "No events yet" for a new organiser, or "No upcoming events" with Create event.
 */
function UpcomingEvents({ events, now, hasEvents }: { events: OrganiserOverview["upcoming"]; now: Date; hasEvents: boolean }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={titleId} className="dash-h3 wrap-anywhere">
          Upcoming events
        </h2>
        {events.length > 0 && (
          <Link
            href={EVENTS_HREF}
            data-all-events=""
            className="dash-body-s inline-flex min-h-6 items-center gap-1 font-medium underline underline-offset-2 hover:decoration-2 sm:hidden pointer-coarse:min-h-11"
          >
            All events<span aria-hidden="true">→</span>
          </Link>
        )}
      </div>
      {events.length > 0 ? (
        <ul className={EVENT_CARD_GRID}>
          {events.map((event) => (
            <li key={event.eventId} className="flex min-w-0">
              <OrgEventCard event={event} now={now} />
            </li>
          ))}
        </ul>
      ) : hasEvents ? (
        <DashEmptyState
          name="upcoming"
          compact
          icon={TicketIcon}
          title="No upcoming events"
          action={
            <ButtonLink href={NEW_EVENT_HREF} variant="signal" size="sm" className="dash-body-s max-w-full px-5 text-center font-medium">
              Create event
            </ButtonLink>
          }
        >
          {EMPTY_UPCOMING}
        </DashEmptyState>
      ) : (
        <DashEmptyState name="upcoming" compact icon={TicketIcon} title="No events yet">
          {EMPTY_UPCOMING}
        </DashEmptyState>
      )}
    </section>
  );
}
