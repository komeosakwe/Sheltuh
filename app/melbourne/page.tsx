import type { Metadata, ResolvingMetadata } from "next";
import ListingPage from "@/components/events/ListingPage";
import { cityFor } from "@/lib/cities";
import { requireCityPage } from "@/lib/city-pages";
import { cityPageMetadata } from "@/lib/server/city-pages";

/** Every upcoming event in Melbourne (lib/city-pages.ts). */

/** Cached for everyone (ISR), dropped on a publish, an edit or a takedown (Deps.revalidateEventPages). A literal for Next. */
export const revalidate = 60;

export function generateMetadata(_props: PageProps<"/melbourne">, parent: ResolvingMetadata): Promise<Metadata> {
  return cityPageMetadata(requireCityPage("melbourne"), parent);
}

export default function MelbournePage() {
  return <ListingPage city={cityFor("melbourne")} />;
}
