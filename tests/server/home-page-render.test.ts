import { renderToString } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import DiscoverPage from "@/app/page";
import type { PublicEvent } from "@/lib/api/public-events";
import { adaptPublicEvent } from "@/lib/live/adapt";
import type { Db } from "@/lib/server/db";
import type { Deps } from "@/lib/server/deps";
import { adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { listPublicEvents } from "@/lib/server/handlers/public-events";
import { readHomePage } from "@/lib/server/home-page";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * The home page's own server render in live mode (lib/server/home-page.ts,
 * app/page.tsx): the first screen's events in the HTML, so they paint without
 * waiting for the page's script and a second request. It must hold exactly
 * what the public feed answers anyone, and nothing else.
 */

const mode = vi.hoisted(() => ({ deps: undefined as Deps | undefined }));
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
  usePathname: () => "/",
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

describe("readHomePage: the home page's server-side read", () => {
  it("holds exactly the upcoming events GET /api/events answers, and nothing that isn't public", async () => {
    const shown = await publishedEvent(api, organiser, admin, { title: "Shown Soon", ...inDays(10) });
    const later = await publishedEvent(api, organiser, admin, { title: "Shown Later", ...inDays(30) });
    await draftEvent(api, organiser, { title: "Hidden Draft", ...inDays(12) });
    const unpublished = await publishedEvent(api, organiser, admin, { title: "Hidden Unpublished", ...inDays(14) });
    await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: unpublished.eventId }, method: "POST" });

    const read = await readHomePage(deps);
    expect(read).not.toBeNull();
    if (!read) return;
    const answer = await api.call(listPublicEvents, { query: { upcoming: "1", limit: "40" } });
    expect(answer.status).toBe(200);
    const items = (answer.body as { items: PublicEvent[] }).items;
    expect(items.map((item) => item.eventId)).toEqual([shown.eventId, later.eventId]);
    // The same events, as the browser's own load would hold them (adapted from the API's answer).
    expect(read.feed).toEqual({ events: JSON.parse(JSON.stringify(items.map(adaptPublicEvent))), complete: true });
    expect(read.trending).toEqual([]);
    expect(Math.abs(read.renderedAt - Date.now())).toBeLessThan(60_000);
    // Plain data only: it crosses to the browser as a prop.
    expect(JSON.parse(JSON.stringify(read))).toEqual(read);
    const text = JSON.stringify(read);
    for (const hidden of ["Hidden Draft", "Hidden Unpublished", organiser.email, organiser.userId]) expect(text).not.toContain(hidden);
  });

  it("a failed read is null, logged without the error's details", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await readHomePage(() => ({ ...api.deps, db: failingDb }))).toBeNull();
    expect(await readHomePage(() => {
      throw new Error("Missing required environment variable: DATABASE_URL");
    })).toBeNull();
    expect(error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(error.mock.calls)).not.toContain("someone@example.com");
    error.mockRestore();
  });
});

describe("the home page's HTML", () => {
  it("has the events in it, with no loading state", async () => {
    await publishedEvent(api, organiser, admin, { title: "Painted With The Page", ...inDays(10) });
    await publishedEvent(api, organiser, admin, { title: "Second On The Page", ...inDays(20) });
    const html = renderToString(await DiscoverPage());
    expect(html).toContain("Painted With The Page");
    expect(html).toContain("Second On The Page");
    expect(html).toContain('href="/events/');
    expect(html).not.toContain("data-home-loading");
    expect(html).not.toContain("data-home-grid-loading");
  });

  it("without a database it is the page as it was: it loads in the browser", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mode.deps = undefined;
    const html = renderToString(await DiscoverPage());
    expect(html).toContain("data-home-loading");
    expect(html).toContain("data-home-grid-loading");
    error.mockRestore();
  });
});
