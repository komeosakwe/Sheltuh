import { renderToString } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventsPage from "@/app/events/page";
import type { PublicEvent } from "@/lib/api/public-events";
import type { Db } from "@/lib/server/db";
import type { Deps } from "@/lib/server/deps";
import { adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { listPublicEvents } from "@/lib/server/handlers/public-events";
import { EVENTS_FEED_TAG } from "@/lib/server/deps";
import { FEED_CACHE_SECONDS, FEED_CACHE_VERSION, FEED_MAX_AGE_MS, readEventsFirstPage, readLiveEventsPage } from "@/lib/server/events-page";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, publishedEvent, signUpAdmin, suburbPin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * The /events page's own server render in live mode (lib/server/events-page.ts, app/events/page.tsx): the
 * feed's first page in the HTML, so the cards paint without waiting for the page's script and a second
 * request. It must hold exactly what the public feed answers anyone for the page's filters, and nothing else.
 */

const mode = vi.hoisted(() => ({ deps: undefined as Deps | undefined }));
// Next's data cache needs a running server; here each call reads, or (`cachedReadAt`) answers an old copy first.
// `args`: each cached call's arguments, which Next makes part of the copy's key.
const cache = vi.hoisted(() => ({
  cachedReadAt: undefined as number | undefined,
  config: [] as { keyParts?: string[]; options?: { revalidate?: number | false; tags?: string[] } }[],
  args: [] as unknown[][],
}));
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  unstable_cache: <A extends unknown[], R>(
    fn: (...args: A) => Promise<R>,
    keyParts?: string[],
    options?: { revalidate?: number | false; tags?: string[] },
  ) => {
    cache.config.push({ keyParts, options });
    return async (...args: A) => {
      cache.args.push(args);
      const read = await fn(...args);
      return cache.cachedReadAt === undefined ? read : { ...read, readAt: cache.cachedReadAt };
    };
  },
}));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
vi.mock("@/lib/server/deps", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/deps")>()),
  getDeps: () => {
    if (!mode.deps) throw new Error("Missing required environment variable: DATABASE_URL");
    return mode.deps;
  },
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/events",
  useSearchParams: () => new URLSearchParams(),
}));

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let organiser: { token: string; userId: string; email: string; organiserId: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  mode.deps = api.deps;
  cache.cachedReadAt = undefined;
  cache.args = [];
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE_URL);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
});

const deps = () => api.deps;

const failingDb: Db = {
  async query() {
    throw new Error("connect ECONNREFUSED to db.example for someone@example.com");
  },
};

/** A date `days` from now, as the editor sends it. */
function inDays(days: number) {
  const date = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  return { start: { date, time: "19:00" }, end: { date, time: "22:00" } };
}

const renderPage = async (searchParams: Record<string, string> = {}) =>
  renderToString(await EventsPage({ params: Promise.resolve({}), searchParams: Promise.resolve(searchParams) }));

describe("readEventsFirstPage: the /events page's server-side read", () => {
  it("is exactly the page GET /api/events answers the browser's feed, and nothing that isn't public", async () => {
    const shown = await publishedEvent(api, organiser, admin, { title: "Shown Soon", ...inDays(10) });
    const later = await publishedEvent(api, organiser, admin, { title: "Shown Later", ...inDays(30) });
    await draftEvent(api, organiser, { title: "Hidden Draft", ...inDays(12) });
    const unpublished = await publishedEvent(api, organiser, admin, { title: "Hidden Unpublished", ...inDays(14) });
    await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: unpublished.eventId }, method: "POST" });

    const read = await readEventsFirstPage("all", "all", false, deps);
    // The browser's first request on /events (lib/event-feed.ts feedListParams): upcoming=1&recent=1, no cursor.
    const answer = await api.call(listPublicEvents, { query: { upcoming: "1", recent: "1" } });
    expect(answer.status).toBe(200);
    const items = (answer.body as { items: PublicEvent[] }).items;
    expect(items.map((item) => item.eventId)).toEqual([shown.eventId, later.eventId]);
    expect(read.mode).toBe("live");
    expect(read.items).toEqual(JSON.parse(JSON.stringify(items)));
    expect(read.nextCursor).toBeUndefined();
    expect(Math.abs(read.readAt - Date.now())).toBeLessThan(60_000);
    // Plain data only: it crosses to the browser as a prop.
    expect(JSON.parse(JSON.stringify(read))).toEqual(read);
    const text = JSON.stringify(read);
    for (const hidden of ["Hidden Draft", "Hidden Unpublished", organiser.email, organiser.userId]) expect(text).not.toContain(hidden);
  });

  it("reads with the page's starting filters", async () => {
    const workshop = await publishedEvent(api, organiser, admin, { title: "A Workshop", category: "workshop", ...inDays(10) });
    await publishedEvent(api, organiser, admin, { title: "A Gig", category: "live-music", ...inDays(11) });
    const read = await readEventsFirstPage("workshop", "all", false, deps);
    expect(read.items.map((item) => item.eventId)).toEqual([workshop.eventId]);
  });

  it("upcoming only (an Australia page): the feed's request without the recently ended events", async () => {
    const upcoming = await publishedEvent(api, organiser, admin, { title: "Still To Come", ...inDays(10) });
    const ended = await publishedEvent(api, organiser, admin, { title: "Just Ended", ...inDays(11) });
    await api.db.query(`update public.events set starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' where id = $1`, [
      ended.eventId,
    ]);
    // /events keeps the recently ended tail...
    expect((await readEventsFirstPage("all", "all", false, deps)).items.map((item) => item.eventId)).toEqual([upcoming.eventId, ended.eventId]);
    // ...an Australia page asks as its feed does (upcoming=1, no recent) and lists the upcoming ones only.
    const read = await readEventsFirstPage("all", "all", true, deps);
    const answer = await api.call(listPublicEvents, { query: { upcoming: "1" } });
    expect(read.items).toEqual(JSON.parse(JSON.stringify((answer.body as { items: PublicEvent[] }).items)));
    expect(read.items.map((item) => item.eventId)).toEqual([upcoming.eventId]);
  });

  it("in one city (a city page): the feed's request with that city, only the city's upcoming events", async () => {
    const melbourne = await publishedEvent(api, organiser, admin, { title: "In Melbourne", ...inDays(10) });
    await publishedEvent(api, organiser, admin, {
      title: "In Sydney",
      suburb: "Newtown",
      state: "NSW",
      timeZone: "Australia/Sydney",
      location: suburbPin("Newtown", "NSW"),
      ...inDays(11),
    });
    const read = await readEventsFirstPage("all", "all", true, deps, "melbourne");
    const answer = await api.call(listPublicEvents, { query: { upcoming: "1", city: "melbourne" } });
    expect(read.items).toEqual(JSON.parse(JSON.stringify((answer.body as { items: PublicEvent[] }).items)));
    expect(read.items.map((item) => item.eventId)).toEqual([melbourne.eventId]);
    expect((await readEventsFirstPage("all", "all", true, deps, "perth")).items).toEqual([]);
    // No city: both.
    expect((await readEventsFirstPage("all", "all", true, deps)).items).toHaveLength(2);
  });

  it("a city page's cached read: only that city's events, under a key of its own (\"\" for Australia's)", async () => {
    const melbourne = await publishedEvent(api, organiser, admin, { title: "In Melbourne", ...inDays(10) });
    const sydney = await publishedEvent(api, organiser, admin, {
      title: "In Sydney",
      suburb: "Newtown",
      state: "NSW",
      timeZone: "Australia/Sydney",
      location: suburbPin("Newtown", "NSW"),
      ...inDays(11),
    });
    expect((await readLiveEventsPage("all", "all", true, "melbourne"))?.items.map((item) => item.eventId)).toEqual([melbourne.eventId]);
    expect((await readLiveEventsPage("all", "all", true, "sydney"))?.items.map((item) => item.eventId)).toEqual([sydney.eventId]);
    expect((await readLiveEventsPage("all", "free", true, "perth"))?.items).toEqual([]);
    expect((await readLiveEventsPage("all", "all", true))?.items.map((item) => item.eventId)).toEqual([melbourne.eventId, sydney.eventId]);
    expect(cache.args).toEqual([
      ["all", "all", true, "melbourne"],
      ["all", "all", true, "sydney"],
      ["all", "free", true, "perth"],
      ["all", "all", true, ""],
    ]);
  });

  it("a failed read throws (so it's never cached), and the page's read is then null, logged without details", async () => {
    await expect(readEventsFirstPage("all", "all", false, () => ({ ...api.deps, db: failingDb }))).rejects.toThrow();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mode.deps = { ...api.deps, db: failingDb };
    expect(await readLiveEventsPage("all", "all")).toBeNull();
    mode.deps = undefined;
    expect(await readLiveEventsPage("all", "all")).toBeNull();
    expect(error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(error.mock.calls)).not.toContain("someone@example.com");
    error.mockRestore();
  });

  it("is cached for the feed's CDN minute, dropped by the event pages' tag, and keyed to this deployment", () => {
    expect(cache.config).toEqual([
      { keyParts: ["events-first-page", FEED_CACHE_VERSION], options: { revalidate: 60, tags: [EVENTS_FEED_TAG] } },
    ]);
    expect(FEED_CACHE_SECONDS).toBe(60);
    expect(EVENTS_FEED_TAG).toBe("events-feed");
  });

  it("never shows a cached copy older than the feed's CDN window: it reads afresh", async () => {
    cache.cachedReadAt = Date.now() - FEED_MAX_AGE_MS - 1_000;
    const fresh = await readLiveEventsPage("all", "all");
    expect(fresh).not.toBeNull();
    expect(Math.abs((fresh?.readAt ?? 0) - Date.now())).toBeLessThan(60_000);
    cache.cachedReadAt = Date.now() - 30_000;
    expect((await readLiveEventsPage("all", "all"))?.readAt).toBe(cache.cachedReadAt);
  });
});

describe("the /events page's HTML", () => {
  it("has the events in it, with no loading state", async () => {
    await publishedEvent(api, organiser, admin, { title: "Painted With The Page", ...inDays(10) });
    await publishedEvent(api, organiser, admin, { title: "Second On The Page", ...inDays(20) });
    const html = await renderPage();
    expect(html).toContain("Painted With The Page");
    expect(html).toContain("Second On The Page");
    expect(html).toContain("Showing 2 events");
    expect(html).not.toContain('role="progressbar"');
    expect(html).not.toContain("data-feed-loading");
  });

  it("without a database it is the page as it was: it loads in the browser", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mode.deps = undefined;
    const html = await renderPage();
    // The feed's flat skeleton (docs/design/motion.md, "Waiting"), with no loader.
    expect(html).toContain("data-feed-loading-grid");
    expect(html).toContain("Loading events…");
    error.mockRestore();
  });
});
