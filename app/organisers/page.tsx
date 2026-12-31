import type { Metadata, ResolvingMetadata } from "next";
import OrganisersLanding from "@/components/organisers/landing/OrganisersLanding";
import { LANDING_DESCRIPTION, LANDING_TITLE } from "@/components/organisers/landing/landing-content";
import { ORGANISERS_HREF } from "@/lib/organiser-nav";
import { staticPageMetadata } from "@/lib/share-metadata";

/** The search plan's title and description, with a canonical URL (no query string) and link preview (lib/share-metadata.ts). */
export function generateMetadata(_props: PageProps<"/organisers">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: LANDING_TITLE, description: LANDING_DESCRIPTION, path: ORGANISERS_HREF }, parent);
}

/** The For organisers page: static, and readable signed out. An organiser's own page is /organisers/[organiserId]. */
export default function OrganisersPage() {
  return <OrganisersLanding />;
}
