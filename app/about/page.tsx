import type { Metadata, ResolvingMetadata } from "next";
import ContentPage, { ContentSection } from "@/components/ContentPage";
import { ButtonLink } from "@/components/ui/Button";
import { ORGANISERS_HREF } from "@/lib/organiser-nav";
import { staticPageMetadata } from "@/lib/share-metadata";

/** Its own title and description, with a canonical URL (no query string) and link preview (lib/share-metadata.ts). */
export function generateMetadata(_props: PageProps<"/about">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: "About — Sheltüh", description: "Good nights get found too late, and it’s hard to go alone. Sheltüh puts what’s on and who’s going in one place.", path: "/about" }, parent);
}

export default function AboutPage() {
  return (
    <ContentPage
      eyebrow="About"
      title="A guide to Australia’s creative rooms"
    >
      <ContentSection title="Why we exist">
        <p>Good nights get found too late, and it’s hard to go alone. Sheltüh puts what’s on and who’s going in one place.</p>
      </ContentSection>
      <ContentSection title="Curated, not scraped">
        <p>Every organiser is checked by a person before they can publish.</p>
      </ContentSection>
      <ContentSection title="Honest prices">
        <p>The price you see is what you pay. Free events stay free.</p>
      </ContentSection>
      <ContentSection title="Have something on?">
        <div>
          <ButtonLink href={ORGANISERS_HREF}>Sell tickets on Sheltüh</ButtonLink>
        </div>
      </ContentSection>
      <ContentSection title="Credits">
        <p>
          Suburb centres derived from Australian Bureau of Statistics,{" "}
          <a href="https://data.gov.au/data/dataset/9c172870-f5e5-4d5b-82bf-51488ed6baf3">
            ASGS Edition 4 (2026) Suburbs and Localities
          </a>
          , licensed under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. We changed
          the data: each suburb is reduced to one centre point, a few centres are moved, and water-only
          localities are left out.
        </p>
      </ContentSection>
    </ContentPage>
  );
}
