"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { CloseIcon, MoreIcon, SearchIcon } from "@/components/dashboard/ui/icons";
import { EVENTS_HREF } from "@/lib/organiser-nav";

/** The scopes' chips (Dash / Chip in surface/muted, as 807:11701 draws them): 35px, 44 to the touch. */
const SCOPE_CHIP_CLASS =
  "dash-tag relative inline-flex min-h-[35px] shrink-0 items-center rounded-control border-control border-foreground bg-surface px-3 text-foreground whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-[''] hover:bg-hover motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out @lg:px-4";

/** The toolbar's icon buttons: 44px (in px, so larger text keeps the row together) with no edge of their own. */
const ICON_BUTTON_CLASS =
  "size-stepper shrink-0 items-center justify-center rounded-control text-foreground hover:bg-hover motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";

/**
 * The Analytics page's toolbar: one box (the 1.5px foreground stroke, radius 8) with "In:" and the places' chips, the
 * search, and ••• for the rest. The chips go to those places: Events, and Analytics (this page, aria-current). ••• opens
 * a panel under the box with the date range, Compare with the previous period and Export CSV (`menu`).
 *
 * The search narrows By event to the events whose title has the words. From 512px of its own width its field is always
 * there; on a phone a magnifier swaps the chips for it, and × clears it and brings them back, so a search is never on
 * out of sight.
 */
export default function AnalyticsTopBar({
  query,
  onQueryChange,
  menu,
  menuOpen,
  onMenuOpenChange,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  /** What ••• opens: the range and compare controls, and the export when there's a report. */
  menu: ReactNode;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const panelId = `${id}-more`;
  const menuRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  // Only matters on a phone, where the field takes the chips' place.
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = searchOpen || query !== "";

  // A press outside closes it; Escape closes it back to the button.
  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      onMenuOpenChange(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen, onMenuOpenChange]);

  // Drawn at once (flushSync), so the focus moves inside the press: a phone only brings up its keyboard then.
  function openSearch() {
    flushSync(() => setSearchOpen(true));
    inputRef.current?.focus();
  }
  function closeSearch() {
    flushSync(() => {
      setSearchOpen(false);
      onQueryChange("");
    });
    searchButtonRef.current?.focus();
  }
  function onSearchKeyDown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !searchOpen) return;
    event.preventDefault();
    closeSearch();
  }

  return (
    // Above the report, which its open panel hangs over.
    <div data-analytics-topbar="" className="@container relative z-30">
      <div className="relative flex min-w-0 flex-wrap items-center gap-x-1 rounded-control border-control border-foreground bg-background py-0.5 pr-0.5 pl-2 @xs:gap-x-2 @xs:pl-3 has-[input[type=search]:focus-visible]:outline-2 has-[input[type=search]:focus-visible]:outline-offset-2 has-[input[type=search]:focus-visible]:outline-foreground">
        <div role="search" className={`min-w-0 flex-1 basis-32 items-center ${searching ? "flex" : "hidden @lg:flex"}`}>
          {/* 16px on phones, so iOS doesn't zoom the page. The box draws the focus ring (`!`: the global one is unlayered). The browser's own clear button only where × isn't there. */}
          <input
            ref={inputRef}
            id={`${id}-search`}
            type="search"
            value={query}
            // Open from the first letter, so a phone turned upright keeps the field while its words are being deleted.
            onChange={(e) => {
              setSearchOpen(true);
              onQueryChange(e.target.value);
            }}
            onKeyDown={onSearchKeyDown}
            placeholder="Search your events"
            aria-label="Search your events"
            autoComplete="off"
            className="dash-body-m min-h-stepper min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-foreground placeholder:font-normal placeholder:text-muted focus-visible:outline-none! @max-lg:[&::-webkit-search-cancel-button]:hidden @lg:text-sm"
          />
          <button type="button" aria-label="Close search" onClick={closeSearch} className={`flex @lg:hidden ${ICON_BUTTON_CLASS}`}>
            <CloseIcon className="size-5" />
          </button>
        </div>
        <nav aria-label="Analytics places" className={`min-h-stepper flex-wrap items-center gap-2 py-1 ${searching ? "hidden @lg:flex" : "flex"}`}>
          <span aria-hidden="true" className="dash-tag hidden font-normal text-muted @xs:inline">
            In:
          </span>
          <Link href={EVENTS_HREF} className={SCOPE_CHIP_CLASS}>
            Events
          </Link>
          <Link href="/dashboard/analytics" aria-current="page" className={SCOPE_CHIP_CLASS}>
            Analytics
          </Link>
        </nav>
        <div className="ml-auto flex items-center">
          <button
            ref={searchButtonRef}
            type="button"
            aria-label="Search your events"
            onClick={openSearch}
            className={`@lg:hidden ${searching ? "hidden" : "flex"} ${ICON_BUTTON_CLASS}`}
          >
            <SearchIcon className="size-5" />
          </button>
          <div
            ref={menuRef}
            onKeyDown={(event) => {
              if (event.key === "Escape" && menuOpen) {
                event.preventDefault();
                onMenuOpenChange(false);
                moreRef.current?.focus();
              }
            }}
          >
            <button
              ref={moreRef}
              type="button"
              aria-expanded={menuOpen}
              aria-controls={panelId}
              aria-label="Date range and export"
              onClick={() => onMenuOpenChange(!menuOpen)}
              className={`flex ${ICON_BUTTON_CLASS}`}
            >
              <MoreIcon />
            </button>
            {/* Kept mounted while closed (hidden), so a custom range half typed in isn't lost. */}
            <div
              id={panelId}
              role="group"
              aria-label="Date range and export"
              hidden={!menuOpen}
              data-analytics-more=""
              className="absolute top-full right-0 mt-2 flex w-full flex-col gap-4 rounded-card border-control border-foreground bg-card p-4 text-foreground @sm:w-80"
            >
              {menu}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
