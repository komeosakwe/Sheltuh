import { renderToString } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventDetailsPage from "@/app/events/[slug]/page";
import OrganiserProfilePage from "@/app/organisers/[organiserId]/page";
import OrganiserNotFound from "@/app/organisers/[organiserId]/not-found";
import sitemap from "@/app/sitemap";
import type { Db } from "@/lib/server/db";
import type { Deps } from "@/lib/server/deps";
import { readEventPage, readLiveEventRelated, readOrganiserPage } from "@/lib/server/event-page";
import { EVENTS_FEED_TAG } from "@/lib/server/deps";
import { FEED_CACHE_SECONDS, FEED_CACHE_VERSION, FEED_MAX_AGE_MS } from "@/lib/server/events-page";
import { adminRejectEvent, adminSuspendOrganiser, adminUnpublishEvent } from "@/lib/server/handlers/admin";
import { submitEventForReview } from "@/lib/server/handlers/events";
import { getPublicEventBySlug } from "@/lib/server/handlers/public-events";
import { getPublicOrganiserProfile } from "@/lib/server/handlers/public-organisers";
import { applyAsOrganiser } from "@/lib/server/handlers/organisers";
import { readSitemapEntries } from "@/lib/server/sitemap";
import { LISTING_PAGE_PATHS } from "@/lib/listing-pages";
import { adaptPublicEvent } from "@/lib/live/adapt";
import { SITEMAP_STATIC_PATHS } from "@/lib/sitemap";
import { SITE_URL, TestApi } from "./helpers/api";
import { application, approvedOrganiser, draftEvent, insertOrder, publishedEvent, setLiveDescription, signUpAdmin } from "./helpers/fixtures";
import { goingMember } from "./helpers/members";
import { createTestDb } from "./helpers/test-db";
import { SHOW_YEAR } from "../test-utils/show-year";

/**
 * The public pages' own server render in live mode (lib/server/event-page.ts,
 * app/events/[slug]/page.tsx, app/organisers/[organiserId]/page.tsx) and the
 * sitemap (app/sitemap.ts): what a search engine reads without running the
 * page's script. Each must hold exactly what the page's public API route
 * answers, under the same visibility rule, and nothing about a person.
 */

/** Demo or live, as the pages decide it, and the live pages' deps (as tests/server/share-metadata.test.ts). */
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
/**
 * Next's data cache needs a running server: here each cached read (the category pages' first page,
 * lib/server/events-page.ts, and the event page's organiser read, lib/server/event-page.ts) reads each time, so the
 * sitemap and the pages decide on the database itself. Each cache's key and options are kept, to check them; and a
 * test can answer a cache itself (`answer`, by the key's first part and the read's arguments: undefined reads), as
 * a cached copy or a failed read would.
 */
const caches = vi.hoisted(() => ({
  made: [] as { keyParts: string[] | undefined; options: { revalidate?: number | false; tags?: string[] } | undefined }[],
  answer: null as ((name: string, args: unknown[]) => Promise<unknown> | undefined) | null,
}));
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  unstable_cache: <A extends unknown[], R>(
    fn: (...args: A) => Promise<R>,
    keyParts?: string[],
    options?: { revalidate?: number | false; tags?: string[] },
  ) => {
    caches.made.push({ keyParts, options });
    const name = keyParts?.[0] ?? "";
    return (...args: A): Promise<R> => (caches.answer?.(name, args) as Promise<R> | undefined) ?? fn(...args);
  },
}));
// The pages' client components, rendered outside Next's router.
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
  caches.answer = null;
  await reset();
  api = new TestApi(api.db);
  mode.deps = api.deps;
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE_URL);
  admin = await signUpAdmin(api);
  organiser = await approvedOrganiser(api, admin);
});

const deps = () => api.deps;

/** A Db whose every query fails, as during a database outage. */
const failingDb: Db = {
  async query() {
    throw new Error("connect ECONNREFUSED to db.example for someone@example.com");
  },
};

/** One of each kind of event that must never be public, by what it is. */
async function hiddenEvents() {
  const draft = await draftEvent(api, organiser, { title: "Hidden Draft" });
  const pending = await draftEvent(api, organiser, { title: "Hidden Pending" });
  await api.call(submitEventForReview, { token: organiser.token, params: { eventId: pending.eventId }, method: "POST" });
  const rejected = await draftEvent(api, organiser, { title: "Hidden Rejected" });
  await api.call(submitEventForReview, { token: organiser.token, params: { eventId: rejected.eventId }, method: "POST" });
  await api.call(adminRejectEvent, { token: admin.token, params: { eventId: rejected.eventId }, body: { reason: "x" } });
  const unpublished = await publishedEvent(api, organiser, admin, { title: "Hidden Unpublished" });
  await api.call(adminUnpublishEvent, { token: admin.token, params: { eventId: unpublished.eventId }, method: "POST" });
  return { draft, pending, rejected, unpublished };
}

/** An organiser who was approved, published an event, and was then suspended: their event is taken down with them. */
async function suspendedOrganiser() {
  const other = await approvedOrganiser(api, admin, { displayName: "Gone Presents", contactEmail: "gone@gone.example" });
  const event = await publishedEvent(api, other, admin, { title: "Hidden Suspended" });
  const res = await api.call(adminSuspendOrganiser, { token: admin.token, params: { organiserId: other.organiserId }, method: "POST", body: { reason: "Test." } });
  expect(res.status).toBe(200);
  return { ...other, event };
}

async function eventPageHtml(slug: string): Promise<string> {
  return renderToString(await EventDetailsPage({ params: Promise.resolve({ slug }) }));
}

function organiserPage(organiserId: string) {
  return OrganiserProfilePage({ params: Promise.resolve({ organiserId }), searchParams: Promise.resolve({}) });
}

/** What Next's notFound() throws: the response is then a 404 with the not-found page. */
const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";

/** The page's JSON-LD blocks, parsed as a search engine would read them out of the HTML. */
function jsonLdIn(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(([, text]) => JSON.parse(text));
}

describe("readEventPage: the event page's server-side read", () => {
  it("a published event is exactly what GET /api/events/slug/{slug} answers", async () => {
    const event = await publishedEvent(api, organiser, admin, {
      ticketTypes: [
        { id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 },
        { id: "free", name: "Community", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 5 },
      ],
    });
    // Another date of the same event, so the answer carries its group too.
    await publishedEvent(api, organiser, admin, { start: { date: `${SHOW_YEAR}-03-13`, time: "20:00" }, end: { date: `${SHOW_YEAR}-03-13`, time: "23:30" } });

    const read = await readEventPage(event.slug, deps);
    const answer = await api.call(getPublicEventBySlug, { params: { slug: event.slug } });
    expect(answer.status).toBe(200);
    expect(read.status).toBe("found");
    if (read.status !== "found") return;
    expect(read.value).toEqual(answer.body);
    expect(read.value.group?.dates).toHaveLength(2);
    expect(read.readAt).toBeGreaterThan(Date.now() - 60_000);
    expect(read.readAt).toBeLessThanOrEqual(Date.now());
  });

  it("anything that isn't published is not found, as the API's 404: a draft, in review, rejected, unpublished, a suspended organiser's", async () => {
    const hidden = await hiddenEvents();
    const suspended = await suspendedOrganiser();
    for (const event of [...Object.values(hidden), suspended.event]) {
      expect(await readEventPage(event.slug, deps), event.title).toEqual({ status: "not-found" });
      expect((await api.call(getPublicEventBySlug, { params: { slug: event.slug } })).status, event.title).toBe(404);
    }
    expect(await readEventPage("never-existed", deps)).toEqual({ status: "not-found" });
  });

  it("a slug no event can have is not found without a query", async () => {
    let queries = 0;
    const counting = () => ({ ...api.deps, db: { query: async () => (queries += 1, []) } as Db });
    for (const slug of ["Neon-Static", "neon static", "-neon", "..%2Fadmin", "a".repeat(201), ""]) {
      expect(await readEventPage(slug, counting)).toEqual({ status: "not-found" });
    }
    expect(queries).toBe(0);
  });

  it("a database error, or no database at all, is `unavailable`: logged without details, never thrown", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await readEventPage(event.slug, () => ({ ...api.deps, db: failingDb }))).toEqual({ status: "unavailable" });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toBe("Event page rendered without its content:");
    expect(String(error.mock.calls[0][1])).not.toContain("someone@example.com");
    expect(
      await readEventPage(event.slug, () => {
        throw new Error("Missing required environment variable: DATABASE_URL");
      }),
    ).toEqual({ status: "unavailable" });
    error.mockRestore();
  });

  it("holds nothing about a person: no attendee, buyer or contact details, whoever is going or has bought", async () => {
    const event = await publishedEvent(api, organiser, admin);
    for (const displayName of ["Mia Rosewater", "Ada Quillfeather", "Grace Thistledown"]) {
      await goingMember(api, event, { displayName, email: `${displayName.split(" ")[1].toLowerCase()}@members.example` });
    }
    await insertOrder(api, event, "buyer@buyers.example", "paid", { buyerName: "Bea Buyerson" });

    const read = await readEventPage(event.slug, deps);
    expect(read.status).toBe("found");
    const text = JSON.stringify(read);
    for (const secret of ["Rosewater", "Quillfeather", "Thistledown", "members.example", "Buyerson", "buyers.example", application.contactEmail, organiser.email, organiser.userId, "acct_"]) {
      expect(text, secret).not.toContain(secret);
    }
  });
});

describe("/events/[slug]: the page's HTML from the server", () => {
  it("a published event's own content is in the HTML, with its structured data", async () => {
    // The fixture's About starts "Four bands, one warehouse." (it's as long as publishing needs).
    const event = await publishedEvent(api, organiser, admin, {
      ticketTypes: [
        { id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 },
        { id: "vip", name: "Balcony", priceCents: 5500, feePolicy: "organiser-absorbs", quantityAvailable: 5 },
      ],
    });
    const html = await eventPageHtml(event.slug);

    // The page as a visitor reads it: the name, when, where, who hosts it, what it is, and what tickets cost.
    expect(html).toMatch(/<h1[^>]*>Neon Static<\/h1>/);
    for (const text of ["Sat 6 Mar", "8:00 pm", "The Tote", "71 Johnston St", "Static Collective", "Four bands, one warehouse.", "General admission", "A$32.30", "Balcony", "A$55"]) {
      expect(html, text).toContain(text);
    }
    expect(html).not.toContain("Loading event");

    // And as structured data, with the same all-inclusive prices; then the breadcrumb's.
    const [data, breadcrumb, ...more] = jsonLdIn(html);
    expect(more).toEqual([]);
    expect(breadcrumb).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: "Live music", item: `${SITE_URL}/live-music` },
        { "@type": "ListItem", position: 3, name: "Neon Static", item: `${SITE_URL}/events/${event.slug}` },
      ],
    });
    // The same trail on the page, as links.
    expect(html).toMatch(/<nav aria-label="Breadcrumb"/);
    expect(html).toContain('href="/live-music"');
    // No photo here: the 1200 × 630 link-preview card is its image.
    expect(data.image).toEqual([expect.stringMatching(new RegExp(`^${SITE_URL}/events/${event.slug}/opengraph-image/[0-9a-z]+$`))]);
    expect(data).not.toHaveProperty("performer");
    expect(data).toMatchObject({
      "@type": "Event",
      name: "Neon Static",
      url: `${SITE_URL}/events/${event.slug}`,
      startDate: `${SHOW_YEAR}-03-06T20:00:00+11:00`,
      endDate: `${SHOW_YEAR}-03-06T23:30:00+11:00`,
      location: { "@type": "Place", name: "The Tote", address: { addressLocality: "Collingwood", addressRegion: "VIC", addressCountry: "AU" } },
      // Their page at its address (20270104000000_organiser_slugs.sql).
      organizer: { name: "Static Collective", url: `${SITE_URL}/organisers/static-collective` },
      offers: [
        { name: "General admission", price: "32.30", priceCurrency: "AUD", availability: "https://schema.org/InStock" },
        { name: "Balcony", price: "55.00", priceCurrency: "AUD", availability: "https://schema.org/InStock" },
      ],
    });
  });

  it("sold out shows in the HTML and in the structured data", async () => {
    const event = await publishedEvent(api, organiser, admin);
    await api.db.query(`update public.ticket_types set quantity_sold = quantity_available where event_id = $1`, [event.eventId]);
    const html = await eventPageHtml(event.slug);
    expect(html).toContain("Sold out");
    expect(jsonLdIn(html)[0].offers).toEqual([expect.objectContaining({ price: "32.30", availability: "https://schema.org/SoldOut" })]);
  });

  it("event text can't break out of the structured data's script element", async () => {
    const event = await publishedEvent(api, organiser, admin, { title: "Neon </script><script>alert(1)</script>" });
    // Shortened since (publishing needed 50 words): this is about how it's written out.
    await setLiveDescription(api, event.eventId, 'Bring earplugs. </script><script>alert("x")</script> <!-- & more');
    const html = await eventPageHtml(event.slug);
    expect(html).not.toContain("<script>alert");
    const [data] = jsonLdIn(html);
    expect(data.name).toBe("Neon </script><script>alert(1)</script>");
    expect(data.description).toBe('Bring earplugs. </script><script>alert("x")</script> <!-- & more');
  });

  it("nobody's name is in the HTML: Who's Going, buyers and the organiser's contact stay out", async () => {
    const event = await publishedEvent(api, organiser, admin);
    for (const displayName of ["Mia Rosewater", "Ada Quillfeather", "Grace Thistledown", "Noor Emberlyn"]) {
      await goingMember(api, event, { displayName, email: `${displayName.split(" ")[1].toLowerCase()}@members.example` });
    }
    await insertOrder(api, event, "buyer@buyers.example", "paid", { buyerName: "Bea Buyerson" });
    const html = await eventPageHtml(event.slug);
    expect(html).toContain("Neon Static");
    for (const secret of ["Rosewater", "Quillfeather", "Thistledown", "Emberlyn", "members.example", "Buyerson", "buyers.example", application.contactEmail, organiser.email]) {
      expect(html, secret).not.toContain(secret);
    }
  });

  it("an event that isn't published, or no event, is a real 404 (notFound): nothing of the event is rendered", async () => {
    const hidden = await hiddenEvents();
    const suspended = await suspendedOrganiser();
    for (const event of [...Object.values(hidden), suspended.event]) {
      await expect(eventPageHtml(event.slug), event.title).rejects.toMatchObject({ digest: NOT_FOUND });
    }
    await expect(eventPageHtml("never-existed")).rejects.toMatchObject({ digest: NOT_FOUND });
  });

  it("a database error renders the same shell, never an error page", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mode.deps = { ...api.deps, db: failingDb };
    const html = await eventPageHtml(event.slug);
    expect(html).toContain("Loading event");
    expect(html).not.toContain("Neon Static");
    expect(jsonLdIn(html)).toEqual([]);
    error.mockRestore();
  });
});

describe("/events/[slug]: other events in the HTML (SEO audit M4)", () => {
  /** The event pages linked from the page's HTML, without this one. */
  function eventLinks(html: string, own: string): string[] {
    return [...new Set([...html.matchAll(/href="\/events\/([a-z0-9-]+)"/g)].map(([, slug]) => slug))].filter((slug) => slug !== own);
  }

  it("More from the organiser and Similar nearby are links in the server's HTML", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const sameHost = await publishedEvent(api, organiser, admin, { title: "Static Again", start: { date: `${SHOW_YEAR}-04-03`, time: "20:00" }, end: { date: `${SHOW_YEAR}-04-03`, time: "23:00" } });
    const other = await approvedOrganiser(api, admin, { displayName: "Fitzroy Sound", contactEmail: "fs@fs.example" });
    const near = await publishedEvent(api, other, admin, { title: "Round The Corner", venueName: "Bar Open", venueAddress: "317 Brunswick St", suburb: "Fitzroy" });
    const html = await eventPageHtml(event.slug);
    expect(html).toContain("More from Static Collective");
    expect(html).toContain("Similar nearby");
    expect(eventLinks(html, event.slug).sort()).toEqual([sameHost.slug, near.slug].sort());
    // The organiser is linked at their address (the slug), never the id's that redirects.
    expect(html).toContain('href="/organisers/static-collective"');
    expect(html).not.toContain(`href="/organisers/${organiser.organiserId}"`);
  });

  it("with nothing near and no other event by the organiser: More events, from the rest of the site", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const other = await approvedOrganiser(api, admin, { displayName: "Perth Paint", contactEmail: "pp@pp.example" });
    const far = await publishedEvent(api, other, admin, {
      title: "West Coast Opening",
      category: "art",
      venueName: "PICA",
      venueAddress: "51 James St",
      suburb: "Northbridge",
      state: "WA",
      timeZone: "Australia/Perth",
    });
    const html = await eventPageHtml(event.slug);
    expect(html).toContain("More events");
    expect(html).not.toContain("Similar nearby");
    expect(eventLinks(html, event.slug)).toEqual([far.slug]);
  });

  /** The rows readLiveEventRelated finds for a published event, read as its page reads it. */
  async function relatedFor(slug: string) {
    const read = await readEventPage(slug, deps);
    if (read.status !== "found") throw new Error(`no published event ${slug}`);
    return readLiveEventRelated(adaptPublicEvent(read.value), read.readAt);
  }

  /** Far from Melbourne, in the category and before the event: Perth. */
  const PERTH = { venueName: "PICA", venueAddress: "51 James St", suburb: "Northbridge", state: "WA", timeZone: "Australia/Perth" };
  const FREE = [{ id: "free", name: "Free", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }];

  /** `count` free events in the category on consecutive February days, by `by`. */
  async function februaryEvents(by: { token: string }, count: number, place: Record<string, unknown>) {
    for (let i = 0; i < count; i++) {
      const day = String(i + 1).padStart(2, "0");
      await publishedEvent(api, by, admin, { title: `February Night ${day}`, ticketTypes: FREE, start: { date: `${SHOW_YEAR}-02-${day}`, time: "20:00" }, end: { date: `${SHOW_YEAR}-02-${day}`, time: "23:00" }, ...place });
    }
  }

  it("a More events row from a whole category is the whole answer", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const other = await approvedOrganiser(api, admin, { displayName: "Perth Sound", contactEmail: "ps@ps.example" });
    const far = await publishedEvent(api, other, admin, { title: "West Coast Gig", ...PERTH });
    const { similar } = await relatedFor(event.slug);
    expect(similar).toMatchObject({ kind: "more", complete: true });
    expect(similar?.events.map((e) => e.slug)).toEqual([far.slug]);
  });

  // Code review H1 (PR 43's case): the category's first page can be all far away; a near one on a later page still
  // counts, so the server's More events is only what's on the page until the browser has read on.
  it("with none near on the category's first page and more after it: More events, not the whole answer", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const perth = await approvedOrganiser(api, admin, { displayName: "Perth Sound", contactEmail: "ps@ps.example" });
    await februaryEvents(perth, 21, PERTH);
    const other = await approvedOrganiser(api, admin, { displayName: "Fitzroy Sound", contactEmail: "fs@fs.example" });
    const near = await publishedEvent(api, other, admin, {
      title: "Round The Corner", ticketTypes: FREE, venueName: "Bar Open", venueAddress: "317 Brunswick St", suburb: "Fitzroy",
      start: { date: `${SHOW_YEAR}-05-01`, time: "20:00" }, end: { date: `${SHOW_YEAR}-05-01`, time: "23:00" },
    });
    const { similar } = await relatedFor(event.slug);
    expect(similar).toMatchObject({ kind: "more", complete: false });
    expect(similar?.events.map((e) => e.title)).toEqual(["February Night 01", "February Night 02", "February Night 03", "February Night 04"]);
    // The cards are in the HTML meanwhile.
    const html = await eventPageHtml(event.slug);
    expect(html).toContain("More events");
    expect(html).not.toContain(near.slug);
  });

  it("with the category's first page all the organiser's own and nothing else: left to the browser, never an empty row", async () => {
    const event = await publishedEvent(api, organiser, admin);
    await februaryEvents(organiser, 20, {});
    const { similar } = await relatedFor(event.slug);
    expect(similar).toBeUndefined();
  });

  it("when the wider read fails: More events from the category alone, not the whole answer (and nothing: left to the browser)", async () => {
    const event = await publishedEvent(api, organiser, admin);
    const perth = await approvedOrganiser(api, admin, { displayName: "Perth Sound", contactEmail: "ps@ps.example" });
    const far = await publishedEvent(api, perth, admin, { title: "West Coast Gig", ...PERTH });
    caches.answer = (name, [category]) => (name === "events-first-page" && category === "all" ? Promise.reject(new Error("down")) : undefined);
    const { similar } = await relatedFor(event.slug);
    expect(similar).toMatchObject({ kind: "more", complete: false });
    expect(similar?.events.map((e) => e.slug)).toEqual([far.slug]);

    const lone = await publishedEvent(api, organiser, admin, { title: "Alone Again", category: "art" });
    expect((await relatedFor(lone.slug)).similar).toBeUndefined();
  });

  it("anything unexpected leaves the rows to the browser, never a 500", async () => {
    const event = await publishedEvent(api, organiser, admin);
    // A cached page of a shape this build doesn't expect.
    caches.answer = (name) => (name === "events-first-page" ? Promise.resolve({ mode: "live", items: [null], readAt: Date.now() }) : undefined);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await relatedFor(event.slug)).toEqual({});
      expect(errors).toHaveBeenCalledWith("Event page rendered without its related events:", expect.any(String));
    } finally {
      errors.mockRestore();
    }
  });

  it("the organiser read is cached with the feed's tag and this deployment in its key", () => {
    const made = caches.made.find(({ keyParts }) => keyParts?.[0] === "event-page-organiser");
    expect(made?.keyParts).toContain(FEED_CACHE_VERSION);
    expect(made?.options).toEqual({ revalidate: FEED_CACHE_SECONDS, tags: [EVENTS_FEED_TAG] });
  });

  it("a cached organiser read older than the feed's whole CDN window is read again; a fresh one is used", async () => {
    const event = await publishedEvent(api, organiser, admin);
    await publishedEvent(api, organiser, admin, { title: "Static Again", start: { date: `${SHOW_YEAR}-04-03`, time: "20:00" }, end: { date: `${SHOW_YEAR}-04-03`, time: "23:00" } });
    // A copy that says they have no profile: too old, so the page reads it afresh.
    caches.answer = (name) => (name === "event-page-organiser" ? Promise.resolve({ profile: null, readAt: Date.now() - FEED_MAX_AGE_MS - 1 }) : undefined);
    expect((await relatedFor(event.slug)).organiser).toMatchObject({ status: "ready", upcoming: [expect.objectContaining({ title: "Static Again" })] });
    // Recent enough: as it is.
    caches.answer = (name) => (name === "event-page-organiser" ? Promise.resolve({ profile: null, readAt: Date.now() - 1000 }) : undefined);
    expect((await relatedFor(event.slug)).organiser).toEqual({ status: "none" });
  });

  it("the line-up's names are its performers in the structured data; never the organiser", async () => {
    const event = await publishedEvent(api, organiser, admin, {
      sections: [{ type: "lineup", items: [{ name: "Mia Rose", detail: "Headliner" }, { name: "DJ Static" }] }],
    });
    const [data] = jsonLdIn(await eventPageHtml(event.slug));
    expect(data.performer).toEqual([
      { "@type": "PerformingGroup", name: "Mia Rose" },
      { "@type": "PerformingGroup", name: "DJ Static" },
    ]);
  });
});

describe("readOrganiserPage and /organisers/[organiserId]", () => {
  it("an approved organiser's profile is exactly what GET /api/organisers/{id}/profile answers, and is in the page's HTML", async () => {
    const upcoming = await publishedEvent(api, organiser, admin, { title: "Coming Up Loud" });
    const read = await readOrganiserPage(organiser.organiserId, deps);
    const answer = await api.call(getPublicOrganiserProfile, { params: { organiserId: organiser.organiserId } });
    expect(answer.status).toBe(200);
    expect(read.status).toBe("found");
    if (read.status !== "found") return;
    expect(read.value).toEqual(answer.body);
    expect(read.value.upcomingEvents.map((event) => event.slug)).toEqual([upcoming.slug]);
    // Their address (20270104000000_organiser_slugs.sql) reads the same profile, by the page and the route.
    const slug = read.value.slug!;
    expect(slug).toBe("static-collective");
    expect(await readOrganiserPage(slug, deps)).toEqual({ ...read, readAt: expect.any(Number) });
    expect((await api.call(getPublicOrganiserProfile, { params: { organiserId: slug } })).body).toEqual(answer.body);

    const html = renderToString(await organiserPage(slug));
    expect(html).toMatch(/<h1[^>]*>[\s\S]*Static Collective[\s\S]*<\/h1>/);
    // Their structured data, from the same read: their page is the slug's address (the id's 308s there).
    expect(jsonLdIn(html)).toEqual([
      expect.objectContaining({
        "@type": "Organization",
        name: "Static Collective",
        url: `${SITE_URL}/organisers/${slug}`,
        description: "Warehouse gigs in Collingwood.",
      }),
    ]);
    for (const text of ["Warehouse gigs in Collingwood.", "Coming Up Loud"]) expect(html, text).toContain(text);
    // Their contact email and account are never part of a public profile.
    for (const secret of [application.contactEmail, organiser.email, organiser.userId]) expect(html, secret).not.toContain(secret);
  });

  it("the old address (the id) redirects permanently (308) to the organiser's slug", async () => {
    await expect(organiserPage(organiser.organiserId)).rejects.toMatchObject({
      digest: "NEXT_REDIRECT;replace;/organisers/static-collective;308;",
    });
    // A second organiser of the same name gets the next free address.
    const twin = await approvedOrganiser(api, admin);
    await expect(organiserPage(twin.organiserId)).rejects.toMatchObject({
      digest: "NEXT_REDIRECT;replace;/organisers/static-collective-2;308;",
    });
    expect(renderToString(await organiserPage("static-collective-2"))).toMatch(/<h1[^>]*>[\s\S]*Static Collective[\s\S]*<\/h1>/);
  });

  it("anyone else is not found, and their page is a 404 with nothing of theirs: pending, suspended, unknown, not a uuid", async () => {
    const applicant = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: applicant.token, body: { ...application, displayName: "Pending Presents" } });
    const suspended = await suspendedOrganiser();
    const [{ slug: suspendedSlug }] = await api.db.query<{ slug: string }>(`select slug from public.organisers where id = $1`, [
      suspended.organiserId,
    ]);
    // A suspended organiser keeps their address, but it shows nothing (as their id doesn't); a pending one has none.
    expect(suspendedSlug).toBe("gone-presents");
    for (const organiserId of [applied.body.organiserId as string, suspended.organiserId, suspendedSlug, "pending-presents", crypto.randomUUID(), "not-a-uuid", "Not A Slug"]) {
      expect(await readOrganiserPage(organiserId, deps), organiserId).toEqual({ status: "not-found" });
      expect((await api.call(getPublicOrganiserProfile, { params: { organiserId } })).status, organiserId).toBe(404);
      await expect(organiserPage(organiserId), organiserId).rejects.toMatchObject({ digest: NOT_FOUND });
    }
    const html = renderToString(OrganiserNotFound());
    expect(html).toContain("This organiser isn’t available");
  });

  it("a database error is `unavailable`, and the page still renders (it loads in the browser)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = () => ({ ...api.deps, db: failingDb });
    expect(await readOrganiserPage(organiser.organiserId, down)).toEqual({ status: "unavailable" });
    expect(error.mock.calls[0][0]).toBe("Organiser page rendered without its content:");
    mode.deps = down();
    const html = renderToString(await organiserPage(organiser.organiserId));
    expect(html).not.toContain("Static Collective");
    // Nothing was read, so no structured data either.
    expect(jsonLdIn(html)).toEqual([]);
    error.mockRestore();
  });
});

describe("the sitemap", () => {
  const urls = async () => (await sitemap()).map((entry) => entry.url);

  it("lists the static pages, every published event that hasn't ended and every approved organiser with one", async () => {
    const first = await publishedEvent(api, organiser, admin, { title: "First Night" });
    const second = await publishedEvent(api, organiser, admin, { title: "Second Night", start: { date: `${SHOW_YEAR}-04-01`, time: "19:00" }, end: { date: `${SHOW_YEAR}-04-01`, time: "22:00" } });

    const entries = await readSitemapEntries(api.db);
    expect(entries.events.map((event) => event.key)).toEqual([first.slug, second.slug]);
    // By their address (20270104000000_organiser_slugs.sql), not their id.
    expect(entries.organisers.map((o) => o.key)).toEqual(["static-collective"]);
    for (const page of [...entries.events, ...entries.organisers]) expect(page.lastModified).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    // Both are paid Music events: of the category pages, only /live-music has upcoming events.
    expect(await urls()).toEqual([
      ...SITEMAP_STATIC_PATHS.map((path) => `${SITE_URL}${path}`),
      `${SITE_URL}/live-music`,
      `${SITE_URL}/events/${first.slug}`,
      `${SITE_URL}/events/${second.slug}`,
      `${SITE_URL}/organisers/static-collective`,
    ]);
  });

  it("never lists what isn't public: drafts, events in review, rejected or unpublished, and organisers who aren't approved", async () => {
    const live = await publishedEvent(api, organiser, admin, { title: "Live Night" });
    const hidden = await hiddenEvents();
    const suspended = await suspendedOrganiser();
    const applicant = await api.signUp();
    const applied = await api.call(applyAsOrganiser, { token: applicant.token, body: { ...application, displayName: "Pending Presents" } });

    const listed = await urls();
    expect(listed.filter((url) => url.includes("/events/"))).toEqual([`${SITE_URL}/events/${live.slug}`]);
    expect(listed.filter((url) => /\/organisers\/(?!apply$)[^/]+$/.test(url))).toEqual([`${SITE_URL}/organisers/static-collective`]);
    const all = listed.join("\n");
    for (const event of [...Object.values(hidden), suspended.event]) expect(all, event.title).not.toContain(event.slug);
    for (const key of [suspended.organiserId, "gone-presents", applied.body.organiserId as string, "pending-presents"]) expect(all).not.toContain(key);
  });

  it("leaves out an approved organiser with nothing published, and keeps one whose only published event has ended", async () => {
    const empty = await approvedOrganiser(api, admin, { displayName: "Quiet Presents", contactEmail: "quiet@quiet.example" });
    const drafting = await approvedOrganiser(api, admin, { displayName: "Drafting Presents", contactEmail: "drafting@drafting.example" });
    await draftEvent(api, drafting, { title: "Not Yet" });
    const past = await approvedOrganiser(api, admin, { displayName: "Past Presents", contactEmail: "past@past.example" });
    const ended = await publishedEvent(api, past, admin, { title: "Long Gone" });
    await api.db.query(`alter table public.events disable trigger user`);
    await api.db.query(
      `update public.events set starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '3 hours' where id = $1`,
      [ended.eventId],
    );
    await api.db.query(`alter table public.events enable trigger user`);
    // The fixture's organiser has nothing published either until here.
    expect((await readSitemapEntries(api.db)).organisers.map((o) => o.key)).toEqual(["past-presents"]);

    await publishedEvent(api, organiser, admin);
    const listed = (await readSitemapEntries(api.db)).organisers.map((o) => o.key);
    expect(listed.sort()).toEqual(["past-presents", "static-collective"]);
    for (const key of [empty.organiserId, "quiet-presents", drafting.organiserId, "drafting-presents"]) expect(listed).not.toContain(key);
    // Their profiles are still served.
    expect((await readOrganiserPage(empty.organiserId, deps)).status).toBe("found");
  });

  it("leaves out an event once it has ended (its page stays, but it's no longer listed)", async () => {
    const ended = await publishedEvent(api, organiser, admin, { title: "Last Summer" });
    const upcoming = await publishedEvent(api, organiser, admin, { title: "Next Summer" });
    await api.db.query(`alter table public.events disable trigger user`);
    await api.db.query(
      `update public.events set starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '3 hours' where id = $1`,
      [ended.eventId],
    );
    await api.db.query(`alter table public.events enable trigger user`);
    expect((await readSitemapEntries(api.db)).events.map((event) => event.key)).toEqual([upcoming.slug]);
    // Its page is still served.
    expect((await readEventPage(ended.slug, deps)).status).toBe("found");
  });

  it("lists a category page only while it has upcoming events, as the page's own read shows them", async () => {
    const listings = async () => (await urls()).filter((url) => LISTING_PAGE_PATHS.some((path) => url === `${SITE_URL}${path}`));
    expect(await listings()).toEqual([]);

    const art = await publishedEvent(api, organiser, admin, {
      title: "Free Opening",
      category: "art",
      ticketTypes: [{ id: "ga", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }],
    });
    expect(await listings()).toEqual([`${SITE_URL}/art`, `${SITE_URL}/free`]);

    // Once it has ended, both are empty again (no recently ended events on these pages).
    await api.db.query(`alter table public.events disable trigger user`);
    await api.db.query(
      `update public.events set starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '3 hours' where id = $1`,
      [art.eventId],
    );
    await api.db.query(`alter table public.events enable trigger user`);
    expect(await listings()).toEqual([]);
  });

  it("only addresses: no titles, names or contact details", async () => {
    await publishedEvent(api, organiser, admin);
    const text = JSON.stringify(await sitemap());
    for (const secret of ["Neon Static", "Static Collective", application.contactEmail, organiser.email]) expect(text).not.toContain(secret);
  });

  it("while the site is running a database error fails the rebuild (the last good sitemap stays); a build lists the static and category pages", async () => {
    mode.deps = { ...api.deps, db: failingDb };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sitemap()).rejects.toThrow("ECONNREFUSED");

    error.mockClear();
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    // A category page whose read failed is kept (as its page stays indexed then).
    expect((await sitemap()).map((entry) => entry.url)).toEqual([...SITEMAP_STATIC_PATHS, ...LISTING_PAGE_PATHS].map((path) => `${SITE_URL}${path}`));
    const built = error.mock.calls.find((call) => call[0] === "Sitemap built without events:");
    expect(built).toBeDefined();
    expect(String(built?.[1])).not.toContain("someone@example.com");
    for (const call of error.mock.calls) expect(String(call[1]), String(call[0])).not.toContain("someone@example.com");
    error.mockRestore();
    vi.unstubAllEnvs();
  });
});
