import type { Metadata, ResolvingMetadata } from "next";
import ListingPage from "@/components/events/ListingPage";
import { listingPage } from "@/lib/listing-pages";
import { staticPageMetadata } from "@/lib/share-metadata";

const page = listingPage("live-music");

/** Cached for everyone (ISR), dropped on a publish, an edit or a takedown (Deps.revalidateEventPages). A literal for Next. */
export const revalidate = 60;

export function generateMetadata(_props: PageProps<"/live-music">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata(page, parent);
}

export default function LiveMusicPage() {
  return <ListingPage page={page} />;
}
