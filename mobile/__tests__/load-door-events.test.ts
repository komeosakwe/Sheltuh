import { ApiError, type ApiClient, type RequestOptions } from "~/api/client";
import { loadDoorEvents, MAX_PAGES, NotAnOrganiserError } from "~/door/load-door-events";
import { adminRecord, summaryItem } from "./fixtures";

const NOW = Date.parse("2026-11-28T09:00:00.000Z");

/** An ApiClient whose answers come from `route`, recording the paths asked for. */
function fakeApi(route: (path: string) => unknown | Promise<unknown>): ApiClient & { paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    origin: "https://sheltuh.example",
    assetUrl: () => undefined,
    async request<T>(path: string, _options?: RequestOptions): Promise<T> {
      paths.push(path);
      return (await route(path)) as T;
    },
  };
}

const page = <T>(items: T[], nextCursor?: string) => ({ items, nextCursor, counts: {} });

describe("loading the door's events", () => {
  it("asks an organiser for their live events only", async () => {
    const api = fakeApi(() => page([summaryItem(), summaryItem({ eventId: "ext", ticketingMode: "external" })]));
    const events = await loadDoorEvents(api, { isAdmin: false, now: NOW });
    expect(api.paths).toEqual(["/organisers/me/events/summary?filter=live&limit=50"]);
    expect(events.map((e) => e.eventId)).toEqual(["ev-own"]);
  });

  it("adds Sheltüh-run events for an admin, each event once", async () => {
    const api = fakeApi((path) =>
      path.startsWith("/admin/events")
        ? page([adminRecord(), adminRecord({ eventId: "ev-own" }), adminRecord({ eventId: "ext", ticketingMode: "external" })])
        : page([summaryItem()]),
    );
    const events = await loadDoorEvents(api, { isAdmin: true, now: NOW });
    expect(api.paths).toContain("/admin/events?status=published&platformManaged=1&upcoming=1&limit=50");
    expect(events.map((e) => [e.eventId, e.runBy])).toEqual([
      ["ev-own", "organiser"],
      ["ev-admin", "sheltuh"],
    ]);
  });

  it("gives an admin with no organiser of their own just the Sheltüh-run events", async () => {
    const api = fakeApi((path) => {
      if (path.startsWith("/admin/events")) return page([adminRecord()]);
      throw new ApiError(403, "You need an approved organiser.");
    });
    const events = await loadDoorEvents(api, { isAdmin: true, now: NOW });
    expect(events.map((e) => e.eventId)).toEqual(["ev-admin"]);
  });

  it("is NotAnOrganiserError for anyone else's 403, and passes other errors on", async () => {
    const forbidden = fakeApi(() => {
      throw new ApiError(403, "You need an approved organiser.");
    });
    await expect(loadDoorEvents(forbidden, { isAdmin: false, now: NOW })).rejects.toBeInstanceOf(NotAnOrganiserError);

    const down = fakeApi(() => {
      throw new ApiError(503, "Down.");
    });
    await expect(loadDoorEvents(down, { isAdmin: false, now: NOW })).rejects.toMatchObject({ status: 503 });

    const adminDown = fakeApi((path) => {
      if (path.startsWith("/admin/events")) throw new ApiError(500, "Broken.");
      return page([summaryItem()]);
    });
    await expect(loadDoorEvents(adminDown, { isAdmin: true, now: NOW })).rejects.toMatchObject({ status: 500 });
  });

  it("reads more pages only while they can still hold an open door, and never too many", async () => {
    const soon = (id: string) => summaryItem({ eventId: id, startsAt: "2026-11-28T10:00:00.000Z", endsAt: "2026-11-28T12:00:00.000Z" });
    const farOff = summaryItem({ eventId: "far", startsAt: "2026-12-05T10:00:00.000Z", endsAt: "2026-12-05T12:00:00.000Z" });
    const twoPages = fakeApi((path) => (path.includes("cursor=c1") ? page([farOff], "c2") : page([soon("a")], "c1")));
    const events = await loadDoorEvents(twoPages, { isAdmin: false, now: NOW });
    expect(twoPages.paths).toHaveLength(2);
    expect(events.map((e) => e.eventId)).toEqual(["a", "far"]);

    let n = 0;
    const endless = fakeApi(() => page([soon(`e${n++}`)], `c${n}`));
    await loadDoorEvents(endless, { isAdmin: false, now: NOW });
    expect(endless.paths).toHaveLength(MAX_PAGES);
  });
});
