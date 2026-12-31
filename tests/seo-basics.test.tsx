import { existsSync } from "node:fs";
import path from "node:path";
import type { Metadata, ResolvingMetadata } from "next";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateMetadata as aboutMetadata } from "@/app/about/page";
import { generateMetadata as eventMetadataOf } from "@/app/events/[slug]/page";
import { generateMetadata as eventsMetadata } from "@/app/events/page";
import { generateMetadata as helpMetadata } from "@/app/help/page";
import MapPage, { generateMetadata as mapMetadata } from "@/app/map/page";
import { generateMetadata as applyMetadata } from "@/app/organisers/apply/page";
import { generateMetadata as organisersMetadata } from "@/app/organisers/page";
import DiscoverPage from "@/app/page";
import { generateMetadata as privacyMetadata } from "@/app/privacy/page";
import { generateMetadata as purchaseTermsMetadata } from "@/app/purchase-terms/page";
import { generateMetadata as refundsMetadata } from "@/app/refunds/page";
import { generateMetadata as termsMetadata } from "@/app/terms/page";
import JsonLd from "@/components/seo/JsonLd";
import { SHELTUH_SOCIALS } from "@/lib/contact";
import { eventMetadata, eventPageTitle, type EventShareFields } from "@/lib/share-metadata";
import { SITE_LOGO_PATH, siteJsonLd } from "@/lib/site-json-ld";

/*
 * Search basics: a canonical URL (and og:url) without the query string on every static public page, each with its
 * own description; the home page's Organization and WebSite data; and a title of its own for an event whose title
 * another published event shares.
 */

// Demo mode: the sample data, never the database.
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: false,
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

const SITE_DESCRIPTION = "Sheltüh is a curated guide.";
const SITE_IMAGE = { url: "https://sheltuh.test/opengraph-image?x", width: 1200, height: 630, alt: "Sheltüh" };
const parent = () =>
  Promise.resolve({
    title: { absolute: "Sheltüh — Creative events across Australia", template: null },
    description: SITE_DESCRIPTION,
    openGraph: { images: [SITE_IMAGE] },
    twitter: { images: [SITE_IMAGE] },
  }) as unknown as ResolvingMetadata;
const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) };

type StaticMetadata = (p: typeof props, parent: ResolvingMetadata) => Promise<Metadata>;
const STATIC_PAGES: [string, string, StaticMetadata][] = [
  ["/events", "Events in Australia: What’s On & Tickets | Sheltüh", eventsMetadata],
  ["/about", "About — Sheltüh", aboutMetadata],
  ["/map", "Nearby — Sheltüh", mapMetadata],
  ["/help", "Help & FAQs — Sheltüh", helpMetadata],
  ["/organisers", "Event Ticketing Platform Australia: Sell Tickets | Sheltüh", organisersMetadata],
  ["/organisers/apply", "Create Your Event | Sheltüh", applyMetadata],
  ["/privacy", "Privacy Policy — Sheltüh", privacyMetadata],
  ["/terms", "Terms of Use — Sheltüh", termsMetadata],
  ["/refunds", "Request a refund — Sheltüh", refundsMetadata],
  ["/purchase-terms", "Purchase Terms — Sheltüh", purchaseTermsMetadata],
];

describe("static public pages", () => {
  it.each(STATIC_PAGES)("%s: its title, a canonical and og:url without any query string, and the site's share image", async (pagePath, title, metadataOf) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const metadata = await metadataOf(props, parent());
    const url = `https://sheltuh.test${pagePath}`;
    expect(metadata.title).toBe(title);
    expect(metadata.alternates).toEqual({ canonical: url });
    expect(metadata.openGraph).toMatchObject({ type: "website", url, title, siteName: "Sheltüh", locale: "en_AU", images: [SITE_IMAGE] });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image", title, images: [SITE_IMAGE] });
  });

  it("each has a description of its own, never the site's generic one", async () => {
    const descriptions = await Promise.all(STATIC_PAGES.map(async ([, , metadataOf]) => (await metadataOf(props, parent())).description));
    for (const description of descriptions) {
      expect(description).toBeTruthy();
      expect(description).not.toBe(SITE_DESCRIPTION);
      expect((description ?? "").length).toBeLessThanOrEqual(160);
    }
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  it("without a configured origin the canonical stays a path, for metadataBase to resolve", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    const metadata = await eventsMetadata(props, parent());
    expect(metadata.alternates).toEqual({ canonical: "/events" });
  });
});

describe("the home page's Organization and WebSite data", () => {
  it("names Sheltüh and its plain spelling, with the supplied wordmark and exactly the footer's social links", () => {
    const data = siteJsonLd("https://sheltuh.test");
    expect(data).toEqual({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Organization",
          "@id": "https://sheltuh.test/#organization",
          name: "Sheltüh",
          alternateName: "Sheltuh",
          url: "https://sheltuh.test/",
          logo: "https://sheltuh.test/brand/sheltuh-wordmark.svg",
          sameAs: SHELTUH_SOCIALS.map((social) => social.href),
        },
        {
          "@type": "WebSite",
          "@id": "https://sheltuh.test/#website",
          name: "Sheltüh",
          alternateName: "Sheltuh",
          url: "https://sheltuh.test/",
          inLanguage: "en-AU",
          publisher: { "@id": "https://sheltuh.test/#organization" },
        },
      ],
    });
    expect(SHELTUH_SOCIALS.map((social) => social.href)).toEqual([
      "https://www.linkedin.com/company/sheltuh/",
      "https://www.instagram.com/findsheltuh/",
    ]);
    expect(existsSync(path.join(process.cwd(), "public", SITE_LOGO_PATH))).toBe(true);
  });

  it("is rendered on the home page (demo too)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const page = (await DiscoverPage()) as ReactElement<{ children: ReactNode }>;
    const children = Array.isArray(page.props.children) ? page.props.children : [page.props.children];
    const jsonLd = children.find((child) => isValidElement(child) && child.type === JsonLd) as ReactElement<{ data: unknown }>;
    expect(jsonLd.props.data).toEqual(siteJsonLd("https://sheltuh.test"));
  });
});

describe("an event page's title", () => {
  const event: EventShareFields = {
    slug: "malcolm-todd-perth",
    title: "Malcolm Todd",
    description: "Live.",
    venueName: "Metro City",
    suburb: "Northbridge",
    state: "WA",
    timeZone: "Australia/Perth",
    // Sat 14 Feb 2027, 8 pm in Perth.
    startsAt: "2027-02-14T12:00:00.000Z",
  };

  it("one of its own: the title alone, as before", () => {
    expect(eventPageTitle(event)).toBe("Malcolm Todd — Sheltüh");
    expect(eventPageTitle({ ...event, titleShared: false })).toBe("Malcolm Todd — Sheltüh");
  });

  it("a title another event shares: its suburb and short date, in its own zone", () => {
    expect(eventPageTitle({ ...event, titleShared: true })).toBe("Malcolm Todd, Northbridge · Sun 14 Feb — Sheltüh");
    // 11:30 pm Sat in Perth is already Sunday in Melbourne: the event's own day.
    expect(eventPageTitle({ ...event, titleShared: true, startsAt: "2027-02-13T15:30:00.000Z" })).toBe(
      "Malcolm Todd, Northbridge · Sat 13 Feb — Sheltüh",
    );
  });

  it("doesn't name the suburb twice when the title already does, nor a state after it", () => {
    expect(eventPageTitle({ ...event, title: "Thrift Society Perth", suburb: "Perth", titleShared: true })).toBe(
      "Thrift Society Perth · Sun 14 Feb — Sheltüh",
    );
    expect(eventPageTitle({ ...event, suburb: "Richmond NSW", state: "NSW", timeZone: "Australia/Sydney", titleShared: true })).toBe(
      "Malcolm Todd, Richmond · Sun 14 Feb — Sheltüh",
    );
    expect(eventPageTitle({ ...event, suburb: "", titleShared: true })).toBe("Malcolm Todd · Sun 14 Feb — Sheltüh");
  });

  it("the metadata's title, og:title and twitter:title all match", () => {
    const metadata = eventMetadata({ ...event, titleShared: true }, "https://sheltuh.test");
    const title = "Malcolm Todd, Northbridge · Sun 14 Feb — Sheltüh";
    expect(metadata.title).toBe(title);
    expect(metadata.openGraph).toMatchObject({ title });
    expect(metadata.twitter).toMatchObject({ title });
  });

  it("demo: sample events have titles of their own, so their titles are unchanged", async () => {
    const metadata = await eventMetadataOf({ params: Promise.resolve({ slug: "neon-static" }) });
    expect(metadata.title).toBe("Neon Static — Sheltüh");
  });
});

describe("/map's heading", () => {
  it("the server's HTML (the map's loading fallback) has the map's own headline, its h1", () => {
    const page = MapPage() as ReactElement<{ children: ReactElement<{ fallback: ReactNode }> }>;
    const html = renderToStaticMarkup(<>{page.props.children.props.fallback}</>);
    expect(html).toMatch(/^<header class="flex flex-col"><h1 class="display-l break-words lg:display-xl">.*Sheltuh near you\..*<\/h1><\/header>/);
  });
});
