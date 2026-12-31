// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata, ResolvingMetadata } from "next";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as brisbaneCategoryRoute from "@/app/brisbane/[category]/page";
import * as brisbaneRoute from "@/app/brisbane/page";
import * as melbourneCategoryRoute from "@/app/melbourne/[category]/page";
import * as melbourneRoute from "@/app/melbourne/page";
import * as perthCategoryRoute from "@/app/perth/[category]/page";
import * as perthRoute from "@/app/perth/page";
import sitemap from "@/app/sitemap";
import * as sydneyCategoryRoute from "@/app/sydney/[category]/page";
import * as sydneyRoute from "@/app/sydney/page";
import ListingPage from "@/components/events/ListingPage";
import { CITIES, cityBySlug, isEventInCity, type City, type CitySlug } from "@/lib/cities";
import { CITY_CATEGORY_PARAMS, CITY_PAGE_PATHS, CITY_ROUTES, CITY_SLUGS } from "@/lib/city-paths";
import {
  CITY_INDEX_MIN_EVENTS,
  cityListings,
  cityPage,
  cityPageCopy,
  cityPages,
  findCityPage,
  type CityPage,
} from "@/lib/city-pages";
import { isFreeEvent, isUpcomingEvent } from "@/lib/data";
import { cardKey } from "@/lib/event-feed";
import { isGoogleTagPath } from "@/lib/google-tag";
import { EVENTS_PAGE_COPY, LISTING_PAGES, listingPage } from "@/lib/listing-pages";
import { sampleEvents } from "@/lib/sample-events";
import { buildSitemap } from "@/lib/sitemap";

/**
 * The city pages (app/{city}/page.tsx, app/{city}/[category]/page.tsx, lib/city-pages.ts, lib/server/city-pages.ts),
 * demo mode: their addresses, the SEO spec's words with the city swapped in, the city's upcoming events only, the
 * links to the city's other pages, to the Australia page and to the other cities, and the three-event rule for
 * search engines (noindex, follow and out of the sitemap below it). Live mode: tests/CityPagesLive.test.tsx.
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

const city = (slug: CitySlug): City => {
  const found = cityBySlug(slug);
  if (!found) throw new Error(slug);
  return found;
};
const melbourne = city("melbourne");
const sydney = city("sydney");
// Every city page with its words, worked out here: a copy change that breaks a swap fails this file.
const CITY_PAGES = cityPages();

type CityRoute = {
  revalidate: number;
  generateMetadata: (props: never, parent: ResolvingMetadata) => Promise<Metadata>;
  default: () => ReactElement<{ city: City; page?: unknown }>;
};
type CategoryRoute = {
  revalidate: number;
  dynamicParams: boolean;
  generateStaticParams: () => { category: string }[];
  generateMetadata: (props: never, parent: ResolvingMetadata) => Promise<Metadata>;
};
const ROUTES: Record<CitySlug, { page: CityRoute; category: CategoryRoute }> = {
  melbourne: { page: melbourneRoute, category: melbourneCategoryRoute },
  sydney: { page: sydneyRoute, category: sydneyCategoryRoute },
  brisbane: { page: brisbaneRoute, category: brisbaneCategoryRoute },
  perth: { page: perthRoute, category: perthCategoryRoute },
};
const parent = Promise.resolve({}) as ResolvingMetadata;
const propsFor = (category?: string) =>
  ({ params: Promise.resolve(category === undefined ? {} : { category }), searchParams: Promise.resolve({}) }) as never;

const upcoming = sampleEvents.filter((e) => isUpcomingEvent(e, NOW));
const onPage = (page: CityPage) =>
  upcoming.filter(
    (e) =>
      isEventInCity(e, page.city.slug) &&
      (page.category === "all" || e.category === page.category) &&
      (page.pricing !== "free" || isFreeEvent(e)),
  );
const cards = (page: CityPage) => new Set(onPage(page).map(cardKey)).size;

async function renderCityPage(page: CityPage) {
  render(await ListingPage({ city: page.city, page: page.listing ?? undefined }));
  await screen.findByText(/^Showing \d+ of \d+ events$/, { selector: "p:not([role='status'])" });
}

describe("lib/city-pages", () => {
  it("a page per city, then each Australia page's for it, Free included", () => {
    expect(CITY_PAGE_PATHS).toHaveLength(CITIES.length * (LISTING_PAGES.length + 1));
    expect(CITY_PAGE_PATHS.slice(0, 7)).toEqual([
      "/melbourne",
      "/melbourne/fashion",
      "/melbourne/art",
      "/melbourne/live-music",
      "/melbourne/pop-ups",
      "/melbourne/third-spaces",
      "/melbourne/free",
    ]);
    expect(CITY_CATEGORY_PARAMS).toEqual(LISTING_PAGES.map((p) => ({ category: p.slug })));
    expect(CITY_ROUTES).toEqual(CITIES.flatMap((c) => [`/${c.slug}`, `/${c.slug}/[category]`]));
    expect(CITY_INDEX_MIN_EVENTS).toBe(3);
  });

  it("the addresses from the slugs alone are the pages' own, in the same order", () => {
    expect(CITIES.map((c) => c.slug)).toEqual([...CITY_SLUGS]);
    expect(CITY_PAGES.map((p) => p.path)).toEqual([...CITY_PAGE_PATHS]);
    expect(cityListings().map((p) => p.path)).toEqual([...CITY_PAGE_PATHS]);
    expect(cityListings().map(({ path, category, pricing }) => ({ path, category, pricing }))).toEqual(
      CITY_PAGES.map(({ path, category, pricing }) => ({ path, category, pricing })),
    );
  });

  it("what needs only the addresses (the header, the analytics allowlist, every API route's deps) never loads the cities or the pages' words", () => {
    for (const file of ["lib/city-paths.ts", "components/Nav.tsx", "lib/google-tag.ts", "lib/server/deps.ts", "lib/sitemap.ts"]) {
      const source = readFileSync(path.join(process.cwd(), file), "utf8");
      expect(source, file).not.toMatch(/^import (?!type )[^;]*from "[^"]*\/(cities|city-pages|geo)";/m);
    }
  });

  it("finds a page only by our exact slugs", () => {
    expect(findCityPage("melbourne")?.path).toBe("/melbourne");
    expect(findCityPage("perth", "free")?.pricing).toBe("free");
    expect(findCityPage("sydney", "pop-ups")?.category).toBe("pop-up");
    for (const [c, l] of [["Melbourne"], ["adelaide"], ["melbourne", "Art"], ["melbourne", "music"], ["melbourne", "workshop"], ["melbourne", ""]]) {
      expect(findCityPage(c, l), `${c}/${l}`).toBeUndefined();
    }
  });

  it("the spec's words: the Australia version with the city in place of Australia, the intro after the city's line", () => {
    expect(cityPage(sydney, listingPage("art"))).toMatchObject({
      title: "Art Events & Exhibitions in Sydney | Sheltüh",
      description: "Find art events and exhibitions in Sydney. See what’s on, see who’s going and get tickets on Sheltüh.",
      heading: "Art events in Sydney",
      intro: `From Marrickville warehouses to Newtown stages and Chippendale galleries. ${listingPage("art").intro}`,
    });
    expect(cityPage(melbourne)).toMatchObject({
      path: "/melbourne",
      category: "all",
      pricing: "all",
      title: "Events in Melbourne: What’s On & Tickets | Sheltüh",
      description: "Find events in Melbourne, from live music and art to fashion and pop-ups. See who’s going and get tickets on Sheltüh.",
      heading: "Events in Melbourne",
      intro: `From Brunswick band rooms to Fitzroy galleries and basements in the CBD. ${EVENTS_PAGE_COPY.intro}`,
    });
    for (const page of CITY_PAGES) {
      expect(page.title, page.path).toMatch(new RegExp(` in ${page.city.label}.* \\| Sheltüh$`));
      expect(page.heading, page.path).toMatch(new RegExp(` in ${page.city.label}$`));
      expect(`${page.title} ${page.description} ${page.heading}`, page.path).not.toContain("Australia");
      expect(page.description, page.path).not.toMatch(/book your/i);
      expect(page.intro.startsWith(page.city.line), page.path).toBe(true);
    }
  });

  it("refuses copy it can't put the city into, rather than publish a page that still says Australia", () => {
    expect(() => cityPageCopy(melbourne, { title: "Events | Sheltüh", description: "d", heading: "h", intro: "i" })).toThrow(/no "in Australia"/);
  });

  it("an event is in the city its stored city says, else the one its pin is in", () => {
    expect(isEventInCity({ city: "sydney", coordinates: melbourne.centre }, "sydney")).toBe(true);
    expect(isEventInCity({ coordinates: { lat: -37.7986, lng: 144.9784 } }, "melbourne")).toBe(true);
    expect(isEventInCity({ coordinates: { lat: -37.7986, lng: 144.9784 } }, "sydney")).toBe(false);
    expect(isEventInCity({}, "melbourne")).toBe(false);
  });

  it("the sitemap lists the city pages it's given, after the Australia pages, in their own order", () => {
    const entries = { events: [], organisers: [] };
    const built = buildSitemap("https://sheltuh.test", entries, ["/art"], ["/melbourne/art", "/not-a-city", "/melbourne"]);
    expect(built.slice(-3)).toEqual([
      { url: "https://sheltuh.test/art" },
      { url: "https://sheltuh.test/melbourne" },
      { url: "https://sheltuh.test/melbourne/art" },
    ]);
    expect(buildSitemap("https://sheltuh.test", entries, ["/art"], []).map((e) => e.url)).not.toContain("https://sheltuh.test/melbourne");
  });

  it("Google's tag loads on each city page exactly, and nowhere under one", () => {
    for (const p of CITY_PAGE_PATHS) expect(isGoogleTagPath(p), p).toBe(true);
    expect(isGoogleTagPath("/melbourne/")).toBe(true);
    for (const p of ["/melbourne/anything", "/melbourne/art/x", "/adelaide", "/adelaide/art", "/melbourne/workshop"]) expect(isGoogleTagPath(p), p).toBe(false);
  });
});

describe("the city pages' routes", () => {
  it.each(CITIES.map((c) => [c.slug, c] as const))("%s: static folders, cached as the Australia pages are, only our slugs", (slug, c) => {
    expect(existsSync(path.join(process.cwd(), "app", slug, "page.tsx"))).toBe(true);
    expect(existsSync(path.join(process.cwd(), "app", slug, "[category]", "page.tsx"))).toBe(true);
    const { page, category } = ROUTES[slug];
    expect(page.revalidate).toBe(60);
    expect(page.default().props.city).toEqual(c);
    expect(category.revalidate).toBe(60);
    expect(category.dynamicParams).toBe(false);
    expect(category.generateStaticParams()).toEqual(LISTING_PAGES.map((p) => ({ category: p.slug })));
  });

  it("each page's title, description, canonical and link preview", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    for (const page of CITY_PAGES) {
      const route = ROUTES[page.city.slug];
      const metadata = page.listing
        ? await route.category.generateMetadata(propsFor(page.listing.slug), parent)
        : await route.page.generateMetadata(propsFor(), parent);
      expect(metadata.title, page.path).toBe(page.title);
      expect(metadata.description, page.path).toBe(page.description);
      expect(metadata.alternates?.canonical, page.path).toBe(`https://sheltuh.test${page.path}`);
      expect(metadata.openGraph, page.path).toMatchObject({ url: `https://sheltuh.test${page.path}`, title: page.title });
    }
  });

  it("fewer than three upcoming events: noindex, follow (Sydney's one sample); three or more: indexed (Melbourne)", async () => {
    const sydneyAll = cityPage(sydney);
    const melbourneAll = cityPage(melbourne);
    expect(cards(sydneyAll)).toBeGreaterThan(0);
    expect(cards(sydneyAll)).toBeLessThan(3);
    expect(cards(melbourneAll)).toBeGreaterThanOrEqual(3);
    expect((await sydneyRoute.generateMetadata(propsFor() as never, parent)).robots).toEqual({ index: false, follow: true });
    expect((await melbourneRoute.generateMetadata(propsFor() as never, parent)).robots).toBeUndefined();
    for (const page of CITY_PAGES.filter((p) => p.listing)) {
      const metadata = await ROUTES[page.city.slug].category.generateMetadata(propsFor(page.listing?.slug), parent);
      expect(metadata.robots, page.path).toEqual(cards(page) >= 3 ? undefined : { index: false, follow: true });
    }
  });

  it("the sitemap lists exactly the city pages with three or more upcoming events", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const urls = (await sitemap()).map((entry) => entry.url);
    const expected = CITY_PAGES.filter((p) => cards(p) >= 3).map((p) => `https://sheltuh.test${p.path}`);
    expect(expected).toContain("https://sheltuh.test/melbourne");
    expect(urls.filter((url) => CITY_PAGE_PATHS.some((p) => url === `https://sheltuh.test${p}`))).toEqual(expected);
    expect(urls).not.toContain("https://sheltuh.test/sydney");
  });
});

describe("a city page (demo)", () => {
  it("/melbourne: the city's words, every upcoming Melbourne event and nothing from another city", async () => {
    const page = cityPage(melbourne);
    const shown = onPage(page);
    await renderCityPage(page);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Events in Melbourne");
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass("display-l");
    expect(screen.getByText(page.intro).tagName).toBe("P");
    expect(screen.getByText("Events · Melbourne")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-event-card]")).toHaveLength(cards(page));
    const elsewhere = upcoming.filter((e) => !isEventInCity(e, "melbourne"));
    expect(elsewhere.length).toBeGreaterThan(0);
    for (const e of elsewhere) expect(screen.queryByText(e.title), e.title).toBeNull();
    expect(shown.length).toBeGreaterThan(0);
  });

  it("/sydney/live-music: only Sydney's music, the category fixed", async () => {
    const page = cityPage(sydney, listingPage("live-music"));
    await renderCityPage(page);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Live music in Sydney");
    expect(screen.queryByLabelText("Category")).toBeNull();
    expect(document.querySelectorAll("[data-event-card]")).toHaveLength(cards(page));
  });

  it("links to the city's own pages, and to the same page for Australia and each other city", async () => {
    await renderCityPage(cityPage(melbourne, listingPage("art")));
    const categories = screen.getByRole("navigation", { name: "Event categories" });
    expect(within(categories).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["All events", "/melbourne"],
      ["Fashion", "/melbourne/fashion"],
      ["Art", "/melbourne/art"],
      ["Music", "/melbourne/live-music"],
      ["Pop Ups", "/melbourne/pop-ups"],
      ["Third Spaces", "/melbourne/third-spaces"],
      ["Free", "/melbourne/free"],
    ]);
    expect(within(categories).getByRole("link", { name: "Art" })).toHaveAttribute("aria-current", "page");
    const cities = screen.getByRole("navigation", { name: "By city" });
    expect(within(cities).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Australia", "/art"],
      ["Melbourne", "/melbourne/art"],
      ["Sydney", "/sydney/art"],
      ["Brisbane", "/brisbane/art"],
      ["Perth", "/perth/art"],
    ]);
    expect(within(cities).getByRole("link", { name: "Melbourne" })).toHaveAttribute("aria-current", "page");
    expect(within(cities).getAllByRole("link").filter((l) => l.hasAttribute("aria-current"))).toHaveLength(1);
  });

  it("the city's every-event page marks All events, and Australia links to /events", async () => {
    await renderCityPage(cityPage(sydney));
    const categories = screen.getByRole("navigation", { name: "Event categories" });
    expect(within(categories).getByRole("link", { name: "All events" })).toHaveAttribute("aria-current", "page");
    const cities = screen.getByRole("navigation", { name: "By city" });
    expect(within(cities).getByRole("link", { name: "Australia" })).toHaveAttribute("href", "/events");
    expect(within(cities).getByRole("link", { name: "Perth" })).toHaveAttribute("href", "/perth");
  });

  it("an Australia page links to its city versions, Australia marked", async () => {
    render(await ListingPage({ page: listingPage("free") }));
    await screen.findByText(/^Showing \d+ of \d+ events$/, { selector: "p:not([role='status'])" });
    const cities = screen.getByRole("navigation", { name: "By city" });
    expect(within(cities).getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual(["/free", "/melbourne/free", "/sydney/free", "/brisbane/free", "/perth/free"]);
    expect(within(cities).getByRole("link", { name: "Australia" })).toHaveAttribute("aria-current", "page");
  });
});
