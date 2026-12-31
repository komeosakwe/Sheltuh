"use client";

import { useCallback, useEffect, useState } from "react";
import EventRow from "@/components/events/EventRow";
import RowLoadError from "@/components/events/RowLoadError";
import { listPublicEvents } from "@/lib/api/public-events";
import { categoryLabel } from "@/lib/event-card";
import { categoryFillsMore, moreRow, nearbyRow, similarForPage, type SimilarRead } from "@/lib/event-page-related";
import { categoryPagePath } from "@/lib/listing-pages";
import { adaptPublicEvent } from "@/lib/live/adapt";
import { EVENT_ROW_MAX, similarNearby } from "@/lib/similar-events";
import type { SheltuhEvent } from "@/lib/types";

/** How many upcoming events of the category are read a page to find the nearby ones (the API's page maximum). */
const CANDIDATES = 50;
/** At most this many pages a visit (each CDN-cacheable): the row is found without reading a whole national category. */
export const SIMILAR_MAX_PAGES = 4;

type Row = Pick<SimilarRead, "kind" | "events">;
type Load = { status: "loading" } | { status: "error" } | ({ status: "ready" } & Row);

/**
 * The row's events. Live: the public list has no location filter (lib/api/public-events.ts), so distance is worked
 * out here, from the category's upcoming events, soonest first, a page at a time: on to the next page only while
 * the row isn't full (a later page's events start later, so they'd never replace one already found), up to
 * SIMILAR_MAX_PAGES. With none near, "More events" (lib/similar-events.ts moreEvents): the category's others, topped
 * up from one page of every upcoming event when they don't fill the row. In the demo, the samples.
 */
async function loadSimilar(event: SheltuhEvent, demo: boolean, now: Date): Promise<Row> {
  if (demo) {
    const { getUpcomingEvents } = await import("@/lib/data");
    return similarForPage(event, await getUpcomingEvents(), now);
  }
  const candidates: SheltuhEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < SIMILAR_MAX_PAGES; page++) {
    const result = await listPublicEvents({ category: event.category, upcoming: true, limit: CANDIDATES, cursor });
    candidates.push(...result.items.map(adaptPublicEvent));
    cursor = result.nextCursor;
    if (!cursor || similarNearby(event, candidates, now).length >= EVENT_ROW_MAX) break;
  }
  const near = nearbyRow(event, candidates, false, now);
  if (near) return near;
  // The browser's read is the last word: nothing reads on after it.
  if (categoryFillsMore(event, candidates, now)) return moreRow(event, candidates, now, true);
  const others = await listPublicEvents({ upcoming: true, limit: CANDIDATES });
  return moreRow(event, [...candidates, ...others.items.map(adaptPublicEvent)], now, true);
}

/**
 * "Similar nearby" under the event's details (the audit's fix): upcoming events in the same category within
 * 25 km (lib/similar-events.ts), with "See all" to that category's Australia page (/live-music). When none is near,
 * "More events" instead (SEO audit M4: the page always leads to other events when there are any), its "See all"
 * the category's page when every card is in it, else /events.
 *
 * With `initial` (the page's server render found them: app/events/[slug]/page.tsx) they're in the HTML, and read
 * again in the browser only when that read wasn't the whole answer (`complete`), its cards staying up meanwhile
 * (and if that read fails); its answer then replaces them (a server "More events" becomes "Similar nearby" when a
 * later page has a near event). Otherwise read after the first paint; nothing while it loads or when there are none; a
 * failed read says so, with Try again. Never in the editor's preview. `now`: the page's clock for the cards.
 */
export default function SimilarNearby({
  event,
  demo,
  initial,
  now,
}: {
  event: SheltuhEvent;
  demo: boolean;
  initial?: SimilarRead;
  now?: Date;
}) {
  const [attempt, setAttempt] = useState(0);
  const key = `${event.id}|${demo}|${attempt}`;
  const [result, setResult] = useState<{ key: string; load: Load } | null>(() =>
    initial?.complete ? { key, load: { status: "ready", kind: initial.kind, events: initial.events } } : null,
  );
  const settled = result?.key === key;
  // The server's first find, when it has any: up while the rest is read (a `nearby` row only ever gains cards, since
  // later pages start later; a `more` row gives way to a near one found there), and kept if that read fails, since
  // there are events to show.
  const serverRow: Row | null = initial && attempt === 0 && initial.events.length > 0 ? initial : null;

  useEffect(() => {
    if (settled) return;
    let cancelled = false;
    loadSimilar(event, demo, new Date()).then(
      (row) => {
        if (!cancelled) setResult({ key, load: { status: "ready", kind: row.kind, events: row.events } });
      },
      () => {
        if (cancelled) return;
        setResult({ key, load: serverRow ? { status: "ready", kind: serverRow.kind, events: serverRow.events } : { status: "error" } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, settled, serverRow, event, demo]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // Try again keeps the error (and its button, with focus) on screen until the new read settles.
  const retrying = result !== null && result.key !== key && result.load.status === "error";
  const load: Load =
    result && (result.key === key || retrying)
      ? result.load
      : serverRow
        ? { status: "ready", kind: serverRow.kind, events: serverRow.events }
        : { status: "loading" };

  const category = categoryLabel(event);
  const categoryPage = categoryPagePath(event.category);
  // A retired category (workshop, theatre) has no page of its own: its "See all" is the whole list.
  const categorySeeAll = categoryPage ? { href: categoryPage, srLabel: `in ${category}` } : { href: "/events", srLabel: "events" };
  const nearbyNote = event.suburb.trim() ? `${category} · near ${event.suburb.trim()}` : category;
  if (load.status === "error") {
    return (
      <EventRow id="similar-nearby" title="Similar nearby" note={nearbyNote}>
        <RowLoadError onRetry={retry} retrying={retrying} />
      </EventRow>
    );
  }
  if (load.status !== "ready" || load.events.length === 0) return null;
  if (load.kind === "more") {
    const allInCategory = load.events.every((other) => other.category === event.category);
    return (
      <EventRow
        id="more-events"
        title="More events"
        seeAll={allInCategory ? categorySeeAll : { href: "/events", srLabel: "events" }}
        events={load.events}
        now={now}
      />
    );
  }
  return <EventRow id="similar-nearby" title="Similar nearby" note={nearbyNote} seeAll={categorySeeAll} events={load.events} now={now} />;
}
