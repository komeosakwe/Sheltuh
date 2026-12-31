// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CategoryPage, { dynamicParams, generateMetadata, generateStaticParams, revalidate } from "@/app/whats-on/[category]/page";
import { CATEGORY_PAGE_PATHS, CATEGORY_PAGES, categoryPageBySlug, categoryPagePath } from "@/lib/category-pages";
import { isUpcomingEvent } from "@/lib/data";
import { isRecentlyEnded } from "@/lib/recent-events";
import { sampleEvents } from "@/lib/sample-events";
import { EVENT_CATEGORIES, RETIRED_EVENT_CATEGORIES } from "@/lib/types";

/**
 * A category's own page (app/whats-on/[category]/page.tsx, lib/category-pages.ts), demo mode: its address, its
 * metadata, the listing with the category fixed, and a 404 for anything else. Live mode's server read is the
 * /events one (tests/EventsPageParamsLive.test.tsx, tests/CategoryPageLive.test.tsx).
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

const listed = sampleEvents.filter((e) => isUpcomingEvent(e, NOW) || isRecentlyEnded(e, NOW));
const props = (category: string) => ({ params: Promise.resolve({ category }), searchParams: Promise.resolve({}) });
const parent = Promise.resolve({}) as Parameters<typeof generateMetadata>[1];

async function renderPage(slug: string) {
  render(await CategoryPage(props(slug)));
  await screen.findByText(/^Showing \d+ of \d+ events$/, { selector: "p:not([role='status'])" });
}

/** Whether `run` ends in Next's notFound() (it throws NEXT_HTTP_ERROR_FALLBACK;404). */
async function isNotFound(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (err) {
    return (err as { digest?: string }).digest === "NEXT_HTTP_ERROR_FALLBACK;404";
  }
}

describe("lib/category-pages", () => {
  it("every offered category has one page, at a slug in its own words; retired ones have none", () => {
    expect(CATEGORY_PAGES.map((page) => [page.category, page.slug, page.label])).toEqual([
      ["fashion", "fashion", "Fashion"],
      ["art", "art", "Art"],
      ["live-music", "music", "Music"],
      ["pop-up", "pop-ups", "Pop Ups"],
      ["third-space", "third-spaces", "Third Spaces"],
    ]);
    expect(CATEGORY_PAGES.map((page) => page.category)).toEqual(EVENT_CATEGORIES.map((c) => c.value));
    expect(CATEGORY_PAGE_PATHS).toEqual(["/whats-on/fashion", "/whats-on/art", "/whats-on/music", "/whats-on/pop-ups", "/whats-on/third-spaces"]);
    for (const retired of RETIRED_EVENT_CATEGORIES) {
      expect(categoryPagePath(retired.value), retired.value).toBeUndefined();
      expect(categoryPageBySlug(retired.value), retired.value).toBeUndefined();
    }
    // The stored value isn't a page's address when it differs from the slug, nor is another case.
    for (const slug of ["live-music", "pop-up", "third-space", "Music", "MUSIC", "", "workshops"]) expect(categoryPageBySlug(slug), slug).toBeUndefined();
  });
});

describe("/whats-on/[category]", () => {
  it("is built for each offered category only, and cached as the home is", () => {
    expect(generateStaticParams()).toEqual(CATEGORY_PAGES.map((page) => ({ category: page.slug })));
    expect(dynamicParams).toBe(false);
    expect(revalidate).toBe(60);
  });

  it("has its own title, description and canonical", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test");
    const metadata = await generateMetadata(props("music"), parent);
    expect(metadata.title).toBe("Music events — Sheltüh");
    expect(metadata.description).toBe("Music events across Australia, curated by Sheltüh. The price you see is what you pay.");
    expect(metadata.alternates?.canonical).toBe("https://sheltuh.test/whats-on/music");
    expect(metadata.openGraph).toMatchObject({ url: "https://sheltuh.test/whats-on/music", title: "Music events — Sheltüh" });
    expect((await generateMetadata(props("pop-ups"), parent)).title).toBe("Pop Ups events — Sheltüh");
  });

  it("an unknown or retired category, or a stored value, is a 404", async () => {
    for (const slug of ["workshop", "theatre", "live-music", "nightlife", "Music"]) {
      expect(await isNotFound(() => CategoryPage(props(slug))), slug).toBe(true);
      expect(await isNotFound(() => generateMetadata(props(slug), parent)), slug).toBe(true);
    }
  });

  it("lists that category's events only, under its own heading, with no Category field", async () => {
    const art = listed.filter((e) => e.category === "art");
    expect(art.length).toBeGreaterThan(0);
    await renderPage("art");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Art events");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(`Showing ${art.length} of ${art.length} events`, { selector: "p:not([role='status'])" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Category")).toBeNull();
    const cards = Array.from(document.querySelectorAll("[data-event-card]"));
    expect(cards).toHaveLength(art.length);
    for (const other of listed.filter((e) => e.category !== "art")) expect(screen.queryByText(other.title), other.title).toBeNull();
  });

  it("Reset filters keeps the category: it's the page's", async () => {
    await renderPage("art");
    fireEvent.click(screen.getByRole("radio", { name: "Paid" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Reset filters" })[0]);
    const art = listed.filter((e) => e.category === "art");
    expect(screen.getByText(`Showing ${art.length} of ${art.length} events`, { selector: "p:not([role='status'])" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
  });

  it("links to all events and every category's page, its own marked current", async () => {
    await renderPage("music");
    const nav = screen.getByRole("navigation", { name: "Event categories" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["All events", "/events"],
      ["Fashion", "/whats-on/fashion"],
      ["Art", "/whats-on/art"],
      ["Music", "/whats-on/music"],
      ["Pop Ups", "/whats-on/pop-ups"],
      ["Third Spaces", "/whats-on/third-spaces"],
    ]);
    expect(within(nav).getByRole("link", { name: "Music" })).toHaveAttribute("aria-current", "page");
    expect(links.filter((link) => link.hasAttribute("aria-current"))).toHaveLength(1);
  });
});
