"use client";

import Link from "next/link";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { EVENTS_HREF } from "@/lib/organiser-nav";

/** The scopes' chips (Dash / Chip in surface/muted, as 807:11701 draws them): 35px, 44 to the touch. */
const SCOPE_CHIP_CLASS =
  "dash-tag relative inline-flex min-h-[35px] shrink-0 items-center rounded-control border-control border-foreground bg-surface px-4 text-foreground whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-[5px] before:content-[''] hover:bg-hover motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";

/**
 * The Analytics page's top bar (Latte's FINAL 807:11693): a search box (white, the 1.5px foreground stroke, radius 8,
 * 24px in at the left and 8 at the right) with "Analytics" as its placeholder (Body/S) and, at its right, "In:"
 * (Label/Tag, text/secondary) and the places' chips; then, 16px on, the black 48px ••• that opens the rest.
 *
 * The search narrows the By event table to the events whose title has the words. The chips go to those places:
 * Events, and Analytics (this page, aria-current). The frame's third chip, Attendees, has no organiser-wide page yet
 * (the organiser nav leaves it out too), so it isn't shown. ••• opens a panel with what the old head showed: the date
 * range, Compare with the previous period and Export CSV (`menu`).
 *
 * Below 640px the chips drop under the words, inside the same box, so the box never runs off a phone.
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
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // A press outside closes it; Escape closes it back to the button.
  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      onMenuOpenChange(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen, onMenuOpenChange]);

  return (
    <div data-analytics-topbar="" className="flex items-center gap-4">
      <div
        role="search"
        className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-control border-control border-foreground bg-background py-2 pr-2 pl-6 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-foreground"
      >
        <input
          id={`${id}-search`}
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Analytics"
          aria-label="Search your events"
          autoComplete="off"
          className="dash-body-s min-h-[35px] min-w-0 flex-1 basis-32 rounded-none border-0 bg-transparent p-0 text-foreground placeholder:font-normal placeholder:text-muted focus-visible:outline-none"
        />
        <nav aria-label="Analytics places" className="flex items-center gap-2">
          <span aria-hidden="true" className="dash-tag text-muted">
            In:
          </span>
          <Link href={EVENTS_HREF} className={SCOPE_CHIP_CLASS}>
            Events
          </Link>
          <Link href="/dashboard/analytics" aria-current="page" className={SCOPE_CHIP_CLASS}>
            Analytics
          </Link>
        </nav>
      </div>
      <div
        ref={rootRef}
        className="relative shrink-0"
        onKeyDown={(event) => {
          if (event.key === "Escape" && menuOpen) {
            event.preventDefault();
            onMenuOpenChange(false);
            buttonRef.current?.focus();
          }
        }}
      >
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={menuOpen}
          aria-controls={panelId}
          aria-label="Date range and export"
          onClick={() => onMenuOpenChange(!menuOpen)}
          className="dash-label flex size-12 items-center justify-center rounded-full bg-ink text-paper hover:bg-signal hover:text-ink motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out"
        >
          <span aria-hidden="true">•••</span>
        </button>
        {/* Kept mounted while closed (hidden), so a custom range half typed in isn't lost. */}
        <div
          id={panelId}
          role="group"
          aria-label="Date range and export"
          hidden={!menuOpen}
          data-analytics-more=""
          className="absolute top-full right-0 z-30 mt-2 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-6 rounded-card border-control border-foreground bg-card p-4 text-foreground"
        >
          {menu}
        </div>
      </div>
    </div>
  );
}
