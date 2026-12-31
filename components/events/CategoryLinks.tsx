import Link from "next/link";
import { SelectedDots, filterChipClass } from "@/components/ui/FilterChip";
import type { City } from "@/lib/cities";
import { cityPagePath } from "@/lib/city-pages";
import { LISTING_PAGES, type ListingSlug } from "@/lib/listing-pages";

/**
 * An Australia page's way to the others (components/events/ListingPage.tsx): plain links, so a search engine
 * follows them too. "All events" (/events) first, then each category's page and Free; the page's own is marked
 * (`aria-current`, filled, the two dots) and still a link. On a city page (`city`), the city's own pages instead:
 * "All events" is /melbourne, Art /melbourne/art, and `current` "all" is the city's every-event page.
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
      <ul className="flex flex-wrap gap-2">
        <li>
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
            <li key={page.slug}>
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
    </nav>
  );
}
