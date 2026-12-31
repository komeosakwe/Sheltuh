import type { Metadata, ResolvingMetadata } from "next";
import ListingPage from "@/components/events/ListingPage";
import { requireCityPage } from "@/lib/city-pages";
import { cityPageMetadata } from "@/lib/server/city-pages";

/** Every upcoming event in Sydney (lib/city-pages.ts). */
const page = requireCityPage("sydney");

/** Cached for everyone (ISR), dropped on a publish, an edit or a takedown (Deps.revalidateEventPages). A literal for Next. */
export const revalidate = 60;

export function generateMetadata(_props: PageProps<"/sydney">, parent: ResolvingMetadata): Promise<Metadata> {
  return cityPageMetadata(page, parent);
}

export default function SydneyPage() {
  return <ListingPage city={page.city} />;
}
