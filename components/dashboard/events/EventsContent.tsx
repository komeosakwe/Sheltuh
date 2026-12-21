"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import OrganiserGate from "@/components/dashboard/OrganiserGate";
import OrgEventCard from "@/components/dashboard/OrgEventCard";
import { DashButton } from "@/components/dashboard/ui/DashButton";
import { DashChip } from "@/components/dashboard/ui/DashChip";
import DashEmptyState from "@/components/dashboard/ui/DashEmptyState";
import { TicketIcon } from "@/components/dashboard/ui/icons";
import { ButtonLink } from "@/components/ui/Button";
import { useToday } from "@/components/dashboard/useToday";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { formatCount } from "@/lib/analytics-format";
import { getOrganiserEventsSummary } from "@/lib/api/organiser-summary";
import type { OrganiserEventCounts, OrganiserEventFilter, OrganiserEventSummary, OrganiserRecord } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { eventsFilterFrom } from "@/lib/organiser-event-card";
import { NEW_EVENT_HREF } from "@/lib/organiser-nav";
import EventCardDetails from "./EventCardDetails";

/**
 * The chips' filters: the API's four and "Needs action" (Latte's FINAL 807:11451), the events Sheltüh has with or
 * sent back: in review, changes needed or taken down. The API has no filter for it, so it's the Drafts filter's
 * events of those stages (they're all in Drafts), counted from the counts' `byStage`.
 */
type EventsChip = OrganiserEventFilter | "needs_action";
const NEEDS_ACTION_STAGES: ReadonlySet<OrganiserEventSummary["stage"]> = new Set(["in_review", "changes_needed", "unpublished"]);

function chipFrom(values: readonly string[]): EventsChip {
  return values[0] === "needs_action" ? "needs_action" : eventsFilterFrom(values);
}

/** The API filter a chip's events come from. */
function apiFilter(chip: EventsChip): OrganiserEventFilter {
  return chip === "needs_action" ? "drafts" : chip;
}

/** The chip's events in an API page (all of them, but for Needs action). */
function itemsFor(chip: EventsChip, items: OrganiserEventSummary[]): OrganiserEventSummary[] {
  return chip === "needs_action" ? items.filter((item) => NEEDS_ACTION_STAGES.has(item.stage)) : items;
}

/**
 * A page of the chip's events. Needs action is filtered here from the drafts list, so a page of
 * ordinary drafts would come back empty while later pages hold events that need action: keep
 * reading until a page has one, or the list ends.
 */
async function fetchChipPage(
  getToken: Parameters<typeof getOrganiserEventsSummary>[0],
  chip: EventsChip,
  options: { cursor?: string; signal?: AbortSignal } = {},
): Promise<{ items: OrganiserEventSummary[]; nextCursor?: string; counts: OrganiserEventCounts }> {
  let page = await getOrganiserEventsSummary(getToken, { filter: apiFilter(chip), ...options });
  let items = itemsFor(chip, page.items);
  while (items.length === 0 && page.nextCursor) {
    page = await getOrganiserEventsSummary(getToken, { filter: apiFilter(chip), cursor: page.nextCursor, signal: options.signal });
    items = itemsFor(chip, page.items);
  }
  return { items, nextCursor: page.nextCursor, counts: page.counts };
}

function countFor(chip: EventsChip, counts: OrganiserEventCounts): number {
  if (chip !== "needs_action") return counts[chip];
  return counts.byStage.in_review + counts.byStage.changes_needed + counts.byStage.unpublished;
}

/** What a filter's events are called: "6 events", "3 live events", "2 drafts", "1 past event". */
function eventsWord(filter: EventsChip, n: number): string {
  const one = n === 1;
  switch (filter) {
    case "needs_action":
      return one ? "event that needs action" : "events that need action";
    case "all":
      return one ? "event" : "events";
    case "live":
      return one ? "live event" : "live events";
    case "drafts":
      return one ? "draft" : "drafts";
    case "past":
      return one ? "past event" : "past events";
  }
}

/** The chips, in the frame's order, with their words. */
const FILTERS: { filter: EventsChip; label: string; empty: string }[] = [
  { filter: "all", label: "All", empty: "No events yet" },
  { filter: "needs_action", label: "Needs action", empty: "Nothing needs your action." },
  { filter: "live", label: "Live", empty: "No live events right now." },
  { filter: "drafts", label: "Drafts", empty: "No drafts." },
  { filter: "past", label: "Past", empty: "No past events yet." },
];

/** A page of the filter it was asked for (so a page for another filter is never shown as this one's). */
type Load =
  | { status: "loading" }
  | { status: "error"; filter: EventsChip; message: string }
  | { status: "ready"; filter: EventsChip; items: OrganiserEventSummary[]; nextCursor?: string; counts: OrganiserEventCounts };

/** The address bar says which filter is showing (`?filter=drafts`; none for All), so a reload or a link keeps it. */
function showFilterInAddress(filter: EventsChip) {
  const url = new URL(window.location.href);
  if (filter === "all") url.searchParams.delete("filter");
  else url.searchParams.set("filter", filter);
  // null, as Next documents: Next keeps its own state, and then updates useSearchParams to match.
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

/**
 * The organiser dashboard's Events tab (/dashboard/events), as Latte's FINAL 807:11451 draws it: "Your events" and
 * "Drafts, live and past events." with Create event; the filter chips with their counts (All · 6, Needs action · 2,
 * Live · 3, Drafts · 2, Past · 1); and the event cards, three across at a desktop (from col-lg), two from 640px, one
 * on phones. Each card is the FINAL event card: its status pill, date and place, the sales bar, and its foot line
 * with the next step (Manage →, Continue →, View → while in review, Fix and resubmit → with Sheltüh's note when it
 * was sent back). The card has no menu of its own (the frame draws none): the event's other places (Orders,
 * Analytics, QR code) are on its Manage page. A paid draft while payouts aren't set up adds its payouts line.
 *
 * The address is the filter's source (`?filter=`, read with useSearchParams): a chip writes it, and any other way
 * of changing it (the nav's Events link back to All, the browser's back) shows what it says.
 *
 * No events at all is FINAL 807:11661: no chips, and the grey "Create your first event" block. Not drawn, in the
 * same pieces: loading, an error with Try again (it stays, busy, while it loads, then focus goes to the heading), an
 * empty filter, and more than a page (Load more: focus goes to the first new card, and "Showing 20 of 45 events" is
 * said).
 */
export default function EventsContent() {
  return (
    <OrganiserGate title="Your events" signInText="Sign in to see your events.">
      {(organiser) => <Events organiser={organiser} />}
    </OrganiserGate>
  );
}

function Events({ organiser }: { organiser: OrganiserRecord }) {
  const auth = useAuth();
  const getToken = auth.getAccessToken;
  const params = useSearchParams();
  const filter = chipFrom(params.getAll("filter"));
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [counts, setCounts] = useState<OrganiserEventCounts | null>(null);
  const [more, setMore] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });
  const now = useToday();
  /** What the status line says: nothing on arrival (the heading says where you are), then after a chip or Load more. */
  const [said, setSaid] = useState<"none" | "chose" | "more">("none");
  /** After Load more: the first new card, whose link takes focus once it's there. */
  const [focusCard, setFocusCard] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusTitleOnLoad = useRef(false);
  // The newest request: a page that lands after the filter changed again is dropped.
  const requestRef = useRef(0);

  useEffect(() => {
    const request = ++requestRef.current;
    const controller = new AbortController();
    fetchChipPage(getToken, filter, { signal: controller.signal })
      .then((page) => {
        if (request !== requestRef.current) return;
        setLoad({ status: "ready", filter, items: page.items, nextCursor: page.nextCursor, counts: page.counts });
        setCounts(page.counts);
        setMore({ loading: false, error: null });
        setRetrying(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || request !== requestRef.current) return;
        setLoad({ status: "error", filter, message: err instanceof Error ? err.message : "Something went wrong." });
        setRetrying(false);
      });
    return () => controller.abort();
  }, [getToken, filter, attempt]);

  // The page as it stands for the filter the address shows: the last answer if it's this filter's, else loading.
  const shown: Load = load.status !== "loading" && load.filter !== filter ? { status: "loading" } : load;

  // Focus moves in the same commit that removes Try again or Load more, so it's never left on the body.
  useLayoutEffect(() => {
    if (shown.status !== "ready" || !focusTitleOnLoad.current) return;
    focusTitleOnLoad.current = false;
    titleRef.current?.focus();
  }, [shown.status]);

  useLayoutEffect(() => {
    if (!focusCard) return;
    const link = document.querySelector<HTMLElement>(`[data-org-event-card="${CSS.escape(focusCard)}"] a[data-card-link]`);
    if (!link) return;
    link.focus();
    queueMicrotask(() => setFocusCard(null));
  }, [focusCard, load]);

  function choose(next: EventsChip) {
    if (next === filter) return;
    setSaid("chose");
    showFilterInAddress(next);
  }

  function retry() {
    focusTitleOnLoad.current = true;
    setRetrying(true);
    setAttempt((n) => n + 1);
  }

  function loadMore() {
    if (shown.status !== "ready" || !shown.nextCursor) return;
    const request = requestRef.current;
    const loadedFilter = shown.filter;
    const seen = new Set(shown.items.map((item) => item.eventId));
    setMore({ loading: true, error: null });
    fetchChipPage(getToken, loadedFilter, { cursor: shown.nextCursor })
      .then((page) => {
        if (request !== requestRef.current) return;
        const added = page.items.filter((item) => !seen.has(item.eventId));
        setLoad((current) =>
          current.status !== "ready" || current.filter !== loadedFilter
            ? current
            : { ...current, items: [...current.items, ...added], nextCursor: page.nextCursor, counts: page.counts },
        );
        setCounts(page.counts);
        setMore({ loading: false, error: null });
        setSaid("more");
        setFocusCard(added[0]?.eventId ?? null);
      })
      .catch((err: unknown) => {
        if (request !== requestRef.current) return;
        setMore({ loading: false, error: err instanceof Error ? err.message : "Couldn’t load more events." });
      });
  }

  const payoutsEnabled = organiser.payoutsEnabled === true;
  const chosen = FILTERS.find((item) => item.filter === filter) ?? FILTERS[0];
  const noEventsAtAll = counts !== null && counts.all === 0;
  let status = "";
  if (shown.status === "ready" && !noEventsAtAll && said !== "none") {
    const total = countFor(filter, shown.counts);
    status =
      said === "more"
        ? `Showing ${formatCount(shown.items.length)} of ${formatCount(total)} ${eventsWord(filter, total)}.`
        : `Showing ${formatCount(total)} ${eventsWord(filter, total)}.`;
  }

  return (
    <div data-events-tab="" className="flex flex-col gap-6">
      {/* Latte's FINAL 807:11451 head: "Your events" (Heading/H1) over its line, Create event level with the line's foot. */}
      <div data-account-head="" className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 ref={titleRef} tabIndex={-1} className="dash-h1 break-words focus:outline-none!">
            Your events
          </h1>
          <p className="dash-body-m text-muted">Drafts, live and past events.</p>
        </div>
        <ButtonLink href={NEW_EVENT_HREF} variant="signal" className="dash-tag h-12 max-w-full shrink-0 self-start px-6 text-center sm:self-auto">
          Create event
        </ButtonLink>
      </div>
      {!noEventsAtAll && (
        <div role="group" aria-label="Filter events" className="flex flex-wrap gap-2">
          {FILTERS.map((item) => (
            <DashChip
              key={item.filter}
              pressed={item.filter === filter}
              onClick={() => choose(item.filter)}
              data-events-filter={item.filter}
              className="max-w-full pointer-coarse:min-h-11"
            >
              {/* One span, so the chip's gap doesn't add space around the dot: "All · 6". */}
              <span className="whitespace-normal">
                {item.label}
                {counts && (
                  <>
                    {" "}
                    <span aria-hidden="true">·</span> {formatCount(countFor(item.filter, counts))}
                  </>
                )}
              </span>
            </DashChip>
          ))}
        </div>
      )}
      {/* What the chips or Load more now show, said once it's loaded (the grid changing isn't announced on its own). */}
      <p role="status" className="sr-only">
        {status}
      </p>
      {shown.status === "loading" && <LoadingState text="Loading your events…" />}
      {shown.status === "error" && (
        <div data-events-error="" className="flex flex-col items-start gap-4 rounded-card border border-surface-border p-6">
          <div role="alert" className="flex flex-col gap-1">
            <p className="label-button">Your events couldn’t load.</p>
            <p className="body-s text-muted">{shown.message}</p>
          </div>
          <DashButton variant="outline" onClick={retry} busy={retrying} className="pointer-coarse:min-h-11">
            Try again
          </DashButton>
        </div>
      )}
      {shown.status === "ready" &&
        (noEventsAtAll ? (
          <div data-events-empty="all">
            <DashEmptyState
              name="events"
              icon={TicketIcon}
              title="Create your first event"
              headingLevel={2}
              action={
                <ButtonLink href={NEW_EVENT_HREF} variant="signal" className="dash-label h-12 w-50 max-w-full px-4 text-center">
                  Create event
                </ButtonLink>
              }
            >
              Build the event page, add tickets, then submit it. We review new events within 1 business day.
            </DashEmptyState>
          </div>
        ) : shown.items.length === 0 ? (
          <p data-events-empty={filter} className="dash-body-m rounded-card border border-surface-border p-6 text-muted">
            {chosen.empty}
          </p>
        ) : (
          <>
            <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 col-lg:grid-cols-3">
              {shown.items.map((event) => (
                <li key={event.eventId} className="flex min-w-0">
                  <OrgEventCard
                    event={event}
                    now={now}
                    headingLevel={2}
                    details={<EventCardDetails event={event} payoutsEnabled={payoutsEnabled} />}
                  />
                </li>
              ))}
            </ul>
            {shown.nextCursor && (
              <div className="flex flex-col items-center gap-2">
                <DashButton variant="outline" onClick={loadMore} busy={more.loading} className="pointer-coarse:min-h-11">
                  {more.loading ? "Loading…" : "Load more"}
                </DashButton>
                {more.error && (
                  <p role="alert" className="body-s text-danger error-icon">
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
