import Link from "next/link";
import { SelectedDots, filterChipClass } from "@/components/ui/FilterChip";
import ScrollHint from "@/components/ui/ScrollHint";
import type { City } from "@/lib/cities";
import { cityPagePath } from "@/lib/city-paths";
import { LISTING_PAGES, type ListingSlug } from "@/lib/listing-pages";

/**
 * An Australia page's way to the others (components/events/ListingPage.tsx): plain links, so a search engine
 * follows them too. "All events" (/events) first, then each category's page and Free; the page's own is marked
 * (`aria-current`, filled, the two dots) and still a link. On a city page (`city`), the city's own pages instead:
 * "All events" is /melbourne, Art /melbourne/art, and `current` "all" is the city's every-event page.
 *
 * Below 768px the chips are one row that scrolls sideways (no scrollbar, snapping to each chip, to the screen's
 * edges), with ScrollHint's fade on a side that has more and the page's own chip brought into view; from 768px they
 * wrap, as they fit on one line there. The row's 6px above and below is room for the focus ring, which the scroller
 * would otherwise clip; the frame's negative margin gives it back.
 */
export default function CategoryLinks({
  current,
  city,
  className = "",
}: {
  current: ListingSlug | "all";
  city?: City;
  className?: string;
}) {
  const allSelected = current === "all";
  return (
    <nav aria-label="Event categories" className={className}>
      <ScrollHint reveal="[aria-current]" arrow={false} className="-mx-5 -my-1.5 sm:-mx-8 md:mx-0">
        <ul className="no-scrollbar flex snap-x snap-mandatory scroll-px-5 gap-2 overflow-x-auto overscroll-x-contain px-5 py-1.5 sm:scroll-px-8 sm:px-8 md:flex-wrap md:overflow-visible md:px-0">
          <li className="shrink-0 snap-start">
            <Link
              href={city ? cityPagePath(city) : "/events"}
              aria-current={allSelected ? "page" : undefined}
              className={filterChipClass(allSelected)}
            >
              {allSelected && <SelectedDots />}
              All events
            </Link>
          </li>
          {LISTING_PAGES.map((page) => {
            const selected = page.slug === current;
            return (
              <li key={page.slug} className="shrink-0 snap-start">
                <Link
                  href={city ? cityPagePath(city, page) : page.path}
                  aria-current={selected ? "page" : undefined}
                  className={filterChipClass(selected)}
                >
                  {selected && <SelectedDots />}
                  {page.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </ScrollHint>
    </nav>
  );
}
