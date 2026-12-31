import type { PublicOrganiserProfile } from "./api/types";
import type { JsonLdObject } from "./event-json-ld";
import { plainText } from "./formatted-text";
import { absoluteUrl, plainExcerpt } from "./share-metadata";

/**
 * An organiser profile's structured data (schema.org `Organization`, as JSON-LD): who they are, their page, their
 * logo and their own website and social profiles (`sameAs`), all as the page shows them. Organisers are collectives,
 * venues and brands, so Organization rather than Person.
 */

/** Longest description sent, as an event's (lib/event-json-ld.ts). */
const DESCRIPTION_MAX = 5000;

export function organiserJsonLd(profile: PublicOrganiserProfile, origin: string | undefined): JsonLdObject {
  const description = plainExcerpt(plainText(profile.description), DESCRIPTION_MAX);
  const sameAs = [profile.websiteUrl, ...Object.values(profile.socialLinks)].filter(
    (url): url is string => typeof url === "string" && /^https:\/\//i.test(url),
  );
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: profile.displayName,
    url: absoluteUrl(`/organisers/${encodeURIComponent(profile.organiserId)}`, origin),
    ...(description ? { description } : {}),
    ...(profile.logoUrl ? { logo: absoluteUrl(profile.logoUrl, origin) } : {}),
    ...(sameAs.length > 0 ? { sameAs: [...new Set(sameAs)] } : {}),
  };
}
