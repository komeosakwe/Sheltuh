import type { Metadata, ResolvingMetadata } from "next";
import { notFound } from "next/navigation";
import EventFeed from "@/components/EventFeed";
import CategoryLinks from "@/components/events/CategoryLinks";
import { Page, PageHeader } from "@/components/ui/Section";
import { isApiConfigured } from "@/lib/api/client";
import { CATEGORY_PAGES, categoryPageBySlug, categoryPageCopy, CATEGORY_PAGE_PREFIX } from "@/lib/category-pages";
import { getFeedEvents } from "@/lib/data";
import type { EventFeedInitial } from "@/lib/event-feed";
import { readLiveEventsPage } from "@/lib/server/events-page";
import { staticPageMetadata } from "@/lib/share-metadata";
import type { EventCategory } from "@/lib/types";

/**
 * One offered category's events (lib/category-pages.ts), at its own address: /whats-on/music. The same listing
 * as /events?category=live-music (EventFeed, its first screen in the HTML), with the category fixed, its own
 * title, description and canonical, and links to the other categories. Any other slug, a retired category's
 * included, is a 404.
 *
 * Cached for everyone (Incremental Static Regeneration), as the home and event pages are: the first screen is
 * the cached /events read for the category (lib/server/events-page.ts), dropped on a publish, an edit or a
 * takedown (Deps.revalidateEventPages). Next needs this value as a literal.
 */
export const revalidate = 60;

/** Only the offered categories have a page; any other slug is a 404 without rendering. */
export const dynamicParams = false;

export function generateStaticParams(): { category: string }[] {
  return CATEGORY_PAGES.map((page) => ({ category: page.slug }));
}

export async function generateMetadata({ params }: PageProps<"/whats-on/[category]">, parent: ResolvingMetadata): Promise<Metadata> {
  const page = categoryPageBySlug((await params).category);
  if (!page) notFound();
  const { title, description } = categoryPageCopy(page);
  return staticPageMetadata({ title, description, path: `${CATEGORY_PAGE_PREFIX}/${page.slug}` }, parent);
}

/** The first screen's cards for the page's HTML, as /events reads them for `?category=` (app/events/page.tsx). */
async function readFirstScreen(category: EventCategory): Promise<EventFeedInitial | undefined> {
  if (isApiConfigured) return (await readLiveEventsPage(category, "all")) ?? undefined;
  const now = new Date();
  return { mode: "demo", events: await getFeedEvents(now), readAt: now.getTime() };
}

export default async function CategoryPage({ params }: PageProps<"/whats-on/[category]">) {
  const page = categoryPageBySlug((await params).category);
  if (!page) notFound();
  const { heading } = categoryPageCopy(page);
  const initial = await readFirstScreen(page.category);

  return (
    <Page>
      <PageHeader brand eyebrow="Events · Australia" title={heading} flush />
      <CategoryLinks current={page.category} className="mt-6 mb-10 sm:mb-14" />
      <EventFeed initialCategory={page.category} categoryFixed initial={initial} />
    </Page>
  );
}
