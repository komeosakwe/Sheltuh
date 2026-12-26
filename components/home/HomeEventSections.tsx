"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import DotsMark from "@/components/brand/DotsMark";
import { Button, ButtonLink } from "@/components/ui/Button";
import EventCard, { EventCardPlaceholder } from "@/components/ui/EventCard";
import { HOME_GRID } from "@/components/ui/grids";
import { Notice } from "@/components/ui/Section";
import { sameGroup } from "@/lib/event-group";
import { hasHomeFilters, matchesHomeFilters, NO_HOME_FILTERS, type HomeFilters } from "@/lib/home-filters";
import {
  formatWeekendRange,
  popularEvents,
  popularTitle,
  selectHomeSections,
  type HomeSections,
  type TrendingSignal,
} from "@/lib/home-sections";
import type { SheltuhEvent } from "@/lib/types";
import CategoryRow from "./CategoryRow";
import HomeAllEvents from "./HomeAllEvents";
import HomeBanner from "./HomeBanner";
import { useHomeEvents } from "./HomeEventsProvider";
import HomeSectionHead from "./HomeSectionHead";

/** The page's one load error (docs/design/mobile-redesign.md §6.3.4). */
export const HOME_LOAD_ERROR = "Couldn’t load events. Check your connection and try again.";

/** All events' section id: the category chips control it. */
export const HOME_ALL_EVENTS_ID = "home-all-events";

/**
 * The space above each event section: 40px from 1024px, 32px from 768px, 24px on phones (the owner's spacing fix,
 * 21 Dec 2026, tightening Round 2 §1.4's 64 / 48 / 40; Home.tsx's SECTION_GAP matches).
 */
const SECTION = "mt-6 md:mt-8 lg:mt-10";

/**
 * This weekend's and From organisers you follow's cards (Round 2 §1.2): a grid of three from 1024px
 * and four from 1280px; below 1024px a sideways swipe row bleeding to the page's edges, with two
 * cards per view from 768px and 288px cards on phones (the next one peeking in), so the section
 * stays short there. The row scrolls sideways, which clips it top and bottom too, so it pads 8px
 * round the cards' 6px panel on phones, and from 768px 20px round their 16px panel and 2px focus
 * ring (pulled back 12px with a negative margin, so the section's spacing doesn't change).
 */
const ROW =
  "no-scrollbar -mx-4 flex snap-x snap-mandatory gap-x-4 overflow-x-auto overscroll-x-contain scroll-px-4 px-4 py-2 md:-mx-8 md:-my-3 md:gap-x-6 md:scroll-px-8 md:px-8 md:py-5 lg:mx-0 lg:my-0 lg:grid lg:grid-cols-3 lg:gap-x-8 lg:gap-y-8 lg:overflow-visible lg:px-0 lg:py-0 xl:grid-cols-4";
const ROW_ITEM = "flex w-72 min-w-0 shrink-0 snap-start md:w-[calc((100%-1.5rem)/2)] lg:w-auto";

/**
 * The home under the header (the proposal, redesign PR 3; Latte's 1203 frames for the first screen), in order: the
 * full-bleed banner (components/home/HomeBanner.tsx: the slogan, the page's h1, over the featured carousel, Popular
 * right now from real trending data, else Coming up, then For organisers), the category chips 16px under it, This
 * weekend, From organisers you follow (signed-in members who follow someone), then All events.
 * The carousel picks its events without taking them from the sections below (lib/home-sections.ts),
 * so an event can be in the banner and in This weekend; This weekend and From organisers you follow
 * never repeat each other. All events is the full list, with This weekend's events last, so its
 * first page doesn't repeat them.
 * A section with no cards renders nothing.
 *
 * The chips and All events' dropdowns are one set of filters (lib/home-filters.ts): they narrow
 * This weekend, From organisers you follow and All events (not the carousel, which is above the
 * chips); a section with nothing left is hidden, and All events says so with Reset filters.
 *
 * The banner is black under the slogan while the events load. Under the chips (or in their place) the page's
 * loading skeleton, its one load error (with Try again), or, with nothing upcoming at all, a note saying so. Try again keeps the error (and its focused
 * button, now busy) on screen while it loads; when the events arrive, focus moves to the first
 * section (`data-home-focus`, the carousel; or the empty note, with nothing upcoming), since the button it was on
 * has gone (only if focus went down with it).
 */
export default function HomeEventSections() {
  const { mode, state, retry } = useHomeEvents();
  const loading = state.status === "loading";
  const retrying = state.status === "error" && state.retrying;
  // Try again keeps the error box on screen (no skeleton), but its load is announced like the first.
  const announceLoading = loading || retrying;
  const ready = state.status === "ready" ? state : null;
  const [filters, setFilters] = useState<HomeFilters>(NO_HOME_FILTERS);
  // Under a filter the sections are split again, so it applies before an event's dates share a card.
  const sections = useMemo(() => {
    if (!ready) return null;
    if (!hasHomeFilters(filters)) return ready.sections;
    return selectHomeSections(ready.events, ready.trending, ready.now, ready.following, ready.preferredState, (event) =>
      matchesHomeFilters(event, filters, ready.now),
    );
  }, [ready, filters]);
  const rootRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const retried = useRef(false);

  // A failed retry re-mounts the alert, so it's announced again.
  const [wasRetrying, setWasRetrying] = useState(retrying);
  const [failures, setFailures] = useState(0);
  if (wasRetrying !== retrying) {
    setWasRetrying(retrying);
    if (!retrying && state.status === "error") setFailures((n) => n + 1);
  }

  useEffect(() => {
    if (state.status !== "ready" || !retried.current) return;
    retried.current = false;
    // Only when focus went down with the button: never pull it from where the visitor moved it.
    const active = document.activeElement;
    if (active && active !== document.body) return;
    // The empty note first when there's nothing upcoming: the banner's carousel (its For organisers slide) is always there.
    const root = rootRef.current;
    (root?.querySelector<HTMLElement>("[data-home-empty]") ?? root?.querySelector<HTMLElement>("[data-home-focus]"))?.focus();
  }, [state.status]);

  // A chip filters the sections below it, so the page brings them up: the chips go to the top (under the sticky
  // header: the root's scroll-padding-top keeps them clear of it) with what they narrowed straight beneath, as the owner asked. Smooth unless the visitor prefers reduced
  // motion. All events' own dropdowns don't scroll: they sit in the section they filter.
  function chooseFromChips(next: HomeFilters) {
    setFilters(next);
    const chips = chipsRef.current;
    if (!chips || typeof chips.scrollIntoView !== "function") return;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    chips.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }

  function handleRetry() {
    retried.current = true;
    retry();
  }

  const anyUpcoming = sections?.anyUpcoming ?? false;
  const now = ready?.now ?? new Date();
  const signals = sections ? trendingSignals(sections) : {};

  return (
    <div ref={rootRef}>
      <HomeBanner
        loading={loading}
        featured={sections?.popular ? { title: popularTitle(sections.popular), events: popularEvents(sections.popular) } : null}
        now={now}
      />
      <div className="page-container">
        {/* Always mounted so "Loading events…" is announced. */}
        <p role="status" className="sr-only">
          {announceLoading ? "Loading events…" : ""}
        </p>

        {(loading || anyUpcoming) && (
          <div ref={chipsRef} data-home-chips="">
            <CategoryRow filters={filters} onChange={chooseFromChips} controls={HOME_ALL_EVENTS_ID} className="mt-4" />
          </div>
        )}

        {state.status === "error" && (
          <div className="mt-8 rounded-card bg-surface p-4 sm:p-8">
            <Notice key={failures} tone="danger" role="alert">
              {HOME_LOAD_ERROR}
            </Notice>
            <Button variant="outline" size="lg" className="mt-4" busy={retrying} onClick={handleRetry}>
              {retrying ? "Trying again…" : "Try again"}
            </Button>
          </div>
        )}

        {sections && !anyUpcoming && <HomeEmpty />}

        {loading && (
          <div aria-hidden="true" data-home-grid-loading="" className={SECTION}>
            <div className="mb-4 h-10 w-56 max-w-full rounded-badge bg-surface" />
            <div className={HOME_GRID}>
              {Array.from({ length: 4 }, (_, i) => (
                <EventCardPlaceholder key={i} className={i > 0 ? "max-md:hidden" : ""} />
              ))}
            </div>
          </div>
        )}

        {sections && ready && sections.weekend.status === "cards" && (
          <CardRowSection
            id="home-weekend"
            title="This weekend"
            note={formatWeekendRange(sections.weekend.window)}
            // Nearby's weekend filter (the one listing that has one), at any distance: the row has no radius.
            link={{ href: "/map?time=weekend&within=all", label: "See all this weekend" }}
          >
            {sections.weekend.items.map((event, i) => {
              const count = sections.weekend.going[event.id];
              return (
                <li key={event.id} className={ROW_ITEM}>
                  <EventCard
                    titleFace="display"
                    event={event}
                    mode={mode}
                    signal={count === undefined ? undefined : { kind: "going", count }}
                    now={ready.now}
                    priority={i < 2 && !sections.popular}
                  />
                </li>
              );
            })}
          </CardRowSection>
        )}

        {sections && ready && sections.following.length > 0 && (
          <CardRowSection id="home-following" title="From organisers you follow" link={{ href: "/following", label: "See all", srLabel: "organisers you follow" }}>
            {sections.following.map((event) => (
              <li key={event.id} className={ROW_ITEM}>
                <EventCard titleFace="display" event={event} mode={mode} signal={signals[event.id]} now={ready.now} />
              </li>
            ))}
          </CardRowSection>
        )}

        {ready && anyUpcoming && (
          <HomeAllEvents
            id={HOME_ALL_EVENTS_ID}
            events={afterWeekend(ready.events, sections)}
            signals={signals}
            complete={ready.complete}
            preferredState={ready.preferredState}
            mode={mode}
            now={ready.now}
            filters={filters}
            onFiltersChange={setFilters}
            className={SECTION}
          />
        )}
      </div>
    </div>
  );
}

/**
 * All events' order: every upcoming event once, with This weekend's (shown just above) moved to
 * the end, with their other dates, so its first page never repeats them; the count stays the whole number.
 */
function afterWeekend(events: SheltuhEvent[], sections: HomeSections | null): SheltuhEvent[] {
  const weekend = sections?.weekend.status === "cards" ? sections.weekend.items : [];
  const shown = new Set(events.filter((event) => weekend.some((other) => other.id === event.id || sameGroup(other, event))));
  return [...events.filter((event) => !shown.has(event)), ...shown];
}

/** The real going counts and qualifiers the page has (trending, and This weekend's), by event id. */
function trendingSignals(sections: HomeSections): Record<string, TrendingSignal> {
  const signals: Record<string, TrendingSignal> = {};
  if (sections.popular?.kind === "popular") for (const { event, signal } of sections.popular.items) signals[event.id] = signal;
  for (const [id, count] of Object.entries(sections.weekend.going)) signals[id] = { kind: "going", count };
  return signals;
}

/** A titled section of cards (This weekend, From organisers you follow), hidden when the filters leave none. */
function CardRowSection({
  id,
  title,
  note,
  link,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  link: { href: string; label: string; srLabel?: string };
  children: ReactNode[];
}) {
  if (children.length === 0) return null;
  return (
    <section aria-labelledby={id} data-home-section="" className={SECTION}>
      <HomeSectionHead id={id} title={title} note={note} link={link} />
      <ul aria-labelledby={id} className={ROW}>
        {children}
      </ul>
    </section>
  );
}

/** "No events yet." and the way to the full list (the page's empty state). */
function HomeEmpty() {
  return (
    <div data-home-empty="" tabIndex={-1} className="mt-8 rounded-card bg-surface p-4 sm:p-8">
      <DotsMark size="lg" className="text-foreground" />
      <p className="mt-6 body-m">No events yet.</p>
      <ButtonLink href="/events" variant="outline" size="lg" className="mt-4">
        All events
      </ButtonLink>
    </div>
  );
}
