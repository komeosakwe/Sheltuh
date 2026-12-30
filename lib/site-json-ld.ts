import { SHELTUH_SOCIALS } from "./contact";
import type { JsonLdObject } from "./event-json-ld";
import { absoluteUrl, SITE_NAME } from "./share-metadata";

/**
 * The home page's structured data (schema.org `Organization` and `WebSite`, as JSON-LD): who runs the site, its
 * plain spelling ("Sheltuh", for searches without the umlaut), its logo (the supplied wordmark) and its own social
 * accounts, the ones the footer links to (lib/contact.ts). `origin` (the configured site origin) makes its links
 * absolute; without one they stay paths, as the page's canonical does.
 */

/** The plain spelling, wherever an umlaut can't be used. */
export const SITE_PLAIN_NAME = "Sheltuh";

/** The supplied wordmark (components/brand/marks.ts). */
export const SITE_LOGO_PATH = "/brand/sheltuh-wordmark.svg";

export function siteJsonLd(origin: string | undefined): JsonLdObject {
  const url = absoluteUrl("/", origin);
  const organisation = `${url}#organization`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": organisation,
        name: SITE_NAME,
        alternateName: SITE_PLAIN_NAME,
        url,
        logo: absoluteUrl(SITE_LOGO_PATH, origin),
        sameAs: SHELTUH_SOCIALS.map((social) => social.href),
      },
      {
        "@type": "WebSite",
        "@id": `${url}#website`,
        name: SITE_NAME,
        alternateName: SITE_PLAIN_NAME,
        url,
        inLanguage: "en-AU",
        publisher: { "@id": organisation },
      },
    ],
  };
}
