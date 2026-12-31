import { describe, expect, it } from "vitest";
import { breadcrumbJsonLd, eventBreadcrumb } from "@/lib/event-breadcrumb";
import { categoryCrumb } from "@/lib/listing-pages";
import { organiserJsonLd } from "@/lib/organiser-json-ld";
import { posterAlt } from "@/lib/poster-alt";
import { moreEvents } from "@/lib/similar-events";
import { sampleEvents } from "@/lib/sample-events";
import type { PublicOrganiserProfile } from "@/lib/api/types";
import type { SheltuhEvent } from "@/lib/types";

/**
 * The event page's search pieces (SEO spec, 31 Dec 2026; live audit M4): its breadcrumb and BreadcrumbList, the
 * photo's alt text, the "More events" fallback, and the organiser page's Organization data.
 */

const NOW = new Date("2026-09-01T00:00:00.000Z");

function sample(slug: string): SheltuhEvent {
  const event = sampleEvents.find((e) => e.slug === slug);
  if (!event) throw new Error(`no sample ${slug}`);
  return event;
}

describe("the breadcrumb", () => {
  it("Home › the category's Australia page › the event", () => {
    expect(eventBreadcrumb({ category: "live-music", title: "Neon Static", slug: "neon-static" })).toEqual([
      { name: "Home", href: "/" },
      { name: "Live music", href: "/live-music" },
      { name: "Neon Static", href: "/events/neon-static" },
    ]);
  });

  it("names each category's page in sentence case; a retired one is every event's list", () => {
    expect(["fashion", "art", "live-music", "pop-up", "third-space"].map((c) => categoryCrumb(c))).toEqual([
      { name: "Fashion", href: "/fashion" },
      { name: "Art", href: "/art" },
      { name: "Live music", href: "/live-music" },
      { name: "Pop-ups", href: "/pop-ups" },
      { name: "Third spaces", href: "/third-spaces" },
    ]);
    expect(categoryCrumb("workshop")).toEqual({ name: "Events", href: "/events" });
  });

  it("as BreadcrumbList JSON-LD with absolute links (paths without an origin)", () => {
    const crumbs = eventBreadcrumb({ category: "art", title: "Open Studio", slug: "open-studio" });
    expect(breadcrumbJsonLd(crumbs, "https://sheltuh.test")).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: "https://sheltuh.test/" },
        { "@type": "ListItem", position: 2, name: "Art", item: "https://sheltuh.test/art" },
        { "@type": "ListItem", position: 3, name: "Open Studio", item: "https://sheltuh.test/events/open-studio" },
      ],
    });
    expect((breadcrumbJsonLd(crumbs, undefined).itemListElement as { item: string }[])[1].item).toBe("/art");
  });
});

describe("the photo's alt text", () => {
  const base = { title: "THREAD IV", venueName: "Little Homey", venueAddress: "12 Sydney Rd", suburb: "Brunswick", state: "VIC" as const };

  it("names the event and its venue", () => {
    expect(posterAlt(base)).toBe("Poster for THREAD IV at Little Homey");
  });

  it("a venue that's only its street address says the suburb instead; with neither, just the event", () => {
    expect(posterAlt({ ...base, venueName: "12 Sydney Rd" })).toBe("Poster for THREAD IV in Brunswick");
    expect(posterAlt({ ...base, venueName: "", venueAddress: "", suburb: "" })).toBe("Poster for THREAD IV");
  });
});

describe("More events (nothing near)", () => {
  it("the category's others first, then the rest, soonest first in each; never this event, its organiser's or an ended one", () => {
    const current = { ...sample("neon-static"), organiserId: "org-1" };
    const at = (id: string, category: SheltuhEvent["category"], startsAt: string, organiserId = "org-2"): SheltuhEvent => ({
      ...current,
      id,
      slug: id,
      title: id,
      category,
      organiserId,
      startsAt,
      endsAt: undefined,
      group: undefined,
    });
    const candidates = [
      at("art-soon", "art", "2026-09-02T09:00:00.000Z"),
      at("music-later", "live-music", "2026-10-01T09:00:00.000Z"),
      at("music-soon", "live-music", "2026-09-05T09:00:00.000Z"),
      at("own", "live-music", "2026-09-03T09:00:00.000Z", "org-1"),
      at("ended", "live-music", "2026-08-01T09:00:00.000Z"),
      current,
      at("music-soon", "live-music", "2026-09-05T09:00:00.000Z"),
    ];
    expect(moreEvents(current, candidates, NOW).map((e) => e.id)).toEqual(["music-soon", "music-later", "art-soon"]);
  });
});

describe("the organiser page's structured data", () => {
  const profile: PublicOrganiserProfile = {
    organiserId: "8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11",
    displayName: "Static Collective",
    description: "**Warehouse** gigs\n\nin Collingwood.",
    categories: [],
    socialLinks: { instagram: "https://www.instagram.com/static", x: "http://x.com/insecure" },
    websiteUrl: "https://static.example",
    memberSince: "2026-01",
    logoUrl: "/api/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11/logo?v=3",
    upcomingEvents: [],
    recentEvents: [],
  };

  it("an Organization with their page, plain-text bio, logo and https profiles", () => {
    expect(organiserJsonLd(profile, "https://sheltuh.test")).toEqual({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Static Collective",
      url: "https://sheltuh.test/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11",
      description: "Warehouse gigs in Collingwood.",
      logo: "https://sheltuh.test/api/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11/logo?v=3",
      sameAs: ["https://static.example", "https://www.instagram.com/static"],
    });
  });

  it("their page is the slug's address once they have one (the id's 308s there)", () => {
    expect(organiserJsonLd({ ...profile, slug: "static-collective" }, "https://sheltuh.test").url).toBe(
      "https://sheltuh.test/organisers/static-collective",
    );
  });

  it("leaves out what they don't have", () => {
    const bare = organiserJsonLd({ ...profile, description: "", logoUrl: undefined, websiteUrl: undefined, socialLinks: {} }, undefined);
    expect(bare).toEqual({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Static Collective",
      url: "/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11",
    });
  });
});
