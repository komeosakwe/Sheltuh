import type { Metadata, ResolvingMetadata } from "next";
import ListingPage from "@/components/events/ListingPage";
import { requireCityPage } from "@/lib/city-pages";
import { cityPageMetadata } from "@/lib/server/city-pages";

/** Every upcoming event in Brisbane (lib/city-pages.ts). */
const page = requireCityPage("brisbane");

/** Cached for everyone (ISR), dropped on a publish, an edit or a takedown (Deps.revalidateEventPages). A literal for Next. */
export const revalidate = 60;

export function generateMetadata(_props: PageProps<"/brisbane">, parent: ResolvingMetadata): Promise<Metadata> {
  return cityPageMetadata(page, parent);
}

export default function BrisbanePage() {
  return <ListingPage city={page.city} />;
}
