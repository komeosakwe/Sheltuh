import type { Metadata, ResolvingMetadata } from "next";
import ListingPage from "@/components/events/ListingPage";
import { listingPage } from "@/lib/listing-pages";
import { listingPageMetadata } from "@/lib/server/listing-pages";

const page = listingPage("pop-ups");

/** Cached for everyone (ISR), dropped on a publish, an edit or a takedown (Deps.revalidateEventPages). A literal for Next. */
export const revalidate = 60;

export function generateMetadata(_props: PageProps<"/pop-ups">, parent: ResolvingMetadata): Promise<Metadata> {
  return listingPageMetadata(page, parent);
}

export default function PopUpsPage() {
  return <ListingPage page={page} />;
}
