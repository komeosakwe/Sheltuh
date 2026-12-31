import type { Metadata, ResolvingMetadata } from "next";
import OrganisersPage from "@/components/organisers/OrganisersPage";
import { ORGANISERS_LEDE } from "@/components/organisers/organisers-content";
import { staticPageMetadata } from "@/lib/share-metadata";

/** Its own title and description (the page's lede), with a canonical URL (no query string) and link preview (lib/share-metadata.ts). */
export function generateMetadata(_props: PageProps<"/organisers/apply">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: "Create Your Event | Sheltüh", description: ORGANISERS_LEDE, path: "/organisers/apply" }, parent);
}

export default function OrganiserApplyPage() {
  return <OrganisersPage />;
}
