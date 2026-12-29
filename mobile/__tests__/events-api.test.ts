import { ApiError, createApiClient } from "~/api/client";
import {
  eventListQuery,
  getEventBySlug,
  getGoingCount,
  getHostProfile,
  isEventSlug,
  listUpcomingEvents,
  NotFoundError,
  recordOutbound,
  recordShare,
  recordView,
} from "~/api/events";
import { eventId, fakeApi, HOST_ID, publicEvent, queryOf } from "./fan-fixtures";

describe("the fan side's API calls", () => {
  it("builds the feed's query: upcoming always, then each parameter it's given", () => {
    expect(eventListQuery({})).toBe("upcoming=1");
    expect(
      queryOf(
        `/events?${eventListQuery({ category: "art", onOrAfter: "2026-11-14", pricing: "free", q: "  zine fair ", limit: 50, cursor: "40" })}`,
      ),
    ).toEqual({ upcoming: "1", category: "art", onOrAfter: "2026-11-14", pricing: "free", q: "zine fair", limit: "50", cursor: "40" });
    // The server trims q to 100 characters; so does the app.
    expect(queryOf(`/events?${eventListQuery({ q: "x".repeat(150) })}`).q).toHaveLength(100);
  });

  it("builds the request for a host name whose 100th character is half an emoji", async () => {
    // Organiser names run to 120 characters; a host's suggestion searches for the name. Cutting 🎨 in half left a
    // lone surrogate, which React Native's URLSearchParams (encodeURIComponent) throws on.
    const name = `${"x".repeat(99)}🎨 Studio`;
    const query = eventListQuery({ q: name, limit: 20 });
    expect(() => decodeURIComponent(query)).not.toThrow();
    expect(query).not.toContain("%EF%BF%BD");
    const api = fakeApi(() => ({ items: [] }));
    await listUpcomingEvents(api, { q: name, limit: 20 });
    expect(queryOf(api.calls[0]?.path ?? "")).toEqual({ upcoming: "1", q: "x".repeat(99), limit: "20" });
  });

  it("lists events with no token, adapted to the web's shape, and says where the next page starts", async () => {
    const api = fakeApi(() => ({ items: [publicEvent(1), publicEvent(2)], nextCursor: "20" }));
    const page = await listUpcomingEvents(api, { limit: 20 });
    expect(api.calls[0]?.path).toBe("/events?upcoming=1&limit=20");
    expect(api.calls[0]?.options.auth).toBe(false);
    expect(page.nextCursor).toBe("20");
    expect(page.events.map((event) => event.id)).toEqual([eventId(1), eventId(2)]);
    // adaptPublicEvent: the generated poster and the ticketing mode are there.
    expect(page.events[0]).toMatchObject({ slug: "event-1", ticketingMode: "sheltuh", poster: expect.objectContaining({ pattern: expect.any(String) }) });
    const last = await listUpcomingEvents(fakeApi(() => ({ items: [] })), {});
    expect(last.nextCursor).toBeNull();
  });

  it("never sends the door's token, through the real client either", async () => {
    const fetch = jest.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } }));
    const getToken = jest.fn(async () => "door-token");
    const api = createApiClient({ origin: "https://sheltuh.example", getToken, fetch: fetch as unknown as typeof globalThis.fetch });
    await listUpcomingEvents(api, {});
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
    expect(getToken).not.toHaveBeenCalled();
  });

  it("reads an event by its slug, and a 404 is not found", async () => {
    const api = fakeApi((path) => {
      if (path === "/events/slug/here-and-now") return publicEvent(1, { slug: "here-and-now" });
      throw new ApiError(404, "Event not found.");
    });
    await expect(getEventBySlug(api, "here-and-now")).resolves.toMatchObject({ id: eventId(1), slug: "here-and-now" });
    expect(api.calls[0]?.options.auth).toBe(false);
    await expect(getEventBySlug(api, "gone")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("makes no request for a slug or id that isn't well formed", async () => {
    const api = fakeApi(() => {
      throw new Error("no request expected");
    });
    for (const slug of ["", "Upper", "../door", "a--b", "-a", "a/b", "%2F", "a b"]) {
      expect(isEventSlug(slug)).toBe(false);
      await expect(getEventBySlug(api, slug)).rejects.toBeInstanceOf(NotFoundError);
    }
    await expect(getHostProfile(api, "apply")).rejects.toBeInstanceOf(NotFoundError);
    await expect(getGoingCount(api, { id: "nope", ticketingMode: "sheltuh" })).rejects.toBeInstanceOf(NotFoundError);
    await recordView(api, "nope", { source: "direct" });
    await recordOutbound(api, "nope");
    await recordShare(api, "nope", "app_share");
    expect(api.calls).toEqual([]);
  });

  it("passes other errors on as they came", async () => {
    const api = fakeApi(() => {
      throw new ApiError(500, "Something went wrong.");
    });
    await expect(getEventBySlug(api, "x")).rejects.toMatchObject({ status: 500 });
  });

  it("reads Who's Going for a Sheltüh event and the external count for one sold elsewhere", async () => {
    const api = fakeApi(() => ({ count: 113, closed: false, countHidden: false }));
    await getGoingCount(api, { id: eventId(1), ticketingMode: "sheltuh" });
    await getGoingCount(api, { id: eventId(2), ticketingMode: "external" });
    expect(api.calls.map((call) => call.path)).toEqual([`/events/${eventId(1)}/going`, `/events/${eventId(2)}/external-going`]);
    expect(api.calls.every((call) => call.options.auth === false)).toBe(true);
  });

  it("reads a host's profile with its events adapted, and a 404 is not found", async () => {
    const api = fakeApi((path) => {
      if (path === `/organisers/${HOST_ID}/profile`) {
        return { organiserId: HOST_ID, displayName: "Here & Now", upcomingEvents: [publicEvent(1)], recentEvents: [publicEvent(2)] };
      }
      throw new ApiError(404, "Not found.");
    });
    const profile = await getHostProfile(api, HOST_ID);
    expect(profile.upcomingEvents[0]?.id).toBe(eventId(1));
    expect(profile.recentEvents[0]?.id).toBe(eventId(2));
    await expect(getHostProfile(api, "22222222-2222-4222-8222-222222222222")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("sends the beacons as JSON, public, expecting no body", async () => {
    const api = fakeApi(() => undefined);
    await recordView(api, eventId(1), { source: "direct", code: "abc234" });
    await recordView(api, eventId(1), { source: "direct" });
    await recordOutbound(api, eventId(1));
    await recordShare(api, eventId(1), "app_share");
    expect(api.calls).toEqual([
      { path: `/events/${eventId(1)}/view`, options: { method: "POST", body: { source: "direct", code: "abc234" }, auth: false, noContent: true } },
      { path: `/events/${eventId(1)}/view`, options: { method: "POST", body: { source: "direct" }, auth: false, noContent: true } },
      { path: `/events/${eventId(1)}/outbound`, options: { method: "POST", body: {}, auth: false, noContent: true } },
      { path: `/events/${eventId(1)}/shares`, options: { method: "POST", body: { method: "app_share" }, auth: false, noContent: true } },
    ]);
  });
});
