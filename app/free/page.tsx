import type { Metadata, ResolvingMetadata } from "next";
import ListingPage from "@/components/events/ListingPage";
import { listingPage } from "@/lib/listing-pages";
import { staticPageMetadata } from "@/lib/share-metadata";

const page = listingPage("free");

/** Cached for everyone (ISR), dropped on a publish, an edit or a takedown (Deps.revalidateEventPages). A literal for Next. */
export const revalidate = 60;

export function generateMetadata(_props: PageProps<"/free">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata(page, parent);
}

export default function FreePage() {
  return <ListingPage page={page} />;
}
