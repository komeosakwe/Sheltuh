"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { adminListEvents } from "@/lib/api/admin";
import { getTrendingEvents, type TrendingEvent } from "@/lib/api/trending";
import type { AdminEventRecord } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatEventWhen } from "@/lib/format";
import { useStatusParam } from "./admin-list-url";
import {
  AdminChip,
  AdminChips,
  AdminEmpty,
  AdminSearch,
  AdminSectionHead,
  adminButtonClass,
  adminCardClass,
  adminFieldButtonClass,
  T,
} from "./admin-ui";
import { actionErrorText } from "./OrganiserItem";
import { TRENDING_PANEL_ID } from "./TrendingPanel";

type View = "boosted" | "kept-out" | "ranked";

const VIEWS: { value: View; label: string; heading: string }[] = [
  { value: "boosted", label: "Boosted", heading: "Boosted events" },
  { value: "kept-out", label: "Kept out", heading: "Kept out of Trending" },
  { value: "ranked", label: "Ranked now", heading: "Ranked now" },
];

/** How many pages of published events (50 each) are read to find the curated ones. */
const CURATED_PAGE_LIMIT = 10;
const SEARCH_ID = "trending-search";
const SEARCH_MAX = 100;

type Load<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; value: T };
type Curated = { items: AdminEventRecord[]; complete: boolean };
type Results = { items: AdminEventRecord[]; more: boolean };

/** Why it's trending, as the home page says it. */
export function trendingReason(item: TrendingEvent): string {
  if (item.label === "going" && item.goingCount) return `${item.goingCount.toLocaleString("en-AU")} going`;
  if (item.label === "just-announced") return "Just announced";
  return "Popular";
}

/** An event's curation in words: "Kept out", "Boosted ×1.5", "Lowered ×0.5", or null when never curated. */
export function curationWords(event: AdminEventRecord): string | null {
  if (event.curation.excluded) return "Kept out";
  if (event.curation.boost > 1) return `Boosted ×${event.curation.boost}`;
  if (event.curation.boost < 1) return `Lowered ×${event.curation.boost}`;
  return null;
}

function curateHref(eventId: string) {
  return `/admin/events/${encodeURIComponent(eventId)}/edit#${TRENDING_PANEL_ID}`;
}

/**
 * /admin/trending: what shows in Trending on Discover. Boosted and Kept out
 * list the upcoming published events an admin curated, read from the events
 * list (which carries each event's curation; at most CURATED_PAGE_LIMIT
 * pages, past which the count reads "+"). Ranked now is the public list as
 * the home page shows it (GET /api/events/trending, cached for a few
 * minutes), best first. The search finds any upcoming published event to
 * curate. Each links to the event's Trending panel on its admin edit page.
 * The view is kept in `?status=`, so the page renders this inside Suspense.
 */
export default function AdminTrendingList() {
  const auth = useAuth();
  const getToken = auth.getAccessToken;
  const [view, setView] = useStatusParam<View>("/admin/trending", VIEWS, "boosted");
  const [attempt, setAttempt] = useState(0);
  const [ranked, setRanked] = useState<{ attempt: number; state: Load<TrendingEvent[]> } | null>(null);
  const [curated, setCurated] = useState<{ attempt: number; state: Load<Curated> } | null>(null);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ q: string; state: Load<Results> } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getTrendingEvents().then(
      (response) => {
        if (!cancelled) setRanked({ attempt, state: { status: "ready", value: response.items } });
      },
      (err: unknown) => {
        if (!cancelled) {
          setRanked({ attempt, state: { status: "error", message: actionErrorText(err, "Couldn’t load Trending. Try again.") } });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(() => {
    let cancelled = false;
    (async (): Promise<Curated> => {
      const items: AdminEventRecord[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = await adminListEvents({ status: "published", upcoming: true, limit: 50, cursor }, getToken);
        items.push(...page.items.filter((e) => e.curation.excluded || e.curation.boost > 1));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor && pages < CURATED_PAGE_LIMIT && !cancelled);
      return { items, complete: !cursor };
    })().then(
      (value) => {
        if (!cancelled) setCurated({ attempt, state: { status: "ready", value } });
      },
      (err: unknown) => {
        if (!cancelled) {
          setCurated({
            attempt,
            state: { status: "error", message: actionErrorText(err, "Couldn’t load curated events. Try again.") },
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, getToken]);

  useEffect(() => {
    if (!q) return;
    let cancelled = false;
    adminListEvents({ status: "published", upcoming: true, q, limit: 20 }, getToken).then(
      (page) => {
        if (!cancelled) setResults({ q, state: { status: "ready", value: { items: page.items, more: Boolean(page.nextCursor) } } });
      },
      (err: unknown) => {
        if (!cancelled) setResults({ q, state: { status: "error", message: actionErrorText(err, "Couldn’t search events. Try again.") } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [q, getToken]);

  const rankedState: Load<TrendingEvent[]> = ranked?.attempt === attempt ? ranked.state : { status: "loading" };
  const curatedState: Load<Curated> = curated?.attempt === attempt ? curated.state : { status: "loading" };
  const resultsState: Load<Results> = results?.q === q ? results.state : { status: "loading" };

  const curatedItems = curatedState.status === "ready" ? curatedState.value.items : null;
  const lists: Record<Exclude<View, "ranked">, AdminEventRecord[] | null> = {
    boosted: curatedItems && curatedItems.filter((e) => !e.curation.excluded),
    "kept-out": curatedItems && curatedItems.filter((e) => e.curation.excluded),
  };
  const curatedMore = curatedState.status === "ready" && !curatedState.value.complete;

  function countFor(v: View): number | null {
    if (v === "ranked") return rankedState.status === "ready" ? rankedState.value.length : null;
    // A chip shows only a full count: past CURATED_PAGE_LIMIT pages the list may be missing some.
    return curatedMore ? null : (lists[v]?.length ?? null);
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQ(typed.trim().slice(0, SEARCH_MAX));
  }

  const current = VIEWS.find((v) => v.value === view) ?? VIEWS[0];
  const shownState = view === "ranked" ? rankedState : curatedState;
  const curatedList = view === "ranked" ? null : lists[view];

  return (
    <div className="flex flex-col gap-8 md:gap-10">
      <AdminChips label="Show Trending">
        {VIEWS.map((v) => (
          <AdminChip key={v.value} pressed={view === v.value} count={countFor(v.value)} onClick={() => setView(v.value)}>
            {v.label}
          </AdminChip>
        ))}
      </AdminChips>

      <AdminSearch
        formLabel="Events to curate"
        inputId={SEARCH_ID}
        label="Search an event to boost or keep out"
        value={typed}
        onChange={setTyped}
        onSubmit={search}
        maxLength={SEARCH_MAX}
        trailing={
          q ? (
            <button
              type="button"
              className={adminFieldButtonClass}
              onClick={() => {
                setTyped("");
                setQ("");
              }}
            >
              Clear search
            </button>
          ) : null
        }
      />

      {q && (
        <section
          aria-labelledby="trending-results-heading"
          aria-busy={resultsState.status === "loading" ? true : undefined}
          className="flex flex-col gap-4"
        >
          <AdminSectionHead
            id="trending-results-heading"
            title={`Matching “${q}”`}
            count={resultsState.status === "ready" ? resultsState.value.items.length : null}
            more={resultsState.status === "ready" && resultsState.value.more}
          />
          {resultsState.status === "loading" && <LoadingState text="Searching…" />}
          {resultsState.status === "error" && (
            <Notice tone="danger" role="alert">
              {resultsState.message}
            </Notice>
          )}
          {resultsState.status === "ready" && resultsState.value.items.length === 0 && (
            <AdminEmpty title="No events found">Only upcoming published events can be boosted or kept out.</AdminEmpty>
          )}
          {resultsState.status === "ready" && resultsState.value.items.length > 0 && (
            <ul className="flex flex-col gap-4">
              {resultsState.value.items.map((event) => (
                <CuratedRow key={event.eventId} event={event} />
              ))}
            </ul>
          )}
        </section>
      )}

      <section
        aria-labelledby="trending-list-heading"
        aria-busy={shownState.status === "loading" ? true : undefined}
        className="flex flex-col gap-4"
      >
        <AdminSectionHead
          id="trending-list-heading"
          title={current.heading}
          count={view === "ranked" ? countFor("ranked") : (curatedList?.length ?? null)}
          more={view !== "ranked" && curatedMore}
        />

        {shownState.status === "loading" && <LoadingState text="Loading…" />}
        {shownState.status === "error" && (
          <div className="flex flex-col items-start gap-3">
            <Notice tone="danger" role="alert">
              {shownState.message}
            </Notice>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}

        {view === "ranked" && rankedState.status === "ready" && rankedState.value.length === 0 && (
          <AdminEmpty title="Trending is hidden right now">Fewer than 3 events qualify.</AdminEmpty>
        )}
        {view === "ranked" && rankedState.status === "ready" && rankedState.value.length > 0 && (
          <ol className="flex flex-col gap-4">
            {rankedState.value.map((item, index) => (
              <li
                key={item.event.eventId}
                className={`${adminCardClass} flex flex-wrap items-center justify-between gap-4 p-4 md:p-6`}
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <p className={`break-words ${T.h4}`}>
                    <span className="mr-2 text-muted tabular-nums">{index + 1}.</span>
                    {item.event.title}
                  </p>
                  <p className={`${T.monoS} text-muted`}>
                    {item.event.organiserName} ·{" "}
                    {formatEventWhen(item.event.startsAt, item.event.endsAt, item.event.timeZone, item.event.state)} ·{" "}
                    {trendingReason(item)}
                  </p>
                </div>
                <Link
                  href={curateHref(item.event.eventId)}
                  aria-label={`Curate ${item.event.title}`}
                  className={adminButtonClass("outline")}
                >
                  Curate
                </Link>
              </li>
            ))}
          </ol>
        )}

        {curatedList && curatedList.length === 0 && (
          <AdminEmpty title={view === "boosted" ? "Nothing boosted" : "Nothing kept out"}>
            Search for an event above to boost it or keep it out.
          </AdminEmpty>
        )}
        {curatedList && curatedList.length > 0 && (
          <ul className="flex flex-col gap-4">
            {curatedList.map((event) => (
              <CuratedRow key={event.eventId} event={event} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function CuratedRow({ event }: { event: AdminEventRecord }) {
  const detail = curationWords(event);
  return (
    <li className={`${adminCardClass} flex flex-wrap items-center justify-between gap-4 p-4 md:p-6`}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className={`break-words ${T.h4}`}>{event.title}</p>
        <p className={`${T.monoS} text-muted`}>
          {event.organiserName} · {formatEventWhen(event.startsAt, event.endsAt, event.timeZone, event.state)}
          {detail && <> · {detail}</>}
        </p>
      </div>
      <Link href={curateHref(event.eventId)} aria-label={`Curate ${event.title}`} className={adminButtonClass("outline")}>
        Curate
      </Link>
    </li>
  );
}
