import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The public event page is cached for everyone (ISR, app/events/[slug]/page.tsx),
 * so its server-rendered HTML must never hold anything about the visitor. In
 * live mode the server renders the link-preview metadata and the published
 * event as the public API sends it (tests/server/event-page-render.test.ts);
 * everything personal loads in the browser. This run has no database, which
 * is the page's fallback: the client-side shell alone.
 */

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
// Anything the browser would fetch. A server render must call none of them.
const browserFetches = vi.hoisted(() => ({
  getPublicEventBySlug: vi.fn(async () => ({ title: "Signed-in fan's private view" })),
  getMyGoingStatus: vi.fn(async () => ({ going: true })),
  listGoingAttendees: vi.fn(async () => ({ items: [{ displayName: "Mia Rose" }] })),
}));
vi.mock("@/lib/api/public-events", () => ({ getPublicEventBySlug: browserFetches.getPublicEventBySlug }));
vi.mock("@/lib/api/going", () => ({
  getGoingSummary: vi.fn(),
  getMyGoingStatus: browserFetches.getMyGoingStatus,
  listGoingAttendees: browserFetches.listGoingAttendees,
  setGoing: vi.fn(),
  unsetGoing: vi.fn(),
}));
const nextCache = vi.hoisted(() => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: vi.fn() }));
vi.mock("next/cache", () => nextCache);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  nextCache.revalidatePath.mockReset();
  nextCache.revalidateTag.mockReset();
});

const root = path.resolve(import.meta.dirname, "..");

describe("/events/[slug] caching", () => {
  it("is cached for 60 seconds, every slug rendered on its first visit (none at build time)", async () => {
    const page = await import("@/app/events/[slug]/page");
    const { EVENT_PAGE_REVALIDATE_SECONDS } = await import("@/lib/server/deps");
    expect(page.revalidate).toBe(60);
    expect(page.revalidate).toBe(EVENT_PAGE_REVALIDATE_SECONDS);
    expect(page.generateStaticParams()).toEqual([]);
  });

  it("without the database the live server render is the visitor-independent shell: no API call, nothing personal in the HTML", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { default: EventDetailsPage } = await import("@/app/events/[slug]/page");
    const html = renderToString(await EventDetailsPage({ params: Promise.resolve({ slug: "neon-static" }) }));

    // The failed read is reported, and the page still renders: the browser loads the event.
    expect(error).toHaveBeenCalledWith("Event page rendered without its content:", expect.stringContaining("DATABASE_URL"));
    expect(html).toContain("Loading event");
    expect(html).not.toContain("application/ld+json");

    expect(browserFetches.getPublicEventBySlug).not.toHaveBeenCalled();
    expect(browserFetches.getMyGoingStatus).not.toHaveBeenCalled();
    expect(browserFetches.listGoingAttendees).not.toHaveBeenCalled();
    expect(html).not.toContain("Signed-in fan");
    expect(html).not.toContain("Mia Rose");
    expect(html).not.toMatch(/@example\.com/);
  });

  it.each([
    ["uppercase", "Neon-Static"],
    ["spaces and punctuation", "neon static!"],
    ["a leading dash", "-neon"],
    ["a double dash", "neon--static"],
    ["a path-ish value", "..%2Fadmin"],
    ["too long", "a".repeat(201)],
    ["empty", ""],
  ])("404s a slug no event can have (%s) before rendering anything, so junk paths don't become cached pages", async (_name, slug) => {
    const { default: EventDetailsPage } = await import("@/app/events/[slug]/page");
    await expect(EventDetailsPage({ params: Promise.resolve({ slug }) })).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_HTTP_ERROR_FALLBACK;404/),
    });
    expect(browserFetches.getPublicEventBySlug).not.toHaveBeenCalled();
  });

  it("renders every real slug shape: the longest allowed, digits, a unique suffix", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { default: EventDetailsPage } = await import("@/app/events/[slug]/page");
    for (const slug of ["a".repeat(200), "2026-open-studio", "neon-static-3f9a1c"]) {
      expect(renderToString(await EventDetailsPage({ params: Promise.resolve({ slug }) }))).toBeTruthy();
    }
  });

  it("no request-time API (cookies, headers, draft mode, search params) in the page, its layout or its metadata", () => {
    for (const file of [
      "app/layout.tsx",
      "app/events/[slug]/page.tsx",
      "lib/server/share-metadata.ts",
      "lib/share-metadata.ts",
      "lib/server/event-page.ts",
      "lib/event-json-ld.ts",
      "components/seo/JsonLd.tsx",
    ]) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source, file).not.toMatch(/from ["']next\/headers["']/);
      expect(source, file).not.toMatch(/\bsearchParams\b/);
      expect(source, file).not.toMatch(/\b(connection|unstable_noStore)\(/);
    }
  });

  it("Deps.revalidateEventPages marks every event page stale, and a failure never fails the request", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://user:pass@127.0.0.1:9/none");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:9");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    const { getDeps, EVENT_PAGE_ROUTE } = await import("@/lib/server/deps");
    const deps = getDeps();

    deps.revalidateEventPages();
    expect(nextCache.revalidatePath).toHaveBeenCalledWith("/events/[slug]", "page");
    expect(EVENT_PAGE_ROUTE).toBe("/events/[slug]");
    // Each Australia page lists the same events: its own static route each.
    for (const path of ["/fashion", "/art", "/live-music", "/pop-ups", "/third-spaces", "/free"]) {
      expect(nextCache.revalidatePath).toHaveBeenCalledWith(path, "page");
    }
    // So does each city page (lib/city-pages.ts): its every-event page and its category pages' one route each.
    for (const city of ["melbourne", "sydney", "brisbane", "perth"]) {
      expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/${city}`, "page");
      expect(nextCache.revalidatePath).toHaveBeenCalledWith(`/${city}/[category]`, "page");
    }
    // /events' cached first page (lib/server/events-page.ts) holds the same events: dropped at once.
    expect(nextCache.revalidateTag).toHaveBeenCalledWith("events-feed", { expire: 0 });

    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    nextCache.revalidatePath.mockImplementation(() => {
      throw new Error("Invariant: static generation store missing");
    });
    expect(() => deps.revalidateEventPages()).not.toThrow();
    expect(error).toHaveBeenCalledWith("Event pages not revalidated:", "Invariant: static generation store missing");
  });
});
