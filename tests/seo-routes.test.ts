import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Metadata, ResolvingMetadata } from "next";
import * as forgotPasswordRoute from "@/app/forgot-password/page";
import * as loginRoute from "@/app/login/page";
import * as mapRoute from "@/app/map/page";
import * as submitRoute from "@/app/organisers/submit/page";
import robots from "@/app/robots";
import * as signupRoute from "@/app/signup/page";
import * as swipeRoute from "@/app/swipe/page";
import * as verifyRoute from "@/app/verify/page";
import sitemap, { revalidate } from "@/app/sitemap";
import { CITY_PAGE_PATHS } from "@/lib/city-paths";
import { LISTING_PAGE_PATHS, LISTING_PAGES } from "@/lib/listing-pages";
import { getUpcomingEvents, isFreeEvent } from "@/lib/data";
import { buildRobots, ROBOTS_ALLOW_API, ROBOTS_DISALLOW } from "@/lib/robots";
import { buildSitemap, SITEMAP_STATIC_PATHS } from "@/lib/sitemap";

/**
 * /robots.txt and /sitemap.xml (app/robots.ts, app/sitemap.ts): what crawlers
 * may fetch and which pages they're told about. The live sitemap's read is in
 * tests/server/event-page-render.test.ts; this is the rules, the URL list and
 * demo mode (this run has no Supabase env).
 */

const ORIGIN = "https://sheltuh.test";
const root = path.resolve(import.meta.dirname, "..");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/**
 * Whether robots.txt lets a crawler fetch `target` (a path with its query), as Google and Bing read the rules: the
 * longest matching rule wins, an allow over a disallow of the same length; `*` is any run of characters, `$` the end.
 */
function allowed(target: string): boolean {
  const { rules } = buildRobots(ORIGIN);
  if (Array.isArray(rules)) throw new Error("one rule group expected");
  const matches = (rule: string) =>
    new RegExp(`^${rule.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$|\$$/, "$")}`).test(target);
  const longest = (list: string | string[] | undefined) =>
    Math.max(-1, ...[list ?? []].flat().filter(matches).map((rule) => rule.length));
  return longest(rules.allow) >= longest(rules.disallow);
}

describe("robots.txt", () => {
  it("lets crawlers read the public pages", () => {
    for (const page of ["/", "/events", "/events/neon-static", "/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11", "/organisers", "/organisers/apply", "/map", "/community", "/about", "/pricing", "/help", "/privacy", "/terms", "/purchase-terms", "/refunds", "/sitemap.xml"]) {
      expect(allowed(page), page).toBe(true);
    }
  });

  it("keeps them out of the signed-in areas, checkout, the emailed-link pages, search results and the API", () => {
    for (const page of [
      "/admin",
      "/admin/events",
      "/dashboard",
      "/dashboard/events/abc/orders",
      "/account",
      "/messages",
      "/messages/123",
      "/profile",
      "/saved",
      "/tickets",
      "/tickets/accept",
      "/tickets/received/abc",
      "/following",
      "/following/unsubscribe",
      "/checkout/pay",
      "/checkout/success?session_id=ord_abc",
      "/checkout/confirm",
      "/auth/callback?code=abc",
      "/signed-in",
      "/invite",
      "/organisers/join",
      "/waitlist/confirm",
      "/holder-messages/stop",
      "/events/neon-static/seats",
      "/search?q=jazz",
      "/ingest/e/",
      "/api/me",
      "/api/orders/by-session/ord_abc",
      "/api/events/abc/checkout",
      "/api/events/abc/going/attendees",
      "/api/events/abc/whos-going",
      "/api/events/abc/favourite",
      "/api/profiles/abc/avatar",
      "/api/profiles/abc/photos/1",
      "/api/organisers/me",
      "/api/organisers/abc/follow",
      "/api/admin/events",
      "/api/conversations",
      "/api/stripe/webhook",
      "/api/cron/payouts",
    ]) {
      expect(allowed(page), page).toBe(false);
    }
  });

  it("but lets them fetch what public pages are made of: the public event and profile reads, and their images", () => {
    for (const target of [
      "/api/events",
      "/api/events?upcoming=1&limit=20",
      "/api/events/slug/neon-static",
      "/api/events/trending",
      "/api/events/abc/image?v=5",
      "/api/events/abc/image?v=5&w=640",
      "/api/events/abc/photos/p1?v=2",
      "/api/organisers/abc/profile",
      "/api/organisers/abc/logo?size=thumb&v=3",
      "/api/organisers/abc/cover?v=3",
    ]) {
      expect(allowed(target), target).toBe(true);
    }
  });

  it("leaves noindex pages crawlable, so their noindex is read: member profiles and an event's share page", () => {
    expect(allowed("/members/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11")).toBe(true);
    expect(allowed("/events/neon-static/share")).toBe(true);
  });

  it("every disallowed area and allowed API route is a real route of the app", () => {
    // "/api/events/*/image" -> app/api/events/[x]/image; "/waitlist/" -> app/waitlist; "(account)" groups are transparent.
    const exists = (rule: string): boolean => {
      const segments = rule.replace(/[$?]$/, "").split("/").filter(Boolean);
      const walk = (dir: string, rest: string[]): boolean => {
        if (rest.length === 0) return true;
        if (!existsSync(dir) || !statSync(dir).isDirectory()) return false;
        const [head, ...tail] = rest;
        return readdirSync(dir).some((entry) => {
          if (/^\(.*\)$/.test(entry)) return walk(path.join(dir, entry), rest);
          return (entry === head || (head === "*" && /^\[.*\]$/.test(entry))) && walk(path.join(dir, entry), tail);
        });
      };
      return walk(path.join(root, "app"), segments);
    };
    // /ingest is the analytics proxy (proxy.ts), not a folder under app/.
    for (const rule of [...ROBOTS_DISALLOW.filter((rule) => rule !== "/ingest/"), ...ROBOTS_ALLOW_API]) {
      expect(exists(rule), rule).toBe(true);
    }
  });

  it("names the sitemap at the configured origin, and nothing without one", () => {
    expect(buildRobots(ORIGIN).sitemap).toBe("https://sheltuh.test/sitemap.xml");
    expect(buildRobots(undefined)).not.toHaveProperty("sitemap");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.test/");
    expect(robots()).toEqual(buildRobots(ORIGIN));
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(robots()).toEqual(buildRobots(undefined));
  });
});

/** The sign-in and utility pages: kept out of search results (noindex), their links still followed. */
const NOINDEX_FOLLOW_PAGES: readonly (readonly [string, { metadata?: Metadata }])[] = [
  ["/login", loginRoute],
  ["/signup", signupRoute],
  ["/forgot-password", forgotPasswordRoute],
  ["/verify", verifyRoute],
  ["/organisers/submit", submitRoute],
  ["/swipe", swipeRoute],
];

describe("the sign-in and utility pages", () => {
  it.each(NOINDEX_FOLLOW_PAGES)("%s: noindex, follow, and crawlable so the noindex is read", (page, route) => {
    expect(route.metadata?.robots).toEqual({ index: false, follow: true });
    expect(route.metadata?.title).toEqual(expect.any(String));
    expect(allowed(page), page).toBe(true);
  });

  it("/map stays indexable (no robots of its own), and crawlable", async () => {
    const metadata = await mapRoute.generateMetadata({} as never, Promise.resolve({}) as ResolvingMetadata);
    expect(metadata.robots).toBeUndefined();
    expect(allowed("/map")).toBe(true);
  });
});

describe("sitemap.xml", () => {
  it("lists the static pages, the Australia pages, then events and organisers, each at its canonical address", () => {
    const built = buildSitemap(ORIGIN, {
      events: [{ key: "neon-static", lastModified: "2027-01-02T03:04:05.000Z" }, { key: "open-studio" }],
      organisers: [{ key: "8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11", lastModified: "2026-12-01T00:00:00.000Z" }],
    }, LISTING_PAGE_PATHS, []);
    expect(built).toEqual([
      ...SITEMAP_STATIC_PATHS.map((page) => ({ url: `https://sheltuh.test${page}` })),
      ...["fashion", "art", "live-music", "pop-ups", "third-spaces", "free"].map((slug) => ({ url: `https://sheltuh.test/${slug}` })),
      { url: "https://sheltuh.test/events/neon-static", lastModified: "2027-01-02T03:04:05.000Z" },
      { url: "https://sheltuh.test/events/open-studio" },
      { url: "https://sheltuh.test/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11", lastModified: "2026-12-01T00:00:00.000Z" },
    ]);
  });

  it("lists only the Australia pages it's given (those with upcoming events), in their own order", () => {
    const urls = buildSitemap(ORIGIN, { events: [], organisers: [] }, ["/free", "/fashion", "/not-a-listing"], []).map((entry) => entry.url);
    expect(urls.slice(SITEMAP_STATIC_PATHS.length)).toEqual(["https://sheltuh.test/fashion", "https://sheltuh.test/free"]);
    expect(buildSitemap(ORIGIN, { events: [], organisers: [] }, [], []).map((entry) => entry.url)).toEqual(
      SITEMAP_STATIC_PATHS.map((page) => `https://sheltuh.test${page}`),
    );
  });

  it("leaves out /map (only \"Loading…\" in its HTML) and the noindex sign-in and utility pages", () => {
    for (const page of ["/map", ...NOINDEX_FOLLOW_PAGES.map(([page]) => page)]) {
      expect(SITEMAP_STATIC_PATHS as readonly string[], page).not.toContain(page);
    }
  });

  it("lists the For organisers page and its application", () => {
    expect(SITEMAP_STATIC_PATHS).toEqual(expect.arrayContaining(["/organisers", "/organisers/apply"]));
  });

  it("every static page is a real page, crawlable, and none is a private one", () => {
    const { rules } = buildRobots(ORIGIN);
    if (Array.isArray(rules)) throw new Error("one rule group expected");
    for (const page of SITEMAP_STATIC_PATHS) {
      expect(existsSync(path.join(root, "app", page, "page.tsx")), page).toBe(true);
      expect(allowed(page), page).toBe(true);
    }
  });

  it("every Australia page is a real page of its own, and crawlable", () => {
    for (const page of LISTING_PAGE_PATHS) {
      expect(existsSync(path.join(root, "app", page, "page.tsx")), page).toBe(true);
      expect(allowed(page), page).toBe(true);
    }
  });

  it("every city page is crawlable (lib/city-pages.ts; one with too few events is noindex, follow, never disallowed)", () => {
    for (const page of CITY_PAGE_PATHS) expect(allowed(page), page).toBe(true);
  });

  it("is empty without a configured origin: a sitemap can't hold relative addresses", () => {
    expect(buildSitemap(undefined, { events: [{ key: "neon-static" }], organisers: [] }, LISTING_PAGE_PATHS, CITY_PAGE_PATHS)).toEqual([]);
  });

  it("is rebuilt at most every 10 minutes", () => {
    expect(revalidate).toBe(600);
  });

  it("demo mode: the static pages, the sample events that haven't ended and the sample organisers, with no database", async () => {
    // The sample events are dated Sept–Nov 2026 in a test run (SAMPLE_EVENTS_AS_WRITTEN): read them before then.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", ORIGIN);
    const urls = (await sitemap()).map((entry) => entry.url);
    const upcoming = await getUpcomingEvents();
    expect(upcoming.length).toBeGreaterThan(0);
    expect(urls.slice(0, SITEMAP_STATIC_PATHS.length)).toEqual(SITEMAP_STATIC_PATHS.map((page) => `${ORIGIN}${page}`));
    // The Australia pages with upcoming sample events, in their order; an empty one is left out (noindex).
    const listed = LISTING_PAGES.filter((page) =>
      upcoming.some((e) => (page.category === "all" || e.category === page.category) && (page.pricing !== "free" || isFreeEvent(e))),
    );
    expect(listed.length).toBeGreaterThan(0);
    expect(urls.filter((url) => LISTING_PAGE_PATHS.some((page) => url === `${ORIGIN}${page}`))).toEqual(
      listed.map((page) => `${ORIGIN}${page.path}`),
    );
    expect(urls.slice(SITEMAP_STATIC_PATHS.length, SITEMAP_STATIC_PATHS.length + listed.length)).toEqual(
      listed.map((page) => `${ORIGIN}${page.path}`),
    );
    expect(urls.filter((url) => url.startsWith(`${ORIGIN}/events/`))).toEqual(upcoming.map((event) => `${ORIGIN}/events/${event.slug}`));
    expect(urls.filter((url) => /\/organisers\/(?!apply$)/.test(url)).length).toBeGreaterThan(0);
    expect(new Set(urls).size).toBe(urls.length);

    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(await sitemap()).toEqual([]);
  });

  it("demo mode, once every sample event has ended: no Australia page, as each is empty (and noindex)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-01-01T00:00:00.000Z"));
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", ORIGIN);
    expect(await getUpcomingEvents()).toEqual([]);
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const page of LISTING_PAGE_PATHS) expect(urls, page).not.toContain(`${ORIGIN}${page}`);
    expect(urls).toContain(`${ORIGIN}/events`);
  });
});
