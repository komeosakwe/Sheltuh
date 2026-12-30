import type { Metadata, ResolvingMetadata } from "next";
import { Suspense } from "react";
import SceneMap from "@/components/SceneMap";
import { staticPageMetadata } from "@/lib/share-metadata";

// The page is Nearby (the audit: "Map" names the screen, not the goal); its address stays /map.
/** Its own title and description, with a canonical URL (no query string) and link preview (lib/share-metadata.ts). */
export function generateMetadata(_props: PageProps<"/map">, parent: ResolvingMetadata): Promise<Metadata> {
  return staticPageMetadata({ title: "Nearby — Sheltüh", description: "Find creative events near you on a map, and get tickets on Sheltüh.", path: "/map" }, parent);
}

export default function MapPage() {
  return (
    // The rules' content column (up to 1440px, margins 16 / 32 / 64), as the other redesigned pages.
    <div className="page-container flex flex-col gap-8 pt-12 pb-16 lg:pt-16 lg:pb-24">
      {/* The map reads the address's filters (useSearchParams), so the server's HTML holds this fallback, not the map.
          Its h1 is the map's own words, unseen, so the page has its heading before the map loads; the map's own
          h1 replaces it. */}
      <Suspense
        fallback={
          <>
            <h1 className="sr-only">Sheltüh near you.</h1>
            <p className="text-sm text-muted">Loading&hellip;</p>
          </>
        }
      >
        <SceneMap />
      </Suspense>
    </div>
  );
}
