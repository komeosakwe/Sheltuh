import { ApiError, createApiClient, OFFLINE_MESSAGE, RequestAbortedError } from "~/api/client";
import {
  followOrganiser,
  getFollowingIds,
  getMyOrganiser,
  getSavedEvents,
  getSavedIds,
  MemberError,
  memberErrorKind,
  saveEvent,
  toMemberError,
  unfollowOrganiser,
  unsaveEvent,
} from "~/api/member";
import { eventId, fakeApi, HOST_ID, publicEvent } from "./fan-fixtures";

const failing = (error: unknown) => fakeApi(() => Promise.reject(error));

describe("a fan's own API calls", () => {
  it("saves and unsaves with PUT and DELETE on the event's favourite, with the account's token", async () => {
    const api = fakeApi((path, options) => ({ eventId: eventId(1), favourited: options.method === "PUT" }));
    await expect(saveEvent(api, eventId(1))).resolves.toBe(true);
    await expect(unsaveEvent(api, eventId(1))).resolves.toBe(false);
    expect(api.calls.map(({ path, options }) => [options.method, path])).toEqual([
      ["PUT", `/events/${eventId(1)}/favourite`],
      ["DELETE", `/events/${eventId(1)}/favourite`],
    ]);
    // The token goes (auth isn't turned off), and there's no body.
    expect(api.calls.every(({ options }) => options.auth === undefined && options.body === undefined)).toBe(true);
  });

  it("follows with an empty body, never notifyNewEvents (Spam Act), and unfollows with DELETE's 204", async () => {
    const api = fakeApi((_path, options) => (options.method === "POST" ? { following: true, notifyNewEvents: false } : undefined));
    await expect(followOrganiser(api, HOST_ID)).resolves.toBe(true);
    await expect(unfollowOrganiser(api, HOST_ID)).resolves.toBeUndefined();
    expect(api.calls[0]).toMatchObject({ path: `/organisers/${HOST_ID}/follow`, options: { method: "POST", body: {} } });
    expect(JSON.stringify(api.calls[0]?.options.body)).not.toContain("notify");
    expect(api.calls[1]).toMatchObject({ path: `/organisers/${HOST_ID}/follow`, options: { method: "DELETE", noContent: true } });
  });

  it("never puts an id that isn't a uuid into a path: not found, with no request", async () => {
    const api = fakeApi(() => ({}));
    for (const bad of ["../me", "abc", `${eventId(1)}/x`, ""]) {
      await expect(saveEvent(api, bad)).rejects.toMatchObject({ name: "MemberError", kind: "not-found" });
      await expect(unsaveEvent(api, bad)).rejects.toMatchObject({ kind: "not-found" });
      await expect(followOrganiser(api, bad)).rejects.toMatchObject({ kind: "not-found" });
      await expect(unfollowOrganiser(api, bad)).rejects.toMatchObject({ kind: "not-found" });
    }
    expect(api.calls).toHaveLength(0);
  });

  it("reads the saved and followed ids", async () => {
    const api = fakeApi((path) =>
      path === "/favourites/ids" ? { eventIds: [eventId(2), eventId(1)] } : { organiserIds: [HOST_ID] },
    );
    await expect(getSavedIds(api)).resolves.toEqual([eventId(2), eventId(1)]);
    await expect(getFollowingIds(api)).resolves.toEqual([HOST_ID]);
    expect(api.calls.map((call) => call.path)).toEqual(["/favourites/ids", "/me/following/ids"]);
  });

  it("reads saved events page by page, adapted to the web's shape, with when each was saved", async () => {
    const api = fakeApi((path) =>
      path === "/favourites"
        ? { items: [{ ...publicEvent(1), favouritedAt: "2026-12-01T00:00:00.000Z" }], nextCursor: "abc=" }
        : { items: [] },
    );
    const first = await getSavedEvents(api);
    expect(first.nextCursor).toBe("abc=");
    expect(first.items[0]).toMatchObject({ savedAt: "2026-12-01T00:00:00.000Z", event: { id: eventId(1), slug: "event-1", ticketingMode: "sheltuh" } });
    expect(first.items[0]?.event).not.toHaveProperty("favouritedAt");
    const last = await getSavedEvents(api, "abc=");
    expect(api.calls[1]?.path).toBe("/favourites?cursor=abc%3D");
    expect(last).toEqual({ items: [], nextCursor: null });
  });

  it("reads the account's own host, and null when it has none (404)", async () => {
    const record = { organiserId: HOST_ID, displayName: "Here & Now", status: "approved" };
    await expect(getMyOrganiser(fakeApi(() => record))).resolves.toEqual(record);
    await expect(getMyOrganiser(failing(new ApiError(404, "No organiser application found.")))).resolves.toBeNull();
    await expect(getMyOrganiser(failing(new ApiError(401, "Signed out.")))).rejects.toMatchObject({ kind: "signed-out", status: 401 });
  });

  it("maps the API's errors: 401 session, 403 confirm email, 409 limit, 429 rate, 404 gone, 400 refused", async () => {
    expect([401, 403, 409, 429, 404, 400, 500, 0].map(memberErrorKind)).toEqual([
      "signed-out",
      "unverified",
      "limit",
      "rate-limited",
      "not-found",
      "refused",
      "failed",
      "failed",
    ]);
    const limit = new ApiError(409, "You've saved 500 events, the most you can. Remove some to save more.");
    await expect(saveEvent(failing(limit), eventId(1))).rejects.toMatchObject({ kind: "limit", status: 409, message: limit.message });
    await expect(followOrganiser(failing(new ApiError(403, "Verify your email.")), HOST_ID)).rejects.toMatchObject({ kind: "unverified" });
    const rate = new ApiError(429, "Slow down.", undefined, undefined, 60_000);
    await expect(followOrganiser(failing(rate), HOST_ID)).rejects.toMatchObject({ kind: "rate-limited", retryAfterMs: 60_000 });
    await expect(getSavedIds(failing(new ApiError(0, OFFLINE_MESSAGE)))).rejects.toMatchObject({ kind: "failed", status: 0, message: OFFLINE_MESSAGE });
    await expect(getFollowingIds(failing(new ApiError(401, "Signed out.")))).rejects.toBeInstanceOf(MemberError);
  });

  it("lets the caller's own cancel through as it came", async () => {
    const cancel = new RequestAbortedError();
    await expect(saveEvent(failing(cancel), eventId(1))).rejects.toBe(cancel);
    expect(toMemberError(cancel)).toBe(cancel);
    expect(toMemberError(new Error("boom"))).toMatchObject({ kind: "failed", message: "boom" });
  });

  it("goes through the real client: PUT with the Bearer token, and an unfollow's 204", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return init.method === "DELETE"
        ? new Response(null, { status: 204 })
        : new Response(JSON.stringify({ eventId: eventId(1), favourited: true }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof globalThis.fetch;
    const api = createApiClient({ origin: "https://sheltuh.example", getToken: async () => "member", fetch });
    await expect(saveEvent(api, eventId(1))).resolves.toBe(true);
    await expect(unfollowOrganiser(api, HOST_ID)).resolves.toBeUndefined();
    expect(calls[0]).toMatchObject({ url: `https://sheltuh.example/api/events/${eventId(1)}/favourite`, init: { method: "PUT" } });
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe("Bearer member");
    expect(calls[1]).toMatchObject({ url: `https://sheltuh.example/api/organisers/${HOST_ID}/follow`, init: { method: "DELETE" } });
  });
});
