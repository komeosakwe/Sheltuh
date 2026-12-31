import type { Metadata, ResolvingMetadata } from "next";
import ListingPage from "@/components/events/ListingPage";
import { listingPage } from "@/lib/listing-pages";
import { staticPageMetadata } from "@/lib/share-metadata";

const page = listingPage("fashion");

/** Cached for everyone (ISR), dropped on a publish, an edit or a takedown (Deps.revalidateEventPages). A literal for Next. */
export const revalidate = 60;

export function generateMetadata(_props: PageProps<"/fashion">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata(page, parent);
}

export default function FashionPage() {
  return <ListingPage page={page} />;
}
