import Link from "next/link";
import { SelectedDots, filterChipClass } from "@/components/ui/FilterChip";
import { CATEGORY_PAGES, CATEGORY_PAGE_PREFIX } from "@/lib/category-pages";
import type { EventCategory } from "@/lib/types";

/**
 * A category page's way to the others (app/whats-on/[category]/page.tsx): plain links, so a search engine
 * follows them too. "All events" (/events) first, then each category's page; the page's own is marked
 * (`aria-current`, filled, the two dots) and still a link.
 */
export default function CategoryLinks({ current, className = "" }: { current: EventCategory; className?: string }) {
  return (
    <nav aria-label="Event categories" className={className}>
      <ul className="flex flex-wrap gap-2">
        <li>
          <Link href="/events" className={filterChipClass(false)}>
            All events
          </Link>
        </li>
        {CATEGORY_PAGES.map((page) => {
          const selected = page.category === current;
          return (
            <li key={page.slug}>
              <Link
                href={`${CATEGORY_PAGE_PREFIX}/${page.slug}`}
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
