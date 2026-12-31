"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import EventCard from "@/components/ui/EventCard";
import FilterDropdown from "@/components/ui/FilterDropdown";
import { HOME_GRID } from "@/components/ui/grids";
import { Button, ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Section";
import {
  hasHomeFilters,
  HOME_DATE_OPTIONS,
  HOME_PRICE_OPTIONS,
  matchesHomeFilters,
  NO_HOME_FILTERS,
  type HomeDateFilter,
  type HomeFilters,
  type HomePriceFilter,
  seeAllEventsLink,
} from "@/lib/home-filters";
import { onePerGroup, stateArea } from "@/lib/event-group";
import type { StateCode } from "@/lib/time-zones";
import type { TrendingSignal } from "@/lib/home-sections";
import type { SheltuhEvent } from "@/lib/types";
import HomeSectionHead from "./HomeSectionHead";
import { ArrowRightIcon } from "./icons";

/** Cards shown, always whole rows of HOME_GRID: two rows of four from 1280px… */
export const ALL_EVENTS_PAGE = 8;
/** …two rows of three from 1024px, and three rows of two from 768px… */
export const ALL_EVENTS_PAGE_MD = 6;
/** …and four in the single column below 768px (the owner's 390 mock). */
export const ALL_EVENTS_PAGE_PHONE = 4;

/** Below HOME_GRID's two columns (md, 768px), and below its four (xl, 1280px). */
const SINGLE_COLUMN_QUERY = "(max-width: 47.99rem)";
const BELOW_FOUR_COLUMNS_QUERY = "(max-width: 79.99rem)";

function subscribePageSize(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const queries = [SINGLE_COLUMN_QUERY, BELOW_FOUR_COLUMNS_QUERY].map((query) => window.matchMedia(query));
  for (const mql of queries) mql.addEventListener("change", onChange);
  return () => {
    for (const mql of queries) mql.removeEventListener("change", onChange);
  };
}
/** Without matchMedia (jsdom), the widest page. */
function pageSizeSnapshot(): number {
  if (typeof window.matchMedia !== "function") return ALL_EVENTS_PAGE;
  if (window.matchMedia(SINGLE_COLUMN_QUERY).matches) return ALL_EVENTS_PAGE_PHONE;
  if (window.matchMedia(BELOW_FOUR_COLUMNS_QUERY).matches) return ALL_EVENTS_PAGE_MD;
  return ALL_EVENTS_PAGE;
}
/** The server (and hydration) render the widest page; the real size follows straight after. */
const serverPageSize = () => ALL_EVENTS_PAGE;

/** How many cards fill whole rows of HOME_GRID at the current width, kept current as it resizes. */
function useAllEventsPageSize(): number {
  return useSyncExternalStore(subscribePageSize, pageSizeSnapshot, serverPageSize);
}

const NO_MATCH = "No events match your filters";
/** When the home didn't load every event: only what's loaded can be said not to match. */
const NO_LOADED_MATCH = "None of the events loaded here match your filters";
/** How long after clearing the status the new count is set (so a repeat is announced). */
const ANNOUNCE_DELAY_MS = 100;

/**
 * All events (the proposal, redesign PR 3): every upcoming event the home loaded, soonest first
 * (the saved suburb's state first), as a grid of the one EventCard, with the filters the loaded
 * events can answer: Price and Date (FilterDropdown; Distance, Accessibility and Sort are deferred).
 * `filters` lives in the parent; its category, when one is set, narrows the list too (the home's chips no longer
 * set one: they open the Australia pages, lib/listing-pages.ts).
 * It shows whole rows of cards (8 from 1280px, 6 from 768px, 4 below), with no paging (Round 2: no
 * "Show more events"): "See all events →" leads to the full list (/events, with the Category and
 * Free filters it shares: seeAllEventsLink), once, at the bottom, where Show more was ("See all in
 * Music" with a category on): never also in the head (minimalism audit, fan #36). It's there under any
 * match; the empty state has its own where it's useful. The note gives the count only when it's the whole number (`complete`: the API returns
 * no total), and says "Across Australia" only when no state is saved (`preferredState`: the list is
 * then that state's first, so it isn't simply Australia-wide). A filter change is announced ("5
 * events match"); with no match, the empty state.
 * Neither claims more than the loaded events when they aren't every event ("2 of the loaded events
 * match"; the empty state then says so and links to the full list).
 * Reset filters (either) clears them and moves focus to the section's heading. The filters are
 * one sideways row on phones.
 */
export default function HomeAllEvents({
  id,
  events,
  signals = {},
  complete,
  preferredState = null,
  mode,
  now,
  filters,
  onFiltersChange,
  className = "",
}: {
  /** The section's id: the h2 is `${id}-title`. */
  id: string;
  events: SheltuhEvent[];
  /** The trending signals the page has, by event id: a card's real going count comes only from these. */
  signals?: Readonly<Record<string, TrendingSignal>>;
  complete: boolean;
  /** The saved suburb's state, if any: the list isn't then simply "Across Australia". */
  preferredState?: StateCode | null;
  mode: "demo" | "live";
  now: Date;
  filters: HomeFilters;
  onFiltersChange: (next: HomeFilters) => void;
  className?: string;
}) {
  const titleId = `${id}-title`;
  const pageSize = useAllEventsPageSize();
  // A filter change is announced: the status is cleared first, then set a moment later, so the
  // same count twice in a row is still read out.
  const [announcement, setAnnouncement] = useState("");
  const [changes, setChanges] = useState(0);
  const [lastFilters, setLastFilters] = useState(filters);
  if (lastFilters !== filters) {
    setLastFilters(filters);
    setAnnouncement("");
    setChanges((n) => n + 1);
  }

  // An event with several dates is one card (and counts once), showing the first date that matches the filters.
  const matches = onePerGroup(
    events.filter((event) => matchesHomeFilters(event, filters, now)),
    now,
    (event) => event,
    stateArea(preferredState),
  );
  // A count of the loaded events only, when they aren't every event (`complete`): more may match.
  const matchMessage = complete
    ? `${matches.length} ${matches.length === 1 ? "event matches" : "events match"}`
    : `${matches.length} of the loaded events ${matches.length === 1 ? "matches" : "match"}`;
  useEffect(() => {
    if (changes === 0) return;
    const timer = setTimeout(() => setAnnouncement(matchMessage), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [changes, matchMessage]);
  const visible = matches.slice(0, pageSize);
  const filtered = hasHomeFilters(filters);
  const where = preferredState ? [] : ["Across Australia"];
  const note = [...(complete ? [`${matches.length} upcoming`] : []), ...where].join(" · ") || undefined;
  // The way to the rest, at the bottom, under any match: the head has none. With no match, the empty state has its
  // own, so /events is always a click away: with these filters while the home hasn't loaded every event (the full
  // list may have a match), otherwise every event (with these filters there'd be nothing there either).
  const more = matches.length > 0;
  const seeAll = seeAllEventsLink(filters);
  const emptySeeAll = complete ? seeAllEventsLink(NO_HOME_FILTERS) : seeAll;

  /** Clears every filter and moves focus to the section's heading (the button it was on may go). */
  function reset() {
    onFiltersChange(NO_HOME_FILTERS);
    document.getElementById(titleId)?.focus();
  }

  return (
    <section id={id} aria-labelledby={titleId} data-home-section="" className={className}>
      <HomeSectionHead id={titleId} title="All events" note={note} />
      {/* One sideways row on phones (a filter sheet is Batch 2), wrapping from 640px. */}
      <form
        aria-label="Filter events"
        className="no-scrollbar -mx-4 flex flex-nowrap items-center gap-2 overflow-x-auto overscroll-x-contain px-4 py-1 sm:mx-0 sm:flex-wrap sm:gap-4 sm:overflow-visible sm:px-0"
        onSubmit={(event) => event.preventDefault()}
      >
        <FilterDropdown
          label="Price"
          active={filters.price !== "all"}
          value={filters.price}
          onChange={(event) => onFiltersChange({ ...filters, price: event.target.value as HomePriceFilter })}
        >
          {HOME_PRICE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </FilterDropdown>
        <FilterDropdown
          label="Date"
          active={filters.date !== "all"}
          value={filters.date}
          onChange={(event) => onFiltersChange({ ...filters, date: event.target.value as HomeDateFilter })}
        >
          {HOME_DATE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </FilterDropdown>
        {filtered && (
          <button
            type="button"
            onClick={reset}
            className="label-button min-h-12 shrink-0 px-2 underline underline-offset-4"
          >
            Reset filters
          </button>
        )}
      </form>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {matches.length === 0 ? (
        <div className="mt-8">
          <EmptyState
            voice
            title={complete ? NO_MATCH : NO_LOADED_MATCH}
            action={
              <div className="flex flex-wrap gap-4">
                <Button onClick={reset}>Reset filters</Button>
                <ButtonLink href={emptySeeAll.href} variant="outline">
                  {emptySeeAll.label}
                </ButtonLink>
              </div>
            }
          >
            {complete ? undefined : "The full list has more events, and some of them may match."}
          </EmptyState>
        </div>
      ) : (
        <ul aria-labelledby={titleId} className={`mt-8 ${HOME_GRID}`}>
          {visible.map((event) => (
            <li key={event.id} className="flex min-w-0">
              <EventCard event={event} mode={mode} signal={signals[event.id]} now={now} />
            </li>
          ))}
        </ul>
      )}
      {more && (
        <div className="mt-8 flex justify-center lg:mt-12">
          <ButtonLink href={seeAll.href} variant="outline" data-all-events-more="">
            {seeAll.label}
            <ArrowRightIcon className="size-4 shrink-0" />
          </ButtonLink>
        </div>
      )}
    </section>
  );
}
