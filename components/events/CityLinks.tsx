import Link from "next/link";
import { CITIES, type CitySlug } from "@/lib/cities";
import { cityPagePath } from "@/lib/city-pages";
import type { ListingPage } from "@/lib/listing-pages";

/**
 * The "By city" row under a listing's category links: the same page for all of Australia and for each city with
 * pages (lib/city-pages.ts), as plain links so a search engine finds every city page from the Australia pages and
 * each city page links back to its Australia page and on to the other cities (the SEO spec). On /events and
 * /art (`current` null) Australia is marked; on /melbourne/art, Melbourne. `listing` null: the every-event pages
 * (/events, /melbourne).
 *
 * Quiet on purpose: a Mono/S label and text links (Body/S), each a 44px-tall target, the page's own underlined and
 * medium, with `aria-current`, never colour alone.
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
    <nav aria-label="By city" className={`flex flex-wrap items-center gap-x-4 ${className}`.trim()}>
      <span aria-hidden="true" className="font-mono text-xs leading-4 text-muted">
        By city
      </span>
      <ul className="flex flex-wrap gap-x-4">
        {links.map((link) => (
          <li key={link.key}>
            <Link
              href={link.href}
              aria-current={link.selected ? "page" : undefined}
              className={`inline-flex min-h-11 items-center text-sm leading-5 underline-offset-4 hover:underline ${
                link.selected ? "font-medium underline" : ""
              }`.trim()}
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
