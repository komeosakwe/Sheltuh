import { ApiError, type ApiClient, type RequestOptions } from "~/api/client";
import { loadDoorEvents, MAX_PAGES, NotAnOrganiserError } from "~/door/load-door-events";
import { DOOR_OPENS_BEFORE_MS } from "~/door/picker";
import { ADMIN_ID, adminRecord, eventUuid, OWN_ID, summaryItem } from "./fixtures";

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
const ids = (load: { events: { eventId: string }[] }) => load.events.map((e) => e.eventId);

describe("loading the door's events", () => {
  it("asks an organiser for their live events only, and keeps Sheltüh-ticketed ones with uuid ids", async () => {
    const api = fakeApi(() =>
      page([summaryItem(), summaryItem({ eventId: eventUuid(9), ticketingMode: "external" }), summaryItem({ eventId: "../../admin" })]),
    );
    const load = await loadDoorEvents(api, { isAdmin: false, now: NOW });
    expect(api.paths).toEqual(["/organisers/me/events/summary?filter=live&limit=50"]);
    expect(ids(load)).toEqual([OWN_ID]);
    expect(load).toMatchObject({ more: null, freshUntil: null });
  });

  it("adds Sheltüh-run events for an admin, each event once", async () => {
    const api = fakeApi((path) =>
      path.startsWith("/admin/events")
        ? page([adminRecord(), adminRecord({ eventId: OWN_ID }), adminRecord({ eventId: eventUuid(9), ticketingMode: "external" })])
        : page([summaryItem()]),
    );
    const load = await loadDoorEvents(api, { isAdmin: true, now: NOW });
    expect(api.paths).toContain("/admin/events?status=published&platformManaged=1&upcoming=1&limit=50");
    expect(load.events.map((e) => [e.eventId, e.runBy])).toEqual([
      [OWN_ID, "organiser"],
      [ADMIN_ID, "sheltuh"],
    ]);
  });

  it("gives an admin with no organiser of their own just the Sheltüh-run events", async () => {
    const api = fakeApi((path) => {
      if (path.startsWith("/admin/events")) return page([adminRecord()]);
      throw new ApiError(403, "You need an approved organiser.");
    });
    expect(ids(await loadDoorEvents(api, { isAdmin: true, now: NOW }))).toEqual([ADMIN_ID]);
  });

  it("leaves Sheltüh-run events out, and says so, when the site asks an admin for a two-step sign-in code", async () => {
    const needsCode = () => new ApiError(403, "Enter your two-step sign-in code to continue.", undefined, { code: "mfa_required" });
    const withOwn = fakeApi((path) => {
      if (path.startsWith("/admin/events")) throw needsCode();
      return page([summaryItem()]);
    });
    const load = await loadDoorEvents(withOwn, { isAdmin: true, now: NOW });
    expect(ids(load)).toEqual([OWN_ID]);
    expect(load.sheltuhRunNeedWebsite).toBe(true);

    // No organiser of their own: the organiser list asks for the code too. Nothing to show, and no error.
    const adminOnly = fakeApi(() => {
      throw needsCode();
    });
    expect(await loadDoorEvents(adminOnly, { isAdmin: true, now: NOW })).toMatchObject({ events: [], sheltuhRunNeedWebsite: true });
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
});

describe("paging", () => {
  const soon = (n: number) => summaryItem({ eventId: eventUuid(n), startsAt: "2026-11-28T10:00:00.000Z", endsAt: "2026-11-28T12:00:00.000Z" });
  const farOff = summaryItem({ eventId: eventUuid(99), startsAt: "2026-12-05T10:00:00.000Z", endsAt: "2026-12-05T12:00:00.000Z" });

  it("stops once a page can't hold an open door, and says when that could change", async () => {
    const api = fakeApi((path) => (path.includes("cursor=c1") ? page([farOff], "c2") : page([soon(1)], "c1")));
    const load = await loadDoorEvents(api, { isAdmin: false, now: NOW });
    expect(api.paths).toHaveLength(2);
    expect(ids(load)).toEqual([eventUuid(1), eventUuid(99)]);
    expect(load.more).toBeNull();
    // The next unread event starts no sooner than the far-off one: it could be in the window 12 hours before that.
    expect(load.freshUntil).toBe(Date.parse(farOff.startsAt) - DOOR_OPENS_BEFORE_MS);
  });

  it("never reads more than MAX_PAGES at once, and doesn't pass a cut-short list off as complete", async () => {
    let n = 0;
    const api = fakeApi((path) => {
      n += 1;
      return page([soon(n)], `c${n}`);
    });
    const first = await loadDoorEvents(api, { isAdmin: false, now: NOW });
    expect(api.paths).toHaveLength(MAX_PAGES);
    expect(first.more).toEqual({ own: `c${MAX_PAGES}`, platform: undefined });
    expect(first.freshUntil).toBeNull();

    // "Load more" reads on from where it stopped, and only the list that stopped.
    const next = await loadDoorEvents(api, { isAdmin: true, now: NOW, from: first.more ?? undefined });
    expect(api.paths[MAX_PAGES]).toBe(`/organisers/me/events/summary?filter=live&cursor=c${MAX_PAGES}&limit=50`);
    expect(api.paths.some((path) => path.startsWith("/admin/events"))).toBe(false);
    expect(ids(next)[0]).toBe(eventUuid(MAX_PAGES + 1));
  });
});
