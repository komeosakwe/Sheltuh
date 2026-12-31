import Link from "next/link";
import ScrollHint from "@/components/ui/ScrollHint";
import { categoryPagePath, listingPage } from "@/lib/listing-pages";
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
 * their sides. The longest label fits at this size.
 */
export function categoryChipClass(className = "") {
  return `inline-flex h-16 shrink-0 items-center justify-center gap-2 rounded-control border-control border-foreground bg-background px-6 text-lg font-medium whitespace-nowrap text-foreground hover:bg-hover motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out xl:w-full xl:px-3 min-[90rem]:px-0 ${className}`.trim();
}

/** Each chip after "All events": the categories' Australia pages, then Free's (lib/listing-pages.ts). */
const CHIPS: { label: string; href: string; icon: CategoryIconName }[] = [
  ...HOME_CATEGORIES.map(({ label, category, icon }) => ({ label, href: categoryPagePath(category) ?? `/events?category=${category}`, icon })),
  { label: "Free", href: listingPage("free").path, icon: "free" },
];

/**
 * Browse by category (the proposal, redesign PR 3; Latte's 1203 frames): a row of category chips 16px under the
 * banner, "All events" first, then each category and Free, 16px apart. Each opens its own page (the owner, 31 Dec
 * 2026; the frames: "Each opens its own What's on page. No selected state on the homepage"): "All events" /events,
 * the others their Australia pages (/art, /free). Plain links, so a search engine follows them and a new tab
 * opens them as any link. Below 1280px the row scrolls sideways inside its own container (bleeding to the page's
 * edges, so the page never does), and from 1280px the seven chips are one row, 12px apart (equal columns from
 * 1440px). A labelled navigation landmark with no heading: the chips say what they are.
 */
export default function CategoryRow({ className = "" }: { className?: string }) {
  return (
    <nav aria-label="Browse by category" className={className}>
      <ScrollHint className="-mx-4 md:-mx-8 xl:mx-0" fadeClassName="xl:hidden">
        <ul className="no-scrollbar flex gap-4 overflow-x-auto overscroll-x-contain px-4 py-1 md:px-8 xl:gap-3 xl:overflow-visible xl:px-0 min-[90rem]:grid min-[90rem]:grid-cols-7">
          <li className="flex shrink-0 xl:min-w-0 xl:flex-auto">
            <Link href="/events" className={categoryChipClass()}>
              <CategoryIcon name="all" className="size-6 shrink-0" />
              All events
            </Link>
          </li>
          {CHIPS.map((chip) => (
            <li key={chip.href} className="flex shrink-0 xl:min-w-0 xl:flex-auto">
              <Link href={chip.href} className={categoryChipClass()}>
                <CategoryIcon name={chip.icon} className="size-6 shrink-0" />
                {chip.label}
              </Link>
            </li>
          ))}
        </ul>
      </ScrollHint>
    </nav>
  );
}
