"use client";

import type { ReactNode } from "react";
import { SelectedDots } from "@/components/ui/FilterChip";
import ScrollHint from "@/components/ui/ScrollHint";
import { categoryPagePath } from "@/lib/category-pages";
import type { HomeFilters } from "@/lib/home-filters";
import type { EventCategory } from "@/lib/types";
import CategoryIcon, { type CategoryIconName } from "./CategoryIcon";

/** The chips between "All events" and "Free": each offered category (lib/types.ts EVENT_CATEGORIES), in its own words. */
export const HOME_CATEGORIES: { label: string; category: EventCategory; icon: CategoryIconName }[] = [
  { label: "Fashion", category: "fashion", icon: "fashion" },
  { label: "Art", category: "art", icon: "art" },
  { label: "Music", category: "live-music", icon: "music" },
  { label: "Pop Ups", category: "pop-up", icon: "pop-up" },
  { label: "Third Spaces", category: "third-space", icon: "third-space" },
];

/**
 * A category chip, the 1203 frames' "Category chip" (L): 64px tall, the 1.5px foreground stroke (border/strong),
 * radius 8, 24px sides, the 24px icon 8px from its label in Instrument Sans Medium 18, on the page colour, cream on
 * hover (surface/card-hover: #1A1A1A in Dark), so it turns white on black in Dark. From 1280px all seven are on
 * one line, each as wide as its label with 12px sides; from 1440px they share the row equally and the column sets
 * their sides. The longest label fits at this size with the selected dots too.
 *
 * The frames draw no selected state ("Each opens its own What's on page. No selected state on the homepage"), but
 * the chips still filter the page below (the owner hasn't chosen between filters and separate pages), so a pressed
 * chip stays a toggle (each category chip is also a link to its own page, for search engines and new tabs) (`aria-pressed`, announced) and shows it quietly: the two 4px orange squares before its icon
 * (SelectedDots, the brand's selected marker), and nothing else changes, so the default "All events" reads as the
 * frames draw it.
 */
export function categoryChipClass(className = "") {
  return `inline-flex h-16 shrink-0 items-center justify-center gap-2 rounded-control border-control border-foreground bg-background px-6 text-lg font-medium whitespace-nowrap text-foreground hover:bg-hover motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out xl:w-full xl:px-3 min-[90rem]:px-0 ${className}`.trim();
}

function CategoryChip({
  pressed,
  controls,
  onClick,
  href,
  children,
}: {
  pressed: boolean;
  controls?: string;
  onClick: () => void;
  /**
   * A category's own page (lib/category-pages.ts): the chip is then a link to it, so a search engine finds the
   * page, and a new tab or a copied link opens it. A plain press (click, Enter or Space) still toggles the filter
   * here, as the button does: it's a toggle button to assistive tech (`role="button"`, `aria-pressed`).
   */
  href?: string;
  children: ReactNode;
}) {
  const content = (
    <>
      {pressed && <SelectedDots />}
      {children}
    </>
  );
  if (href) {
    return (
      <a
        href={href}
        role="button"
        aria-pressed={pressed}
        aria-controls={controls}
        onClick={(event) => {
          // A new tab or window (a modifier, or not the main button) opens the page, as any link.
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onClick();
        }}
        onKeyDown={(event) => {
          // A button's Space (a link has only Enter, which arrives as the click above).
          if (event.key !== " ") return;
          event.preventDefault();
          onClick();
        }}
        className={categoryChipClass()}
      >
        {content}
      </a>
    );
  }
  return (
    <button type="button" aria-pressed={pressed} aria-controls={controls} onClick={onClick} className={categoryChipClass()}>
      {content}
    </button>
  );
}

/**
 * Browse by category (the proposal, redesign PR 3; Latte's 1203 frames): a row of category chips 16px under the
 * banner, "All events" first and pressed by default, then each category and Free, 16px apart. They're the quick way
 * to set the home's own filters (the category is set only here; Free is the same Price as All events' dropdown, so
 * the two always agree), and they narrow every event listing below them: This weekend, From organisers you follow and All events. Toggle
 * buttons (`aria-pressed`), so the choice is announced, not shown by colour alone. A category chip pressed again goes
 * back to all categories; "All events" clears the category and Free. Below 1280px the row scrolls sideways inside
 * its own container (bleeding to the page's edges, so the page never does), and from 1280px the seven chips are one
 * row, 12px apart (equal columns from 1440px). A labelled group with no heading: the chips say what they are.
 */
export default function CategoryRow({
  filters,
  onChange,
  controls,
  className = "",
}: {
  filters: HomeFilters;
  onChange: (next: HomeFilters) => void;
  /** The id of what the chips filter (aria-controls). */
  controls?: string;
  className?: string;
}) {
  const free = filters.price === "free";
  const all = filters.category === "all" && !free;
  return (
    <div role="group" aria-label="Browse by category" className={className}>
      <ScrollHint className="-mx-4 md:-mx-8 xl:mx-0" fadeClassName="xl:hidden">
        <ul className="no-scrollbar flex gap-4 overflow-x-auto overscroll-x-contain px-4 py-1 md:px-8 xl:gap-3 xl:overflow-visible xl:px-0 min-[90rem]:grid min-[90rem]:grid-cols-7">
          <li className="flex shrink-0 xl:min-w-0 xl:flex-auto">
            <CategoryChip
              pressed={all}
              controls={controls}
              onClick={() => onChange({ ...filters, category: "all", price: free ? "all" : filters.price })}
            >
              <CategoryIcon name="all" className="size-6 shrink-0" />
              All events
            </CategoryChip>
          </li>
          {HOME_CATEGORIES.map((item) => {
            const pressed = filters.category === item.category;
            return (
              <li key={item.category} className="flex shrink-0 xl:min-w-0 xl:flex-auto">
                <CategoryChip
                  pressed={pressed}
                  controls={controls}
                  href={categoryPagePath(item.category)}
                  onClick={() => onChange({ ...filters, category: pressed ? "all" : item.category })}
                >
                  <CategoryIcon name={item.icon} className="size-6 shrink-0" />
                  {item.label}
                </CategoryChip>
              </li>
            );
          })}
          <li className="flex shrink-0 xl:min-w-0 xl:flex-auto">
            <CategoryChip pressed={free} controls={controls} onClick={() => onChange({ ...filters, price: free ? "all" : "free" })}>
              <CategoryIcon name="free" className="size-6 shrink-0" />
              Free
            </CategoryChip>
          </li>
        </ul>
      </ScrollHint>
    </div>
  );
}
