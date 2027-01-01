import { describe, expect, it, vi } from "vitest";
import type { EventAlbumPage, EventAlbumSummary, EventPhoto } from "@/lib/api/types";
import {
  ALBUM_FEED_WORDS,
  AlbumFeed,
  LINK_REFRESH_GAP_MS,
  LINK_STALE_MS,
  MAX_POLL_PAGES,
  summaryAfterAdd,
  summaryAfterDelete,
  type AlbumFeedApi,
} from "@/lib/event-album-feed";
import { classifyAlbumError, type AlbumErrorInfo } from "@/lib/event-album-failures";

/**
 * The shared album feed (lib/event-album-feed.ts), with a platform of its own: errors are plain objects read by a test
 * reader; the clock and timers are this test's. The web's wiring is tested in tests/EventAlbum.test.tsx.
 */

class FakeError extends Error {
  constructor(public readonly info: AlbumErrorInfo) {
    super(info.type);
  }
}
const read = (error: unknown): AlbumErrorInfo => (error instanceof FakeError ? error.info : { type: "unknown" });
const http = (status: number, code?: string, retryAfterMs?: number) => new FakeError({ type: "http", status, code, retryAfterMs });

const T0 = Date.parse("2026-11-14T12:00:00.000Z");
const MIA = { chatMemberId: "mia", displayName: "Mia T.", isHost: false };
const ME = { chatMemberId: "me", displayName: "Sam K.", isHost: false };

function photo(seq: number, over: Partial<EventPhoto> = {}, link = "h0"): EventPhoto {
  return {
    photoId: `p${seq}`,
    seq,
    width: 100,
    height: 100,
    addedAt: new Date(T0 - (100 - seq) * 60_000).toISOString(),
    uploader: MIA,
    fromYou: false,
    thumbUrl: `https://r2.example/p${seq}/thumb?${link}`,
    fullUrl: `https://r2.example/p${seq}/full?${link}`,
    downloadUrl: `/api/x/p${seq}`,
    ...over,
  };
}

function summary(over: Partial<EventAlbumSummary> = {}): EventAlbumSummary {
  return {
    enabled: true,
    locked: false,
    uploadsOpenAt: "2026-11-14T08:00:00.000Z",
    uploadsCloseAt: "2026-11-17T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    photoCount: 3,
    yourPhotoCount: 1,
    uploadsLeft: 29,
    canUpload: true,
    ...over,
  };
}

function page(items: EventPhoto[], over: Partial<EventAlbumPage> = {}): EventAlbumPage {
  return { items, hasMore: false, removedSince: [], serverTime: new Date(T0).toISOString(), ...over };
}

function setup({ isHost = false } = {}) {
  let now = T0;
  let due: { at: number; run: () => void; handle: number }[] = [];
  let n = 0;
  const getPage = vi.fn<AlbumFeedApi["getPage"]>();
  const announce = vi.fn();
  const onGone = vi.fn();
  const onSessionExpired = vi.fn();
  const feed = new AlbumFeed({
    api: { getPage },
    classify: (error) => classifyAlbumError(error, read, "read"),
    timers: {
      now: () => now,
      setTimeout: (run, ms) => {
        n += 1;
        due.push({ at: now + ms, run, handle: n });
        return n;
      },
      clearTimeout: (handle) => {
        due = due.filter((d) => d.handle !== handle);
      },
    },
    isHost,
    announce,
    onGone,
    onSessionExpired,
  });
  const advance = (ms: number) => {
    now += ms;
    const ready = due.filter((d) => d.at <= now);
    due = due.filter((d) => d.at > now);
    for (const d of ready) d.run();
  };
  const ids = () => feed.getSnapshot().photos.map((p) => p.photoId);
  return { feed, getPage, announce, onGone, onSessionExpired, advance, ids };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
async function flush() {
  for (let i = 0; i < 10; i += 1) await settle();
}

describe("AlbumFeed (shared)", () => {
  it("loads the newest page, newest first, with its summary and cursor", async () => {
    const { feed, getPage, ids } = setup();
    getPage.mockResolvedValueOnce(page([photo(1), photo(3), photo(2)], { nextAfter: 3, hasMore: true, album: summary() }));
    await feed.load();
    expect(getPage).toHaveBeenCalledWith({});
    expect(ids()).toEqual(["p3", "p2", "p1"]);
    expect(feed.getSnapshot()).toMatchObject({ loaded: true, hasMore: true, nextAfter: 3, summary: { photoCount: 3 } });
  });

  it("polls with after and since on EVERY page, collects removals from every page, and caps the pages", async () => {
    const { feed, getPage, ids } = setup();
    getPage.mockResolvedValueOnce(page([photo(3), photo(2), photo(1)], { nextAfter: 3, album: summary() }));
    await feed.load();
    const since = feed.getSnapshot().serverTime;
    // Page 1 removes p1, page 2 removes p2: both go.
    getPage
      .mockResolvedValueOnce(page([photo(5), photo(4)], { nextAfter: 5, hasMore: true, removedSince: ["p1"] }))
      .mockResolvedValueOnce(page([photo(6)], { nextAfter: 6, hasMore: false, removedSince: ["p2"], serverTime: "2026-11-14T12:01:00.000Z" }));
    await feed.poll();
    expect(getPage.mock.calls.slice(1)).toEqual([[{ after: 3, since }], [{ after: 5, since }]]);
    expect(ids()).toEqual(["p6", "p5", "p4", "p3"]);
    expect(feed.getSnapshot()).toMatchObject({ nextAfter: 6, serverTime: "2026-11-14T12:01:00.000Z", summary: { photoCount: 4 } });

    // A flood: at most MAX_POLL_PAGES pages, then the next poll carries on from where it got.
    getPage.mockReset();
    let seq = 6;
    getPage.mockImplementation(async () => {
      seq += 1;
      return page([photo(seq)], { nextAfter: seq, hasMore: true });
    });
    await feed.poll();
    expect(getPage).toHaveBeenCalledTimes(MAX_POLL_PAGES);
    expect(feed.getSnapshot().nextAfter).toBe(6 + MAX_POLL_PAGES);
  });

  it("a page with reload, or a since out of range, loads the newest page again", async () => {
    for (const answer of [() => Promise.resolve(page([], { reload: true })), () => Promise.reject(http(400, "since_out_of_range"))]) {
      const { feed, getPage, ids } = setup();
      getPage.mockResolvedValueOnce(page([photo(2), photo(1)], { nextAfter: 2, album: summary() }));
      await feed.load();
      getPage.mockImplementationOnce(answer).mockResolvedValueOnce(page([photo(9)], { nextAfter: 9, album: summary({ photoCount: 1 }) }));
      await feed.poll();
      expect(getPage).toHaveBeenLastCalledWith({});
      expect(ids()).toEqual(["p9"]);
    }
  });

  it("poll problems: said once; a 429 waits out its Retry-After; a 404 is gone; a 401 stops polling", async () => {
    const { feed, getPage, announce, onGone, onSessionExpired, advance } = setup();
    getPage.mockResolvedValueOnce(page([photo(1)], { nextAfter: 1, album: summary() }));
    await feed.load();
    getPage.mockRejectedValue(new FakeError({ type: "network" }));
    await feed.poll();
    await feed.poll();
    expect(announce.mock.calls).toEqual([[ALBUM_FEED_WORDS.unreachable]]);
    expect(feed.getSnapshot().pollProblem).toBe("unreachable");

    getPage.mockReset().mockRejectedValueOnce(http(429, undefined, 30_000));
    await feed.poll();
    expect(feed.getSnapshot().pollProblem).toBe("rate_limited");
    await feed.poll();
    expect(getPage).toHaveBeenCalledTimes(1);
    advance(30_000);
    getPage.mockRejectedValueOnce(http(404));
    await feed.poll();
    expect(onGone).toHaveBeenCalledTimes(1);

    getPage.mockRejectedValueOnce(new FakeError({ type: "session" }));
    await feed.poll();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    await feed.poll();
    expect(getPage).toHaveBeenCalledTimes(3);
    feed.signedIn();
    expect(feed.getSnapshot().sessionExpired).toBe(false);
  });

  it("offline: said once, and polling's problem until back", async () => {
    const { feed, getPage, announce } = setup();
    getPage.mockResolvedValueOnce(page([photo(1)], { nextAfter: 1, album: summary() }));
    await feed.load();
    feed.setOnline(false);
    feed.setOnline(false);
    expect(announce.mock.calls).toEqual([[ALBUM_FEED_WORDS.offline]]);
    expect(feed.getSnapshot()).toMatchObject({ offline: true, pollProblem: "offline" });
    feed.setOnline(true);
    expect(feed.getSnapshot()).toMatchObject({ offline: false, pollProblem: null });
  });

  it("a host keeps a photo they hid here, and one a poll's removals name that the server still shows them (marked)", async () => {
    const { feed, getPage, ids } = setup({ isHost: true });
    getPage.mockResolvedValueOnce(page([photo(3), photo(2), photo(1)], { nextAfter: 3, album: summary() }));
    await feed.load();
    feed.hidHere("p3");
    // p3 hid here, p2 hidden by reports (still shown to the host), p1 deleted.
    getPage
      .mockResolvedValueOnce(page([], { nextAfter: 3, removedSince: ["p3", "p2", "p1"] }))
      .mockResolvedValueOnce(page([photo(2, { hidden: true }, "h1")], { hasMore: false }));
    await feed.poll();
    expect(getPage).toHaveBeenLastCalledWith({ before: 3 });
    expect(ids()).toEqual(["p3", "p2"]);
    expect(feed.getSnapshot().photos.map((p) => p.hidden)).toEqual([true, true]);
    expect(feed.getSnapshot().hiddenHere).toEqual(new Set(["p3"]));
  });

  it("a member drops a poll's removals at once", async () => {
    const { feed, getPage, ids } = setup();
    getPage.mockResolvedValueOnce(page([photo(2), photo(1)], { nextAfter: 2, album: summary({ photoCount: 2 }) }));
    await feed.load();
    getPage.mockResolvedValueOnce(page([], { nextAfter: 2, removedSince: ["p2"] }));
    await feed.poll();
    expect(getPage).toHaveBeenCalledTimes(2);
    expect(ids()).toEqual(["p1"]);
    expect(feed.getSnapshot().summary?.photoCount).toBe(1);
  });

  it("links older than LINK_STALE_MS are read again after a poll: the newest page first, fresh links merged by photoId", async () => {
    const { feed, getPage, advance } = setup();
    getPage.mockResolvedValueOnce(page([photo(2), photo(1)], { nextAfter: 2, album: summary({ photoCount: 2 }) }));
    await feed.load();
    advance(LINK_STALE_MS);
    getPage
      .mockResolvedValueOnce(page([], { nextAfter: 2 }))
      .mockResolvedValueOnce(page([photo(2, {}, "h1"), photo(1, {}, "h1")], { nextAfter: 2, album: summary({ photoCount: 2, canUpload: false }) }));
    const version = feed.getSnapshot().linksVersion;
    await feed.poll();
    expect(getPage.mock.calls.at(-1)).toEqual([{}]);
    expect(feed.getSnapshot().photos.map((p) => p.thumbUrl)).toEqual(["https://r2.example/p2/thumb?h1", "https://r2.example/p1/thumb?h1"]);
    expect(feed.getSnapshot().summary?.canUpload).toBe(false);
    expect(feed.getSnapshot().linksVersion).toBeGreaterThan(version);
  });

  it("an image that fails reads its page again (throttled); failing again right after is left to a tap", async () => {
    const { feed, getPage, advance } = setup();
    const many = Array.from({ length: 5 }, (_, i) => photo(120 - i));
    getPage.mockResolvedValueOnce(page(many, { nextAfter: 120, hasMore: true, album: summary() }));
    await feed.load();
    getPage.mockResolvedValueOnce(page([photo(118, {}, "h1"), photo(117, {}, "h1"), photo(116, {}, "h1")], { hasMore: true }));
    feed.linkFailed("p118");
    await flush();
    expect(getPage).toHaveBeenLastCalledWith({ before: 119 });
    expect(feed.getSnapshot().photos.find((p) => p.photoId === "p118")?.thumbUrl).toMatch(/h1$/);

    // Another failure within the gap waits for it.
    getPage.mockResolvedValueOnce(page([photo(120, {}, "h2")], { hasMore: true }));
    feed.linkFailed("p120");
    await flush();
    expect(getPage).toHaveBeenCalledTimes(2);
    advance(LINK_REFRESH_GAP_MS);
    await flush();
    expect(getPage).toHaveBeenLastCalledWith({ before: 121 });

    // p118 failing again so soon after its refresh: a broken image; only a tap reads it again.
    const calls = getPage.mock.calls.length;
    advance(LINK_REFRESH_GAP_MS);
    feed.linkFailed("p118");
    await flush();
    expect(getPage).toHaveBeenCalledTimes(calls);
    getPage.mockResolvedValueOnce(page([photo(118, {}, "h3")], { hasMore: true }));
    feed.linkFailed("p118", { fromUser: true });
    await flush();
    expect(getPage).toHaveBeenCalledTimes(calls + 1);
  });

  it("a page read again drops photos in its range that aren't on it any more", async () => {
    const { feed, getPage, ids } = setup();
    getPage.mockResolvedValueOnce(page([photo(3), photo(2), photo(1)], { nextAfter: 3, album: summary() }));
    await feed.load();
    getPage.mockResolvedValueOnce(page([photo(3, {}, "h1"), photo(1, {}, "h1")], { hasMore: false }));
    feed.linkFailed("p3", { fromUser: true });
    await flush();
    expect(ids()).toEqual(["p3", "p1"]);
    expect(feed.getSnapshot().summary?.photoCount).toBe(2);
  });

  it("older photos: merged, and a failure is kept (never thrown) until it works", async () => {
    const { feed, getPage, ids } = setup();
    getPage.mockResolvedValueOnce(page([photo(5), photo(4)], { nextAfter: 5, hasMore: true, album: summary() }));
    await feed.load();
    getPage.mockRejectedValueOnce(http(500));
    expect(await feed.loadOlder()).toBeNull();
    expect(feed.getSnapshot().olderFailure).toMatchObject({ kind: "unreachable" });
    getPage.mockResolvedValueOnce(page([photo(3), photo(2)], { hasMore: false }));
    const added = await feed.loadOlder();
    expect(added?.map((p) => p.photoId)).toEqual(["p3", "p2"]);
    expect(getPage).toHaveBeenLastCalledWith({ before: 4 });
    expect(ids()).toEqual(["p5", "p4", "p3", "p2"]);
    expect(feed.getSnapshot()).toMatchObject({ hasMore: false, olderFailure: null, loadingOlder: false });
  });

  it("adding and deleting your own photos recompute the counts and whether more can be added", async () => {
    const { feed, getPage } = setup();
    getPage.mockResolvedValueOnce(page([photo(1)], { nextAfter: 1, album: summary({ photoCount: 30, yourPhotoCount: 29, uploadsLeft: 1 }) }));
    await feed.load();
    feed.added(photo(2, { uploader: ME, fromYou: true }));
    expect(feed.getSnapshot().summary).toMatchObject({ photoCount: 31, yourPhotoCount: 30, uploadsLeft: 0, canUpload: false });
    feed.deleted("p2");
    expect(feed.getSnapshot().summary).toMatchObject({ photoCount: 30, yourPhotoCount: 29, uploadsLeft: 1, canUpload: true });
  });

  it("summaryAfterDelete opens adding again only when their 30 was why, while adding is open", () => {
    const now = T0;
    const full = summary({ yourPhotoCount: 30, uploadsLeft: 0, canUpload: false, photoCount: 40 });
    expect(summaryAfterDelete(full, now)).toMatchObject({ yourPhotoCount: 29, uploadsLeft: 1, canUpload: true });
    const closed = summary({ yourPhotoCount: 30, uploadsLeft: 0, canUpload: false, uploadsCloseAt: "2026-11-14T11:00:00.000Z" });
    expect(summaryAfterDelete(closed, now)).toMatchObject({ uploadsLeft: 0, canUpload: false });
    const noTicket = summary({ yourPhotoCount: 3, uploadsLeft: 0, canUpload: false });
    expect(summaryAfterDelete(noTicket, now)).toMatchObject({ uploadsLeft: 0, canUpload: false });
    expect(summaryAfterAdd(summary({ uploadsLeft: 2 }))).toMatchObject({ uploadsLeft: 1, canUpload: true });
  });

  it("dispose drops answers on their way", async () => {
    const { feed, getPage, ids } = setup();
    let answer: (p: EventAlbumPage) => void = () => undefined;
    getPage.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const loading = feed.load();
    feed.dispose();
    answer(page([photo(1)], { album: summary() }));
    await loading;
    expect(ids()).toEqual([]);
  });
});
