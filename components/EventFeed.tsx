"use client";

import { useEffect, useState } from "react";
import EventBrowser from "@/components/EventBrowser";
import FeedLoading from "@/components/FeedLoading";
import { useLoadingProgress } from "@/components/ui/ProgressLoader";
import LiveEventFeed from "@/components/LiveEventFeed";
import { isApiConfigured } from "@/lib/api/client";
import type { CitySlug } from "@/lib/cities";
import { isEventInCity } from "@/lib/city-pages";
import { getEventCategories, getFeedEvents, getUpcomingEvents } from "@/lib/data";
import type { DemoFeedInitial, EventFeedInitial } from "@/lib/event-feed";
import type { CategoryFilter, PricingFilter } from "@/lib/event-filter-params";
import type { Locality } from "@/lib/location";
import type { SheltuhEvent } from "@/lib/types";

interface FeedProps {
  /** Free-text search from /search; both the demo and live feeds honour it. */
  query?: string;
  /**
   * The suburb from /search?near=, found in the suburb table by the page:
   * results in bands by distance from it. Used only in the browser; never
   * sent to the API.
   */
  near?: Locality;
  /** Starting filters (from /events?category=&pricing=). They only seed the filter state. */
  initialCategory?: CategoryFilter;
  initialPricing?: PricingFilter;
  /** A category's Australia page (/art: lib/listing-pages.ts): initialCategory is fixed, with no Category field. */
  categoryFixed?: boolean;
  /** /free: initialPricing is fixed, with no Price field. */
  pricingFixed?: boolean;
  /** An Australia page: upcoming events only, with no recently ended ones after them (and on "Load more"). */
  upcomingOnly?: boolean;
  /**
   * A city page (/melbourne, /melbourne/art: lib/city-pages.ts): only the events in that city, upcoming only (pass
   * upcomingOnly too). Live, the API's `city` filter; demo, the sample events' pins (lib/cities.ts cityAt).
   */
  city?: CitySlug;
  /**
   * The first screen's events as the page's server render read them (/events: app/events/page.tsx; an Australia
   * page: components/events/ListingPage.tsx, read upcoming only too), so
   * they're in the HTML and paint without a loading state. Used only when it's for this mode.
   */
  initial?: EventFeedInitial;
}

/** The demo/sample-data feed — a small fixed list, so no pagination applies here. */
function DemoEventFeed({
  query,
  near,
  initialCategory,
  initialPricing,
  categoryFixed,
  pricingFixed,
  upcomingOnly = false,
  city,
  initial,
}: Omit<FeedProps, "initial"> & { initial?: DemoFeedInitial }) {
  const categories = getEventCategories();
  // The server's copy is the whole sample feed already: nothing left to load.
  const [events, setEvents] = useState<SheltuhEvent[] | null>(initial?.events ?? null);
  const [summary, setSummary] = useState("");
  const progress = useLoadingProgress(events === null);

  const nearMode = near !== undefined;
  const fromServer = initial !== undefined;

  useEffect(() => {
    if (fromServer) return;
    let cancelled = false;
    // Same rule as the live feed (upcoming=1&recent=1): events that haven't ended, then those that ended in the last 2 weeks.
    // Near a suburb (ordered by distance), and on an Australia page, only the upcoming ones, as live.
    // On a city page, only that city's (the server's copy is narrowed the same way: components/events/ListingPage.tsx).
    (nearMode || upcomingOnly ? getUpcomingEvents() : getFeedEvents()).then((loaded) => {
      if (!cancelled) setEvents(city ? loaded.filter((event) => isEventInCity(event, city)) : loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [nearMode, upcomingOnly, city, fromServer]);

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      {/* Always mounted: screen readers announce text that changes inside a live region,
          not one that appears already holding its text. It says the load's start, then its
          result (the browser's summary, also on every filter change). The loader shows the progress. */}
      <p role="status" className="sr-only">
        {events === null ? "Loading events…" : progress.visible ? "" : summary}
      </p>
      {progress.visible && <FeedLoading percent={progress.percent} done={progress.done} />}
      {events !== null && !progress.visible && (
        <EventBrowser
          events={events}
          categories={categories}
          query={query}
          near={near}
          initialCategory={initialCategory}
          initialPricing={initialPricing}
          categoryFixed={categoryFixed}
          pricingFixed={pricingFixed}
          onSummaryChange={setSummary}
          now={initial?.readAt}
        />
      )}
    </div>
  );
}

export default function EventFeed({
  query,
  near,
  initialCategory,
  initialPricing,
  categoryFixed,
  pricingFixed,
  upcomingOnly,
  city,
  initial,
}: FeedProps = {}) {
  const categories = getEventCategories();

  if (!isApiConfigured) {
    return (
      <DemoEventFeed
        query={query}
        near={near}
        initialCategory={initialCategory}
        initialPricing={initialPricing}
        categoryFixed={categoryFixed}
        pricingFixed={pricingFixed}
        upcomingOnly={upcomingOnly}
        city={city}
        initial={initial?.mode === "demo" ? initial : undefined}
      />
    );
  }

  return (
    <LiveEventFeed
      categories={categories}
      query={query}
      near={near}
      initialCategory={initialCategory}
      initialPricing={initialPricing}
      categoryFixed={categoryFixed}
      pricingFixed={pricingFixed}
      upcomingOnly={upcomingOnly}
      city={city}
      initialPage={initial?.mode === "live" ? initial : undefined}
    />
  );
}
