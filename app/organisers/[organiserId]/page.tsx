import type { Metadata } from "next";
import { notFound } from "next/navigation";
import LiveOrganiserProfile from "@/components/organisers/LiveOrganiserProfile";
import { OrganiserProfileFrame } from "@/components/organisers/OrganiserProfileLayout";
import OrganiserProfileView from "@/components/organisers/OrganiserProfileView";
import JsonLd from "@/components/seo/JsonLd";
import { isApiConfigured } from "@/lib/api/client";
import { organiserJsonLd } from "@/lib/organiser-json-ld";
import { getSampleOrganiser } from "@/lib/sample-organisers";
import { readLiveOrganiserPage } from "@/lib/server/event-page";
import { liveOrganiserMetadata } from "@/lib/server/share-metadata";
import { ORGANISER_NOT_FOUND_METADATA, organiserMetadata, siteOrigin } from "@/lib/share-metadata";

// Live: the metadata is read server-side (lib/server/share-metadata.ts, an
// approved organiser only), so a shared link has the organiser's name, bio and
// canonical URL. Anything else is the same noindex "not available"; a database
// error the plain "Organiser" title.
// Demo: the sample organiser's, the same way. The preview image is the
// segment's own opengraph-image / twitter-image (the organiser's card), so no
// `images` here (Next ignores the file when there are some).
export async function generateMetadata({ params }: PageProps<"/organisers/[organiserId]">): Promise<Metadata> {
  const { organiserId } = await params;
  if (isApiConfigured) return liveOrganiserMetadata(organiserId);
  const sample = getSampleOrganiser(organiserId);
  return sample ? organiserMetadata({ ...sample.profile, organiserId }, siteOrigin()) : ORGANISER_NOT_FOUND_METADATA;
}

export default async function OrganiserProfilePage({ params }: PageProps<"/organisers/[organiserId]">) {
  const { organiserId } = await params;

  // Demo mode: the organisers of the sample events (lib/sample-organisers.ts).
  if (!isApiConfigured) {
    const sample = getSampleOrganiser(organiserId);
    // A real 404, with this segment's "isn't available" page (not-found.tsx).
    if (!sample) notFound();
    return (
      <OrganiserProfileFrame>
        <OrganiserProfileView profile={sample.profile} upcoming={sample.upcoming} past={sample.past} />
      </OrganiserProfileFrame>
    );
  }

  // An approved organiser's profile is rendered here, as GET /api/organisers/{id}/profile answers it
  // (lib/server/event-page.ts), so a search engine reads it in the HTML, and loaded again in the browser
  // (components/organisers/LiveOrganiserProfile.tsx). No approved organiser with this id (pending, rejected,
  // suspended, unknown) is a real 404 with this segment's "isn't available" page (not-found.tsx). A read that
  // failed is the page as it always was: it loads in the browser, which shows the profile, "not available" or the
  // error. Rendered for each request, never cached: a profile that is taken down is gone from the next request on.
  // key: moving to another organiser starts afresh.
  const read = await readLiveOrganiserPage(organiserId);
  if (read.status === "not-found") notFound();
  return (
    <>
      {/* Their structured data (lib/organiser-json-ld.ts), from the same read the page shows. */}
      {read.status === "found" && <JsonLd data={organiserJsonLd(read.value, siteOrigin())} />}
      <LiveOrganiserProfile
        key={organiserId}
        organiserId={organiserId}
        initial={read.status === "found" ? { profile: read.value, renderedAt: read.readAt } : undefined}
      />
    </>
  );
}
