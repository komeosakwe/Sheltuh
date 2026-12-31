import type { Metadata, ResolvingMetadata } from "next";
import { notFound } from "next/navigation";
import ListingPage from "@/components/events/ListingPage";
import { CITY_CATEGORY_PARAMS } from "@/lib/city-paths";
import { findCityPage } from "@/lib/city-pages";
import { cityPageMetadata } from "@/lib/server/city-pages";

/** An Australia page's Melbourne version (/melbourne/art, /melbourne/free: lib/city-pages.ts). */

/** Cached for everyone (ISR), dropped on a publish, an edit or a takedown (Deps.revalidateEventPages). A literal for Next. */
export const revalidate = 60;

/** Only the Australia pages' slugs: any other address under /melbourne is a 404. */
export const dynamicParams = false;

export function generateStaticParams() {
  return [...CITY_CATEGORY_PARAMS];
}

async function pageFor({ params }: PageProps<"/melbourne/[category]">) {
  const page = findCityPage("melbourne", (await params).category);
  if (!page) notFound();
  return page;
}

export async function generateMetadata(props: PageProps<"/melbourne/[category]">, parent: ResolvingMetadata): Promise<Metadata> {
  return cityPageMetadata(await pageFor(props), parent);
}

export default async function MelbourneCategoryPage(props: PageProps<"/melbourne/[category]">) {
  const page = await pageFor(props);
  return <ListingPage page={page.listing ?? undefined} city={page.city} />;
}
