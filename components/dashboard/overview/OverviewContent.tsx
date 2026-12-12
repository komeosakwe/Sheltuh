"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import JoinedWelcome, { useJoinedWelcome } from "@/components/dashboard/JoinedWelcome";
import OrganiserGate from "@/components/dashboard/OrganiserGate";
import OrgEventCard from "@/components/dashboard/OrgEventCard";
import { DashButton, DashButtonLink } from "@/components/dashboard/ui/DashButton";
import { TicketIcon } from "@/components/dashboard/ui/icons";
import { useToday } from "@/components/dashboard/useToday";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { getOrganiserOverview } from "@/lib/api/organiser-summary";
import type { OrganiserOverview, OrganiserRecord } from "@/lib/api/types";
import { accountKey } from "@/lib/auth/account";
import { AccountMismatchError, useAuth } from "@/lib/auth/AuthContext";
import { useAccountToken } from "@/lib/auth/useAccountToken";
import { useOrganiser } from "@/lib/auth/useOrganiser";
import { useFramedHint } from "@/lib/organiser-frame-hint";
import { isKnownOrganiser, NEW_EVENT_HREF } from "@/lib/organiser-nav";
import { formatEventDateShort, formatLongWeekdayDate } from "@/lib/format";
import { isNewOrganiserOverview } from "@/lib/organiser-dashboard";
import DraftsBar from "./DraftsBar";
import GetStarted from "./GetStarted";
import HighlightBanner from "./HighlightBanner";
import OverviewStats from "./OverviewStats";

/** The Events tab, showing the drafts. */
export const DRAFTS_HREF = "/dashboard/events?filter=drafts";

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: OrganiserOverview };

type OverviewLoad = ReturnType<typeof useOverview>;

/**
 * The Overview's numbers (GET /api/organisers/me/overview) once `enabled`, again on `retry`. While a
 * retry runs the error stays (its Try again busy, so focus isn't lost with it); `retrying` says so.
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
    getOrganiserOverview(getToken, { signal: controller.signal })
      .then((data) => {
        setLoad({ status: "ready", data });
        setRetrying(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof AccountMismatchError) {
          setLoad({ status: "loading" });
          setRetrying(false);
          return;
        }
        setLoad({ status: "error", message: err instanceof Error ? err.message : "Something went wrong." });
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
 * The organiser dashboard's Overview (/dashboard; Latte's FINAL frames 807:11407 and, for a new
 * organiser, 807:11605): "Welcome back, {name}!" and today's date; the banner for the event selling
 * now; this week's tickets, page views and new followers; the next two events as cards with their
 * sales and "Manage →"; and the drafts bar. One column, the panel's full width beside the sidebar
 * (the earlier frame 430:7340's cream Performance column isn't in the FINAL design). Everything is
 * the organiser's own, from the API's Overview (no buyer data; followers a count only). Latte's grey
 * "3" circle by the greeting is left out: nothing it would count is defined.
 *
 * A new organiser (never created an event: isNewOrganiserOverview) gets FINAL 807:11605 instead: "Welcome to Sheltüh,
 * {name}", the date (in mono) and "Let's get your first event live", the three get-started steps (GetStarted), the
 * stat cards, and Upcoming's grey "No events yet" well.
 *
 * Not drawn, and so in the frames' own pieces: loading (the site's loader under the greeting), and an error (what
 * went wrong and Try again). Until the numbers say which Overview it is, the greeting is a neutral "Welcome, {name}"
 * over the date, in the same line style as both Overviews' sublines, so nothing jumps when they arrive.
 *
 * Just joined (`?welcome=organiser`): a returning organiser's Overview says "Welcome" and shows the welcome notice
 * (JoinedWelcome), which takes focus. A new organiser's heading already welcomes them and the steps say the rest, so
 * there's no notice: focus goes to the heading instead.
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

  const isNew = data !== null && isNewOrganiserOverview(data);

  // Just joined as a new organiser: no notice (the heading welcomes them), so arriving puts focus on the heading.
  const arrivalFocused = useRef(false);
  useLayoutEffect(() => {
    if (!welcome || !isNew || arrivalFocused.current) return;
    arrivalFocused.current = true;
    headingRef.current?.focus();
  }, [welcome, isNew]);

  const name = organiser.displayName;
  const heading =
    data === null ? `Welcome, ${name}` : isNew ? `Welcome to Sheltüh, ${name}` : `${welcome ? "Welcome" : "Welcome back"}, ${name}!`;

  return (
    <div data-overview="" data-new-organiser={isNew ? "" : undefined} className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 ref={headingRef} tabIndex={-1} className="heading-dash break-words focus:outline-none!">
          {heading}
        </h1>
        <p data-overview-subline="" className="body-m break-words text-muted">
          {isNew ? (
            <>
              <span className="font-mono">{formatEventDateShort(now.toISOString())}</span> · Let’s get your first event live
            </>
          ) : (
            formatLongWeekdayDate(now)
          )}
        </p>
      </div>
      {welcome && data !== null && !isNew && <JoinedWelcome name={name} />}
      {load.status === "loading" && <LoadingState text="Loading your overview…" />}
      {load.status === "error" && (
        <div data-overview-error="" className="flex flex-col items-start gap-4 rounded-card border border-surface-border p-6">
          <div role="alert" className="flex flex-col gap-1">
            <p className="label-button">Your overview couldn’t load.</p>
            <p className="body-s text-muted">{load.message}</p>
          </div>
          <DashButton variant="outline" onClick={tryAgain} busy={retrying} className="pointer-coarse:min-h-11">
            Try again
          </DashButton>
        </div>
      )}
      {data && (
        <>
          {isNew && <GetStarted organiser={organiser} />}
          {data.highlight && <HighlightBanner event={data.highlight} now={now} />}
          <OverviewStats week={data.thisWeek} />
          <UpcomingEvents events={data.upcoming} now={now} isNew={isNew} />
          <DraftsBar count={data.draftsCount} href={DRAFTS_HREF} />
        </>
      )}
    </div>
  );
}

/**
 * "Upcoming events" (Heading/H3) and the next two live or sold-out events as event cards, two
 * across from 640px. With none, a grey well (FINAL 807:11605): a ticket in a white disc and what
 * will show here. A new organiser's says "No events yet" (Create event is in their steps above);
 * anyone else's "No upcoming events", with Create event.
 */
function UpcomingEvents({ events, now, isNew }: { events: OrganiserOverview["upcoming"]; now: Date; isNew: boolean }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-8">
      <h2 id={titleId} className="heading-dash-section wrap-anywhere">
        Upcoming events
      </h2>
      {events.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {events.map((event) => (
            <li key={event.eventId} className="flex min-w-0">
              <OrgEventCard event={event} now={now} />
            </li>
          ))}
        </ul>
      ) : (
        <div data-upcoming-empty="" className="flex flex-col items-center gap-2 rounded-card bg-surface px-6 py-10 text-center">
          <span aria-hidden="true" className="mb-2 flex size-12 items-center justify-center rounded-full bg-card text-foreground">
            <TicketIcon className="size-5" />
          </span>
          <p className="label-button break-words">{isNew ? "No events yet" : "No upcoming events"}</p>
          <p className="body-s break-words text-muted">
            {isNew
              ? "Your events show up here with tickets sold, page views and check-ins."
              : "Your next events show here once they’re live, with their sales."}
          </p>
          {!isNew && (
            <DashButtonLink href={NEW_EVENT_HREF} variant="primary" className="mt-2 pointer-coarse:min-h-11">
              Create event
            </DashButtonLink>
          )}
        </div>
      )}
    </section>
  );
}
