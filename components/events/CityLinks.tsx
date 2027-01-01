import Link from "next/link";
import ScrollHint from "@/components/ui/ScrollHint";
import { CITIES, type CitySlug } from "@/lib/cities";
import { cityPagePath } from "@/lib/city-paths";
import type { ListingPage } from "@/lib/listing-pages";

/**
 * The "By city" row under a listing's category links: the same page for all of Australia and for each city with
 * pages (lib/city-pages.ts), as plain links so a search engine finds every city page from the Australia pages and
 * each city page links back to its Australia page and on to the other cities (the SEO spec). On /events and
 * /art (`current` null) Australia is marked; on /melbourne/art, Melbourne. `listing` null: the every-event pages
 * (/events, /melbourne).
 *
 * Quiet on purpose: a Mono/S label and text links (Body/S), each a 44px-tall target, the page's own underlined and
 * medium, with `aria-current`, never colour alone. One line: on phones, 12px apart (16 from 640px), it scrolls
 * sideways where it doesn't fit (no scrollbar, to the screen's edges, ScrollHint's fade where there's more, the page's
 * own city brought into view) rather than wrapping under its label. From 640px it wraps if it must. The 6px above and
 * below is the focus ring's room, which the scroller would otherwise clip.
 */
export default function CityLinks({
  listing,
  current,
  className = "",
}: {
  listing: Pick<ListingPage, "slug" | "path"> | null;
  current: CitySlug | null;
  className?: string;
}) {
  const links = [
    { key: "australia", label: "Australia", href: listing?.path ?? "/events", selected: current === null },
    ...CITIES.map((city) => ({ key: city.slug, label: city.label, href: cityPagePath(city, listing), selected: city.slug === current })),
  ];
  return (
    <nav aria-label="By city" className={className}>
      <ScrollHint reveal="[aria-current]" arrow={false} className="-mx-5 -my-1.5 sm:mx-0">
        <div className="no-scrollbar flex items-center gap-x-3 overflow-x-auto overscroll-x-contain px-5 py-1.5 sm:flex-wrap sm:gap-x-4 sm:overflow-visible sm:px-0">
          <span aria-hidden="true" className="shrink-0 font-mono text-xs leading-4 whitespace-nowrap text-muted">
            By city
          </span>
          <ul className="flex shrink-0 gap-x-3 sm:flex-wrap sm:gap-x-4">
            {links.map((link) => (
              <li key={link.key} className="shrink-0">
                <Link
                  href={link.href}
                  aria-current={link.selected ? "page" : undefined}
                  className={`inline-flex min-h-11 items-center text-sm leading-5 whitespace-nowrap underline-offset-4 hover:underline ${
                    link.selected ? "font-medium underline" : ""
                  }`.trim()}
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </ScrollHint>
    </nav>
  );
}
