import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import LiveOrganiserProfile from "@/components/organisers/LiveOrganiserProfile";
import { OrganiserProfileFrame } from "@/components/organisers/OrganiserProfileLayout";
import OrganiserProfileView from "@/components/organisers/OrganiserProfileView";
import JsonLd from "@/components/seo/JsonLd";
import { isApiConfigured } from "@/lib/api/client";
import { organiserJsonLd } from "@/lib/organiser-json-ld";
import { organiserProfilePath } from "@/lib/organiser-profile";
import { getSampleOrganiser } from "@/lib/sample-organisers";
import { readLiveOrganiserPage } from "@/lib/server/event-page";
import { liveOrganiserMetadata } from "@/lib/server/share-metadata";
import { ORGANISER_NOT_FOUND_METADATA, organiserMetadata, siteOrigin } from "@/lib/share-metadata";

// The segment is the organiser's address (their slug, /organisers/mkay-presents) or, as it always was, their
// id: docs/architecture.md, "Organiser addresses".
//
// Live: the metadata is read server-side (lib/server/share-metadata.ts, an
// approved organiser only), so a shared link has the organiser's name, bio and
// canonical URL (the slug's address). Anything else is the same noindex "not
// available"; a database error the plain "Organiser" title.
// Demo: the sample organiser's, the same way (its ids are already slugs). The
// preview image is the segment's own opengraph-image / twitter-image (the
// organiser's card), so no `images` here (Next ignores the file when there are some).
export async function generateMetadata({ params }: PageProps<"/organisers/[organiserId]">): Promise<Metadata> {
  const { organiserId } = await params;
  if (isApiConfigured) return liveOrganiserMetadata(organiserId);
  const sample = getSampleOrganiser(organiserId);
  return sample ? organiserMetadata({ ...sample.profile, organiserId }, siteOrigin()) : ORGANISER_NOT_FOUND_METADATA;
}

export default async function OrganiserProfilePage({ params }: PageProps<"/organisers/[organiserId]">) {
  const { organiserId: segment } = await params;

  // Demo mode: the organisers of the sample events (lib/sample-organisers.ts). Anything else is a 404 (not-found.tsx).
  if (!isApiConfigured) {
    const sample = getSampleOrganiser(segment);
    if (!sample) notFound();
    return (
      <OrganiserProfileFrame>
        <OrganiserProfileView profile={sample.profile} upcoming={sample.upcoming} past={sample.past} />
      </OrganiserProfileFrame>
    );
  }

  // An approved organiser's profile is rendered here, as GET /api/organisers/{id or slug}/profile answers it
  // (lib/server/event-page.ts), so a search engine reads it in the HTML, and loaded again in the browser
  // (components/organisers/LiveOrganiserProfile.tsx). Rendered for each request, never cached: a profile that is
  // taken down is gone from the next request on.
  const read = await readLiveOrganiserPage(segment);
  if (read.status === "found") {
    const { organiserId, slug } = read.value;
    // Their old address (the id): a permanent (308) redirect to their slug's, once they have one.
    if (slug && segment !== slug) permanentRedirect(organiserProfilePath(organiserId, slug));
    // key: moving to another organiser starts afresh.
    return (
      <>
        {/* Their structured data (lib/organiser-json-ld.ts), from the same read the page shows. */}
        <JsonLd data={organiserJsonLd(read.value, siteOrigin())} />
        <LiveOrganiserProfile
          key={organiserId}
          organiserId={organiserId}
          initial={{ profile: read.value, renderedAt: read.readAt }}
        />
      </>
    );
  }
  // Unknown, or not approved (pending, rejected, taken down): a 404 (not-found.tsx).
  if (read.status === "not-found") notFound();
  // The read failed: the page as it always was, loading in the browser (its route takes the id or the slug), which
  // shows "not available", the error or the profile.
  return <LiveOrganiserProfile key={segment} organiserId={segment} />;
}
