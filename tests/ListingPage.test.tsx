// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Metadata, ResolvingMetadata } from "next";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as artRoute from "@/app/art/page";
import * as fashionRoute from "@/app/fashion/page";
import * as freeRoute from "@/app/free/page";
import * as liveMusicRoute from "@/app/live-music/page";
import * as popUpsRoute from "@/app/pop-ups/page";
import * as thirdSpacesRoute from "@/app/third-spaces/page";
import ListingPage from "@/components/events/ListingPage";
import { isFreeEvent, isUpcomingEvent } from "@/lib/data";
import { categoryPagePath, EVENTS_PAGE_COPY, LISTING_PAGE_PATHS, LISTING_PAGES, listingPage, type ListingPage as Listing, type ListingSlug } from "@/lib/listing-pages";
import { isRecentlyEnded } from "@/lib/recent-events";
import { sampleEvents } from "@/lib/sample-events";
import { EVENT_CATEGORIES, RETIRED_EVENT_CATEGORIES, type SheltuhEvent } from "@/lib/types";

/**
 * The Australia pages (app/{slug}/page.tsx, components/events/ListingPage.tsx, lib/listing-pages.ts), demo mode:
 * their addresses, the SEO spec's words, the listing with the category (or Free) fixed and upcoming events only,
 * and the links between them. Live mode's server read: tests/ListingPageLive.test.tsx.
 */

const NOW = new Date("2026-09-30T02:00:00.000Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Route = {
  revalidate: number;
  generateMetadata: (props: never, parent: ResolvingMetadata) => Promise<Metadata>;
  default: () => ReactElement<{ page: Listing }>;
};
const ROUTES: Record<ListingSlug, Route> = {
  fashion: fashionRoute,
  art: artRoute,
  "live-music": liveMusicRoute,
  "pop-ups": popUpsRoute,
  "third-spaces": thirdSpacesRoute,
  free: freeRoute,
};
const parent = Promise.resolve({}) as ResolvingMetadata;
const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) } as never;

const upcoming = sampleEvents.filter((e) => isUpcomingEvent(e, NOW));
const ended = sampleEvents.filter((e) => isRecentlyEnded(e, NOW));
const belongs = (page: Listing) => (e: SheltuhEvent) =>
  (page.category === "all" || e.category === page.category) && (page.pricing !== "free" || isFreeEvent(e));

async function renderPage(slug: ListingSlug) {
  render(await ListingPage({ page: listingPage(slug) }));
  await screen.findByText(/^Showing \d+ of \d+ events$/, { selector: "p:not([role='status'])" });
}

describe("lib/listing-pages", () => {
  it("a page per offered category, at a root slug in its own words, then Free; retired categories have none", () => {
    expect(LISTING_PAGES.map((page) => [page.slug, page.path, page.label, page.category, page.pricing])).toEqual([
      ["fashion", "/fashion", "Fashion", "fashion", "all"],
      ["art", "/art", "Art", "art", "all"],
      ["live-music", "/live-music", "Music", "live-music", "all"],
      ["pop-ups", "/pop-ups", "Pop Ups", "pop-up", "all"],
      ["third-spaces", "/third-spaces", "Third Spaces", "third-space", "all"],
      ["free", "/free", "Free", "all", "free"],
    ]);
    expect(LISTING_PAGES.slice(0, -1).map((page) => page.category)).toEqual(EVENT_CATEGORIES.map((c) => c.value));
    expect(LISTING_PAGE_PATHS).toEqual(["/fashion", "/art", "/live-music", "/pop-ups", "/third-spaces", "/free"]);
    for (const retired of RETIRED_EVENT_CATEGORIES) expect(categoryPagePath(retired.value), retired.value).toBeUndefined();
    expect(categoryPagePath("all")).toBeUndefined();
    expect(categoryPagePath("live-music")).toBe("/live-music");
    expect(categoryPagePath("pop-up")).toBe("/pop-ups");
  });

  it("has the spec's words, with 'get tickets' where it said 'book' or 'save your spot', and ' | Sheltüh' on each title", () => {
    expect(Object.fromEntries(LISTING_PAGES.map((p) => [p.slug, [p.title, p.description, p.heading, p.intro]]))).toEqual({
      fashion: [
        "Fashion Events in Australia: Shows & Tickets | Sheltüh",
        "Find runway shows and fashion events across Australia. See who’s going and get tickets on Sheltüh.",
        "Fashion events in Australia",
        "Runways, launches and shows from the people making Australian fashion. Get your seat before the recap hits your feed.",
      ],
      art: [
        "Art Events & Exhibitions in Australia | Sheltüh",
        "Find art events and exhibitions across Australia. See what’s on, see who’s going and get tickets on Sheltüh.",
        "Art events in Australia",
        "Openings, exhibitions and artist-run nights. You don’t need to know anyone to walk in.",
      ],
      "live-music": [
        "Live Music in Australia: Events & Tickets | Sheltüh",
        "Find live music across Australia, from intimate rooms to big nights out. See who’s going and get tickets on Sheltüh.",
        "Live music in Australia",
        "Small rooms, big nights and artists worth hearing first. See who’s going and get tickets.",
      ],
      "pop-ups": [
        "Pop-Ups & Markets in Australia | Sheltüh",
        "Find pop-ups and markets across Australia. See what’s on, see who’s going and plan your weekend on Sheltüh.",
        "Pop-ups and markets in Australia",
        "Here for a weekend, then gone. Find them while they’re still open.",
      ],
      "third-spaces": [
        "Third Spaces & Community Events in Australia | Sheltüh",
        "Find third spaces and community events across Australia. Meet people outside home and work, and see who’s going on Sheltüh.",
        "Third spaces and community events in Australia",
        "A third space is somewhere that isn’t home or work, where you can just show up.",
      ],
      free: [
        "Free Events in Australia: What’s On | Sheltüh",
        "Find free events across Australia, from art and music to pop-ups and community nights. See who’s going and get tickets on Sheltüh.",
        "Free events in Australia",
        "Good nights out that cost nothing to get into. Get tickets and bring someone.",
      ],
    });
    for (const page of [...LISTING_PAGES, EVENTS_PAGE_COPY]) {
      expect(`${page.description} ${page.intro}`, page.title).not.toMatch(/book your|save your spot/i);
    }
    expect(EVENTS_PAGE_COPY.intro).toBe(
      "Music, art, fashion, pop-ups and the places in between. See who’s going, get tickets and bring your people.",
    );
  });
});

const BY_SLUG = LISTING_PAGES.map((page) => [page.slug, page] as const);

describe("the Australia pages' routes", () => {
  it.each(BY_SLUG)("%s: a static folder of its own, cached as the home is, rendering its page", (slug, page) => {
    expect(existsSync(path.join(process.cwd(), "app", slug, "page.tsx"))).toBe(true);
    const route = ROUTES[slug];
    expect(route.revalidate).toBe(60);
    expect(route.default().props.page).toBe(page);
  });

  it.each(BY_SLUG)("%s: its own title, description, canonical and link preview", async (slug, page) => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const metadata = await ROUTES[slug].generateMetadata(props, parent);
    expect(metadata.title).toBe(page.title);
    expect(metadata.description).toBe(page.description);
    expect(metadata.alternates?.canonical).toBe(`https://sheltuh.test${page.path}`);
    expect(metadata.openGraph).toMatchObject({ url: `https://sheltuh.test${page.path}`, title: page.title, description: page.description });
  });

  it.each(BY_SLUG)("%s: indexed while it has upcoming events, noindex (links followed) while it has none", async (slug, page) => {
    const metadata = await ROUTES[slug].generateMetadata(props, parent);
    if (upcoming.some(belongs(page))) expect(metadata.robots, slug).toBeUndefined();
    else expect(metadata.robots, slug).toEqual({ index: false, follow: true });
  });

  it("once every sample event has ended, every page is noindex but keeps its words and canonical", async () => {
    vi.setSystemTime(new Date("2099-01-01T00:00:00.000Z"));
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    for (const [slug, page] of BY_SLUG) {
      const metadata = await ROUTES[slug].generateMetadata(props, parent);
      expect(metadata.robots, slug).toEqual({ index: false, follow: true });
      expect(metadata.title, slug).toBe(page.title);
      expect(metadata.alternates?.canonical, slug).toBe(`https://sheltuh.test${page.path}`);
    }
  });

  it("at this clock, some pages have upcoming sample events (indexed)", () => {
    expect(LISTING_PAGES.filter((page) => upcoming.some(belongs(page))).length).toBeGreaterThan(0);
  });

  it("the old /whats-on route is gone (next.config.ts redirects its addresses)", () => {
    expect(existsSync(path.join(process.cwd(), "app", "whats-on"))).toBe(false);
  });
});

describe("an Australia page (demo)", () => {
  it("there are recently ended sample events to leave out at this clock", () => {
    expect(ended.length).toBeGreaterThan(0);
  });

  it.each(BY_SLUG)("%s: the spec's heading and intro, and its upcoming events only", async (slug, page) => {
    const shown = upcoming.filter(belongs(page));
    await renderPage(slug);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent(page.heading);
    expect(h1).toHaveClass("display-l");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(page.intro).tagName).toBe("P");
    expect(screen.getByText("Events · Australia")).toBeInTheDocument();
    expect(screen.getByText(`Showing ${shown.length} of ${shown.length} events`, { selector: "p:not([role='status'])" })).toBeInTheDocument();
    expect(document.querySelectorAll("[data-event-card]")).toHaveLength(shown.length);
    const titles = new Set(shown.map((e) => e.title));
    // Nothing that has ended, of this page's or any other, and nothing of another page's.
    for (const other of [...ended, ...upcoming.filter((e) => !belongs(page)(e))].filter((e) => !titles.has(e.title))) {
      expect(screen.queryByText(other.title), other.title).toBeNull();
    }
  });

  it("a category page has no Category field; Reset filters keeps the category", async () => {
    await renderPage("art");
    expect(screen.queryByLabelText("Category")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Paid" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Reset filters" })[0]);
    const art = upcoming.filter((e) => e.category === "art");
    expect(screen.getByText(`Showing ${art.length} of ${art.length} events`, { selector: "p:not([role='status'])" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
  });

  it("/free has the Category field but no Price; Reset filters keeps it free", async () => {
    const free = upcoming.filter(isFreeEvent);
    expect(free.length).toBeGreaterThan(0);
    await renderPage("free");
    expect(screen.queryByRole("group", { name: "Price" })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    const someCategory = free[0].category;
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: someCategory } });
    const narrowed = free.filter((e) => e.category === someCategory);
    expect(screen.getByText(`Showing ${narrowed.length} of ${free.length} events`, { selector: "p:not([role='status'])" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Reset filters" })[0]);
    expect(screen.getByText(`Showing ${free.length} of ${free.length} events`, { selector: "p:not([role='status'])" })).toBeInTheDocument();
    expect(screen.getByLabelText("Category")).toHaveValue("all");
  });

  it("links to all events and every Australia page, Free included, its own marked current", async () => {
    await renderPage("live-music");
    const nav = screen.getByRole("navigation", { name: "Event categories" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["All events", "/events"],
      ["Fashion", "/fashion"],
      ["Art", "/art"],
      ["Music", "/live-music"],
      ["Pop Ups", "/pop-ups"],
      ["Third Spaces", "/third-spaces"],
      ["Free", "/free"],
    ]);
    expect(within(nav).getByRole("link", { name: "Music" })).toHaveAttribute("aria-current", "page");
    expect(links.filter((link) => link.hasAttribute("aria-current"))).toHaveLength(1);
  });
});
