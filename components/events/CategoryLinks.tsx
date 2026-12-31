import Link from "next/link";
import { SelectedDots, filterChipClass } from "@/components/ui/FilterChip";
import { LISTING_PAGES, type ListingSlug } from "@/lib/listing-pages";

/**
 * An Australia page's way to the others (components/events/ListingPage.tsx): plain links, so a search engine
 * follows them too. "All events" (/events) first, then each category's page and Free; the page's own is marked
 * (`aria-current`, filled, the two dots) and still a link.
 */
export default function CategoryLinks({ current, className = "" }: { current: ListingSlug; className?: string }) {
  return (
    <nav aria-label="Event categories" className={className}>
      <ul className="flex flex-wrap gap-2">
        <li>
          <Link href="/events" className={filterChipClass(false)}>
            All events
          </Link>
        </li>
        {LISTING_PAGES.map((page) => {
          const selected = page.slug === current;
          return (
            <li key={page.slug}>
              <Link href={page.path} aria-current={selected ? "page" : undefined} className={filterChipClass(selected)}>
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
