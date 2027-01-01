/**
 * One event album's photos on screen (docs/architecture.md, "Event album"),
 * kept up to date by polling, with their signed links kept fresh. No React,
 * no fetch, no platform: the API, the clock and timers, what counts as
 * online and how an error is read are handed in, so the website
 * (components/event-album/EventAlbum.tsx) and the app share it
 * (mobile/shared-modules.json). The chat's feed (lib/event-chat-feed.ts) is
 * its model. Tests: tests/event-album-feed.test.ts.
 *
 * - **Loading.** `load()` reads the newest page (60, with the album's
 *   summary) and replaces what's shown; it throws the API's error as it came
 *   (the screen says it). `loadOlder()` reads the page before the last photo
 *   shown; it never throws: a failure is `olderFailure` until it works.
 * - **Polling.** `poll()` asks for what's after `nextAfter` with `since` the
 *   last answer's `serverTime` on EVERY page, follows `hasMore` for at most
 *   MAX_POLL_PAGES pages (the next poll carries on), and drops the ids in
 *   every page's `removedSince`. Only one poll runs at a time (a second call
 *   shares it). The caller schedules it (ALBUM_POLL_MS while visible).
 * - **Starting again.** A page with `reload: true`, or a 400
 *   `since_out_of_range`, loads the newest page again, replacing what's shown.
 *   Answers to anything started before it are dropped (a "generation").
 * - **The host's hidden photos.** The host sees hidden photos (marked), but a
 *   poll's removals list them as gone for everyone. Photos this host hid here
 *   (`hidHere`) stay, marked; others the removals name are checked by
 *   re-reading the pages they're on (as a link refresh does), kept marked when
 *   the server still shows them to the host, dropped when it doesn't (or when
 *   that read fails). Members drop them at once.
 * - **Links.** `thumbUrl` and `fullUrl` work for at least an hour after a read
 *   (lib/event-album-rules.ts). Photos read more than LINK_STALE_MS ago are
 *   read again after a poll (the newest page first, then the pages they're
 *   on, at most MAX_REFRESH_PAGES a time), and fresh links are merged in by
 *   photoId. An image that fails to load (`linkFailed`) asks for the same,
 *   at most once every LINK_REFRESH_GAP_MS (a tap on a tile that didn't load
 *   passes `fromUser` and always asks; an automatic one for a photo refreshed
 *   in the last LINK_RETRY_AFTER_MS is a broken image, not a stale link, and
 *   is left alone). A page re-read this way also drops photos in its range
 *   that aren't on it any more.
 * - **Changes made here.** `added` (an upload), `deleted` (your own),
 *   `removeWhere` (a blocked member's), `hidHere` / `unhidHere` (the host),
 *   `markHidden` (a report that hides at once, on the host's screen) and
 *   `setSummary` (the host's switch) update the photos, and `added` and
 *   `deleted` recompute the counts and whether more can be added
 *   (summaryAfterAdd, summaryAfterDelete).
 * - **Problems** are read by `classify` (the platform's adapter over
 *   lib/event-album-failures.ts) and said through `announce` once per spell:
 *   "Can't reach Sheltüh. Trying again.", "You're offline. …", "Too many
 *   requests, waiting." A 404, 403 or 409 (not in the album any more, or it
 *   was switched off) is `onGone`: read the chat's state again. A 401 is
 *   `onSessionExpired`: polling stops until `signedIn()`.
 */
import type { EventAlbumPage, EventAlbumSummary, EventPhoto } from "@/lib/api/types";
import type { AlbumFailure } from "@/lib/event-album-failures";
import { EVENT_ALBUM_EVENT_PHOTO_CAP, EVENT_ALBUM_MEMBER_PHOTO_CAP } from "@/lib/event-album-rules";
import { defaultTimers, type ChatFeedTimers } from "@/lib/event-chat-feed";

/** New photos and removals are read this often while the album is on screen. */
export const ALBUM_POLL_MS = 60_000;
/** Polling follows `hasMore` at most this many pages (60 each) in one go; the next poll carries on. */
export const MAX_POLL_PAGES = 5;
/** Links read longer ago than this are read again (they work for at least an hour after a read). */
export const LINK_STALE_MS = 50 * 60_000;
/** A link refresh reads at most this many pages in one go. */
export const MAX_REFRESH_PAGES = 3;
/** Refreshes for images that failed run at most this often. */
export const LINK_REFRESH_GAP_MS = 15_000;
/** An image that fails again this soon after its links were refreshed is broken, not stale: not refreshed by itself. */
export const LINK_RETRY_AFTER_MS = 5 * 60_000;
/** A poll's 429 wait when the answer doesn't say. */
export const RATE_LIMIT_WAIT_MS = 60_000;

/** What the feed says (docs/design/event-chat.md §5.9, §7). */
export const ALBUM_FEED_WORDS = {
  unreachable: "Can’t reach Sheltüh. Trying again.",
  offline: "You’re offline. New photos show when you’re back.",
  rateLimited: "Too many requests, waiting.",
} as const;

/** The album API the feed needs, bound to one event and the account's token. */
export interface AlbumFeedApi {
  getPage: (page: { after?: number; before?: number; since?: string }) => Promise<EventAlbumPage>;
}

export type AlbumFeedTimers = ChatFeedTimers;

export interface AlbumFeedOptions {
  api: AlbumFeedApi;
  /** The platform's errors, as the album reads them: classifyAlbumError(error, reader, "read"). */
  classify: (error: unknown) => AlbumFailure;
  timers?: AlbumFeedTimers;
  /** Whether the device thinks it's online. Default: online. */
  isOnline?: () => boolean;
  /** The caller is the event's host (sees hidden photos, marked). Can be set later with setHost. */
  isHost?: boolean;
  /** The album's summary as known before the first page (the chat's state); the newest page's replaces it. */
  summary?: EventAlbumSummary;
  /** Said politely (a status region). */
  announce?: (text: string) => void;
  /** Not in the album any more, or it was switched off (404, 403, 409, a 503 switching photos off): read its state again. */
  onGone?: (failure: AlbumFailure) => void;
  /** A 401: sign in again (then `signedIn()`). */
  onSessionExpired?: () => void;
}

export interface AlbumFeedSnapshot {
  /** The first page has arrived. */
  loaded: boolean;
  /** Newest first, by `seq`. */
  photos: readonly EventPhoto[];
  /** From the newest page, kept up to date by changes made here. Null before the first page. */
  summary: EventAlbumSummary | null;
  /** Older photos exist before the last one shown. */
  hasMore: boolean;
  nextAfter?: number;
  serverTime?: string;
  /** Older photos are being read. */
  loadingOlder: boolean;
  /** Why reading older photos last failed, until it works. */
  olderFailure: AlbumFailure | null;
  /** Why the last poll failed, until one works. */
  pollProblem: "unreachable" | "rate_limited" | "offline" | null;
  /** A poll's 429: no polling until then (epoch ms). */
  pollWaitUntil: number | null;
  /** The device is offline (setOnline). */
  offline: boolean;
  /** A 401: polling stopped until `signedIn()`. */
  sessionExpired: boolean;
  /** Photos this host hid here (they stay, marked, whatever polls say). */
  hiddenHere: ReadonlySet<string>;
  /** Photos the host learned Sheltüh hid (their Unhide said `hidden_by_sheltuh`). */
  hiddenBySheltuh: ReadonlySet<string>;
  /** Goes up whenever links are read again, so an image that failed can try its (new) link. */
  linksVersion: number;
}

export const EMPTY_ALBUM_FEED_SNAPSHOT: AlbumFeedSnapshot = {
  loaded: false,
  photos: [],
  summary: null,
  hasMore: false,
  loadingOlder: false,
  olderFailure: null,
  pollProblem: null,
  pollWaitUntil: null,
  offline: false,
  sessionExpired: false,
  hiddenHere: new Set(),
  hiddenBySheltuh: new Set(),
  linksVersion: 0,
};

const newestFirst = (a: EventPhoto, b: EventPhoto) => b.seq - a.seq;

/** Photos merged by id (the newer copy wins), newest first. */
export function mergePhotos(existing: readonly EventPhoto[], incoming: readonly EventPhoto[]): EventPhoto[] {
  const byId = new Map(existing.map((p) => [p.photoId, p]));
  for (const photo of incoming) byId.set(photo.photoId, photo);
  return [...byId.values()].sort(newestFirst);
}

/** A photo marked hidden, or shown again. */
export function withHidden(photo: EventPhoto, hidden: boolean): EventPhoto {
  if (hidden) return photo.hidden ? photo : { ...photo, hidden: true };
  if (!photo.hidden) return photo;
  const shown = { ...photo };
  delete shown.hidden;
  return shown;
}

/** Whether adding is open now by the album's times, switch and lock (the server decides the rest). */
function addingOpen(s: EventAlbumSummary, now: number): boolean {
  return s.enabled && !s.locked && now >= Date.parse(s.uploadsOpenAt) && now < Date.parse(s.uploadsCloseAt);
}

/** The summary after one of your photos was added here: counts up, one less left, none left no more adding. */
export function summaryAfterAdd(s: EventAlbumSummary): EventAlbumSummary {
  const uploadsLeft = Math.max(0, s.uploadsLeft - 1);
  return {
    ...s,
    photoCount: s.photoCount === null ? null : s.photoCount + 1,
    yourPhotoCount: s.yourPhotoCount + 1,
    uploadsLeft,
    canUpload: s.canUpload && uploadsLeft > 0,
  };
}

/**
 * The summary after one of your photos was deleted here: counts down, and one more can be added, also when their 30
 * was why they couldn't (while adding is open). Someone who couldn't add for any other reason (no ticket, the album
 * full) still can't: the server says so on the next newest read.
 */
export function summaryAfterDelete(s: EventAlbumSummary, now: number): EventAlbumSummary {
  const yourPhotoCount = Math.max(0, s.yourPhotoCount - 1);
  const photoCount = s.photoCount === null ? null : Math.max(0, s.photoCount - 1);
  const memberRoom = EVENT_ALBUM_MEMBER_PHOTO_CAP - yourPhotoCount;
  let { uploadsLeft, canUpload } = s;
  if (s.canUpload) {
    uploadsLeft = Math.min(s.uploadsLeft + 1, memberRoom);
  } else if (s.yourPhotoCount >= EVENT_ALBUM_MEMBER_PHOTO_CAP && addingOpen(s, now)) {
    const albumRoom = photoCount === null ? memberRoom : EVENT_ALBUM_EVENT_PHOTO_CAP - photoCount;
    uploadsLeft = Math.max(0, Math.min(memberRoom, albumRoom));
    canUpload = uploadsLeft > 0;
  }
  return { ...s, photoCount, yourPhotoCount, uploadsLeft, canUpload };
}

/** What a re-read of pages found: the photos on them, and which photo numbers they cover. */
interface Reread {
  seen: Map<string, EventPhoto>;
  ranges: [number, number][];
  summary?: EventAlbumSummary;
}

const covers = (ranges: readonly [number, number][], seq: number) => ranges.some(([lo, hi]) => seq >= lo && seq <= hi);

export class AlbumFeed {
  private snap: AlbumFeedSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly timers: AlbumFeedTimers;
  /** Bumped by a load, a reload and dispose: answers to requests made before it are dropped. */
  private generation = 0;
  private polling: Promise<void> | null = null;
  private older: Promise<EventPhoto[] | null> | null = null;
  private refreshing: Promise<void> | null = null;
  private isHost: boolean;
  private disposed = false;
  /** When each photo's links were read (epoch ms). */
  private readonly readAt = new Map<string, number>();
  /** When the newest page was last read. */
  private newestReadAt = 0;
  /** Images that failed, waiting for a refresh. */
  private readonly failedLinks = new Set<string>();
  /** When a photo's links were last read again because its image failed. */
  private readonly retriedAt = new Map<string, number>();
  /** Removals a host's screen still shows, waiting to be checked. */
  private readonly toCheck = new Set<string>();
  private lastRefreshAt = Number.NEGATIVE_INFINITY;
  private refreshTimer: unknown = null;

  constructor(private readonly options: AlbumFeedOptions) {
    this.timers = options.timers ?? defaultTimers;
    this.isHost = options.isHost ?? false;
    this.snap = { ...EMPTY_ALBUM_FEED_SNAPSHOT, summary: options.summary ?? null, offline: options.isOnline ? !options.isOnline() : false };
  }

  // The store (React's useSyncExternalStore, or any subscriber).

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AlbumFeedSnapshot => this.snap;

  private set(patch: Partial<AlbumFeedSnapshot>) {
    if (this.disposed) return;
    this.snap = { ...this.snap, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  private now() {
    return this.timers.now();
  }

  /** Whether the caller is the event's host (sees hidden photos, marked). */
  setHost(isHost: boolean) {
    this.isHost = isHost;
  }

  /** Stops everything: timers cleared, answers still on their way dropped, nothing more said. */
  dispose() {
    this.generation += 1;
    this.disposed = true;
    if (this.refreshTimer !== null) this.timers.clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    this.listeners.clear();
  }

  // Reading.

  /** The newest page, replacing what's shown. Throws the API's error as it came. */
  async load(): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    const page = await this.options.api.getPage({});
    if (generation !== this.generation || this.disposed) return;
    this.showNewest(page);
  }

  private showNewest(page: EventAlbumPage) {
    const photos = [...page.items].sort(newestFirst);
    const now = this.now();
    this.readAt.clear();
    this.failedLinks.clear();
    this.toCheck.clear();
    for (const photo of photos) this.readAt.set(photo.photoId, now);
    this.newestReadAt = now;
    const hiddenHere = new Set([...this.snap.hiddenHere].filter((id) => photos.some((p) => p.photoId === id && p.hidden)));
    this.set({
      loaded: true,
      photos,
      summary: page.album ?? this.snap.summary,
      hasMore: page.hasMore,
      nextAfter: page.nextAfter ?? photos[0]?.seq ?? this.snap.nextAfter,
      serverTime: page.serverTime,
      olderFailure: null,
      pollProblem: null,
      pollWaitUntil: null,
      hiddenHere,
      linksVersion: this.snap.linksVersion + 1,
    });
  }

  /**
   * The 60 before the last photo shown: the ones that weren't shown, or null when it couldn't (nothing older, a
   * reload overtook it, or it failed: `olderFailure` says why). Never throws; a second call while one runs shares it.
   */
  loadOlder(): Promise<EventPhoto[] | null> {
    if (this.older) return this.older;
    const last = this.snap.photos.at(-1);
    if (!this.snap.loaded || !this.snap.hasMore || !last || this.disposed) return Promise.resolve(null);
    const run = this.runOlder(last.seq).finally(() => {
      if (this.older === run) this.older = null;
    });
    this.older = run;
    return run;
  }

  private async runOlder(before: number): Promise<EventPhoto[] | null> {
    const generation = this.generation;
    this.set({ loadingOlder: true, olderFailure: null });
    let page: EventAlbumPage;
    try {
      page = await this.options.api.getPage({ before });
    } catch (error) {
      if (generation !== this.generation) return null;
      const failure = this.options.classify(error);
      this.set({ loadingOlder: false, olderFailure: failure });
      if (failure.kind === "session") this.expire();
      else if (isGone(failure)) this.options.onGone?.(failure);
      return null;
    }
    if (generation !== this.generation || this.disposed) return null;
    const known = new Set(this.snap.photos.map((p) => p.photoId));
    const added = [...page.items].sort(newestFirst).filter((p) => !known.has(p.photoId));
    const now = this.now();
    for (const photo of page.items) this.readAt.set(photo.photoId, now);
    this.set({ photos: mergePhotos(this.snap.photos, page.items), hasMore: page.hasMore, loadingOlder: false, olderFailure: null });
    return added;
  }

  /**
   * Checks for new photos and removals, then refreshes links that are getting old. Never overlaps: while one runs, a
   * call shares it. Does nothing before the first page, with the session gone, or while a 429's wait lasts. Never
   * throws.
   */
  poll(): Promise<void> {
    if (!this.snap.loaded || this.disposed || this.snap.sessionExpired) return Promise.resolve();
    if (this.polling) return this.polling;
    if (this.snap.pollWaitUntil !== null && this.now() < this.snap.pollWaitUntil) return Promise.resolve();
    const run = this.runPoll().finally(() => {
      if (this.polling === run) this.polling = null;
    });
    this.polling = run;
    return run;
  }

  /** Loads the newest page again, replacing what's shown. Shares the poll's slot. Never throws. */
  reload(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.polling) return this.polling.then(() => this.reload());
    const run = this.runReload().finally(() => {
      if (this.polling === run) this.polling = null;
    });
    this.polling = run;
    return run;
  }

  private async runPoll(): Promise<void> {
    const generation = this.generation;
    const since = this.snap.serverTime;
    let after = this.snap.nextAfter ?? this.snap.photos[0]?.seq ?? 0;
    let serverTime = since;
    const fresh: EventPhoto[] = [];
    const removed = new Set<string>();
    try {
      for (let i = 0; i < MAX_POLL_PAGES; i++) {
        const page = await this.options.api.getPage({ after, ...(since ? { since } : {}) });
        if (generation !== this.generation) return;
        if (page.reload) return await this.runReload();
        fresh.push(...page.items);
        for (const id of page.removedSince) removed.add(id);
        after = page.nextAfter ?? Math.max(after, ...page.items.map((p) => p.seq));
        serverTime = page.serverTime;
        if (!page.hasMore) break;
      }
    } catch (error) {
      if (generation !== this.generation) return;
      const failure = this.options.classify(error);
      if (failure.kind === "since_out_of_range") return await this.runReload();
      this.pollFailed(failure);
      return;
    }
    if (this.disposed) return;
    this.applyPoll(fresh, removed, after, serverTime);
    await this.refreshLinks();
  }

  private async runReload(): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    let page: EventAlbumPage;
    try {
      page = await this.options.api.getPage({});
    } catch (error) {
      if (generation !== this.generation) return;
      this.pollFailed(this.options.classify(error));
      return;
    }
    if (generation !== this.generation || this.disposed) return;
    this.showNewest(page);
  }

  private pollFailed(failure: AlbumFailure) {
    if (failure.kind === "session") {
      this.expire();
      return;
    }
    if (isGone(failure)) {
      this.options.onGone?.(failure);
      return;
    }
    if (failure.kind === "rate_limited") {
      if (this.snap.pollProblem !== "rate_limited") this.options.announce?.(ALBUM_FEED_WORDS.rateLimited);
      this.set({ pollProblem: "rate_limited", pollWaitUntil: this.now() + (failure.retryAfterMs ?? RATE_LIMIT_WAIT_MS) });
      return;
    }
    if (failure.kind === "offline") {
      this.goOffline();
      return;
    }
    if (this.snap.pollProblem !== "unreachable") this.options.announce?.(ALBUM_FEED_WORDS.unreachable);
    this.set({ pollProblem: "unreachable" });
  }

  private applyPoll(fresh: readonly EventPhoto[], removed: ReadonlySet<string>, nextAfter: number, serverTime: string | undefined) {
    const freshById = new Map(fresh.map((p) => [p.photoId, p]));
    const known = new Set(this.snap.photos.map((p) => p.photoId));
    const drop = new Set<string>();
    for (const id of removed) {
      if (this.snap.hiddenHere.has(id)) continue;
      // The host still sees hidden photos: one this poll brought marked stays; one already shown is checked.
      if (this.isHost && freshById.get(id)?.hidden) continue;
      if (this.isHost && known.has(id)) {
        this.toCheck.add(id);
        continue;
      }
      drop.add(id);
    }
    const now = this.now();
    for (const photo of fresh) this.readAt.set(photo.photoId, now);
    const merged = mergePhotos(this.snap.photos, fresh).filter((p) => !drop.has(p.photoId));
    const addedCount = fresh.filter((p) => !known.has(p.photoId) && !drop.has(p.photoId)).length;
    const droppedCount = this.snap.photos.filter((p) => drop.has(p.photoId)).length;
    const s = this.snap.summary;
    this.set({
      photos: merged,
      summary: s && s.photoCount !== null ? { ...s, photoCount: Math.max(0, s.photoCount + addedCount - droppedCount) } : s,
      nextAfter,
      serverTime,
      pollProblem: null,
      pollWaitUntil: null,
    });
  }

  // Links.

  /**
   * An image of this photo didn't load: its links are read again (soon, at most once every LINK_REFRESH_GAP_MS).
   * `fromUser`: they asked (a tap on the tile), so it's read even if it was refreshed a moment ago.
   */
  linkFailed(photoId: string, { fromUser = false }: { fromUser?: boolean } = {}) {
    if (this.disposed || !this.snap.photos.some((p) => p.photoId === photoId)) return;
    // Refreshed for a failure a moment ago and failing again: a broken image, not a stale link. Left to a tap.
    const retried = this.retriedAt.get(photoId);
    if (!fromUser && retried !== undefined && this.now() - retried < LINK_RETRY_AFTER_MS) return;
    this.failedLinks.add(photoId);
    this.scheduleRefresh();
  }

  private scheduleRefresh() {
    if (this.refreshTimer !== null || this.disposed) return;
    const wait = this.lastRefreshAt + LINK_REFRESH_GAP_MS - this.now();
    if (wait <= 0) {
      void this.refreshLinks();
      return;
    }
    this.refreshTimer = this.timers.setTimeout(() => {
      this.refreshTimer = null;
      void this.refreshLinks();
    }, wait);
  }

  /**
   * Reads again the pages of photos whose links are old (the newest page first when it's old), failed, or whose
   * removal a host's screen is checking; merges fresh copies in by photoId and drops photos no longer on a page read.
   * At most MAX_REFRESH_PAGES reads; what's left waits for the next call. Shares a run in progress. Never throws.
   */
  refreshLinks(): Promise<void> {
    if (this.refreshing) return this.refreshing;
    if (!this.snap.loaded || this.disposed || this.snap.sessionExpired || this.snap.offline) return Promise.resolve();
    const run = this.runRefresh().finally(() => {
      if (this.refreshing === run) this.refreshing = null;
    });
    this.refreshing = run;
    return run;
  }

  private async runRefresh(): Promise<void> {
    const now = this.now();
    const stale = (p: EventPhoto) => now - (this.readAt.get(p.photoId) ?? 0) >= LINK_STALE_MS;
    const wanted = this.snap.photos.filter((p) => this.failedLinks.has(p.photoId) || this.toCheck.has(p.photoId) || stale(p));
    const newestStale = now - this.newestReadAt >= LINK_STALE_MS;
    if (wanted.length === 0 && !newestStale) return;
    this.lastRefreshAt = now;
    const generation = this.generation;
    const reread: Reread = { seen: new Map(), ranges: [] };
    let pages = 0;
    try {
      if (newestStale) {
        const page = await this.options.api.getPage({});
        if (generation !== this.generation) return;
        pages += 1;
        this.take(reread, page, Number.POSITIVE_INFINITY);
        if (page.album) reread.summary = page.album;
        this.newestReadAt = this.now();
      }
      for (const photo of wanted) {
        if (pages >= MAX_REFRESH_PAGES) break;
        if (covers(reread.ranges, photo.seq)) continue;
        const page = await this.options.api.getPage({ before: photo.seq + 1 });
        if (generation !== this.generation) return;
        pages += 1;
        this.take(reread, page, photo.seq);
      }
    } catch (error) {
      if (generation !== this.generation) return;
      const failure = this.options.classify(error);
      if (failure.kind === "session") this.expire();
      else if (isGone(failure)) this.options.onGone?.(failure);
      // Whatever was read is still used; the rest waits for the next poll or tap. A host's unchecked removals go.
      this.dropUnchecked();
      if (reread.ranges.length > 0) this.applyReread(reread);
      return;
    }
    if (this.disposed) return;
    this.applyReread(reread);
  }

  /** Records a page read for a refresh: the photos on it and the numbers it covers (from `top` down). */
  private take(reread: Reread, page: EventAlbumPage, top: number) {
    const now = this.now();
    for (const photo of page.items) {
      reread.seen.set(photo.photoId, photo);
      this.readAt.set(photo.photoId, now);
    }
    const seqs = page.items.map((p) => p.seq);
    const bottom = page.hasMore ? (seqs.length > 0 ? Math.min(...seqs) : top) : 0;
    reread.ranges.push([bottom, top]);
  }

  private applyReread({ seen, ranges, summary }: Reread) {
    const hiddenHere = new Set(this.snap.hiddenHere);
    const kept: EventPhoto[] = [];
    const now = this.now();
    for (const photo of this.snap.photos) {
      const copy = seen.get(photo.photoId);
      if (copy) {
        // The server's copy wins; a photo it shows unhidden isn't "hidden here" any more.
        if (!copy.hidden) hiddenHere.delete(photo.photoId);
        kept.push(copy);
        if (this.failedLinks.delete(photo.photoId)) this.retriedAt.set(photo.photoId, now);
        this.toCheck.delete(photo.photoId);
      } else if (covers(ranges, photo.seq)) {
        // On a page read, but not there any more: removed (or no longer visible to them).
        this.failedLinks.delete(photo.photoId);
        this.toCheck.delete(photo.photoId);
        hiddenHere.delete(photo.photoId);
      } else {
        kept.push(photo);
      }
    }
    const dropped = this.snap.photos.length - kept.length;
    // Photos newer than the newest shown (only the newest page has them) join; older ones than the oldest shown wait
    // for Load more, so what's shown stays one unbroken run.
    const oldest = this.snap.photos.at(-1)?.seq ?? 0;
    const photos = mergePhotos(kept, [...seen.values()].filter((p) => p.seq >= oldest || !this.snap.hasMore));
    const s = this.snap.summary;
    this.set({
      photos,
      summary: summary ?? (s && s.photoCount !== null ? { ...s, photoCount: Math.max(0, s.photoCount - dropped) } : s),
      hiddenHere,
      linksVersion: this.snap.linksVersion + 1,
    });
  }

  /** A host's removals that couldn't be checked: dropped, as a member's are. */
  private dropUnchecked() {
    if (this.toCheck.size === 0) return;
    const gone = new Set(this.toCheck);
    this.toCheck.clear();
    const before = this.snap.photos.length;
    const photos = this.snap.photos.filter((p) => !gone.has(p.photoId));
    const s = this.snap.summary;
    const dropped = before - photos.length;
    this.set({ photos, summary: s && s.photoCount !== null ? { ...s, photoCount: Math.max(0, s.photoCount - dropped) } : s });
  }

  // Connection and session.

  /** The device's connection changed. */
  setOnline(online: boolean) {
    if (!online) {
      this.goOffline();
      return;
    }
    if (!this.snap.offline) return;
    this.set({ offline: false, pollProblem: this.snap.pollProblem === "offline" ? null : this.snap.pollProblem });
  }

  /** Signed in again after a 401: polling goes on. */
  signedIn() {
    if (!this.snap.sessionExpired) return;
    this.set({ sessionExpired: false, olderFailure: this.snap.olderFailure?.kind === "session" ? null : this.snap.olderFailure });
  }

  private goOffline() {
    if (this.snap.offline) return;
    this.options.announce?.(ALBUM_FEED_WORDS.offline);
    this.set({ offline: true, pollProblem: "offline" });
  }

  private expire() {
    if (this.snap.sessionExpired) return;
    this.set({ sessionExpired: true });
    this.options.onSessionExpired?.();
  }

  // Changes made here.

  /** One of your photos was added (an upload): it leads the grid, and the counts follow. */
  added(photo: EventPhoto) {
    const isNew = !this.snap.photos.some((p) => p.photoId === photo.photoId);
    this.readAt.set(photo.photoId, this.now());
    const s = this.snap.summary;
    this.set({ photos: mergePhotos(this.snap.photos, [photo]), summary: isNew && s ? summaryAfterAdd(s) : s });
  }

  /** One of your photos was deleted: it goes, and one more can be added. */
  deleted(photoId: string) {
    if (!this.snap.photos.some((p) => p.photoId === photoId)) return;
    const s = this.snap.summary;
    this.set({ photos: this.snap.photos.filter((p) => p.photoId !== photoId), summary: s ? summaryAfterDelete(s, this.now()) : s });
  }

  /** Takes photos off the screen (a blocked member's, or one a report hid from a member). Counts follow. */
  removeWhere(predicate: (photo: EventPhoto) => boolean) {
    const photos = this.snap.photos.filter((p) => !predicate(p));
    const dropped = this.snap.photos.length - photos.length;
    if (dropped === 0) return;
    const s = this.snap.summary;
    this.set({ photos, summary: s && s.photoCount !== null ? { ...s, photoCount: Math.max(0, s.photoCount - dropped) } : s });
  }

  /** Marks a photo hidden (or not) on this screen (a report that hid it, seen by the host). */
  markHidden(photoId: string, hidden: boolean) {
    this.set({ photos: this.snap.photos.map((p) => (p.photoId === photoId ? withHidden(p, hidden) : p)) });
  }

  /** This host hid it here: it stays on their screen, marked, whatever polls say. */
  hidHere(photoId: string) {
    this.set({
      hiddenHere: new Set(this.snap.hiddenHere).add(photoId),
      photos: this.snap.photos.map((p) => (p.photoId === photoId ? withHidden(p, true) : p)),
    });
  }

  /** Shown again (and a later removal of it is dropped as any other). */
  unhidHere(photoId: string) {
    const hiddenHere = new Set(this.snap.hiddenHere);
    hiddenHere.delete(photoId);
    this.set({ hiddenHere, photos: this.snap.photos.map((p) => (p.photoId === photoId ? withHidden(p, false) : p)) });
  }

  /** The host's Unhide said Sheltüh hid it. */
  markHiddenBySheltuh(photoId: string) {
    this.set({ hiddenBySheltuh: new Set(this.snap.hiddenBySheltuh).add(photoId) });
  }

  /** The summary changed here (the host's switch). */
  setSummary(patch: Partial<EventAlbumSummary>) {
    const s = this.snap.summary;
    if (s) this.set({ summary: { ...s, ...patch } });
  }
}

/** Failures that mean the album isn't theirs to see any more (or was switched off): the screen reads its state again. */
function isGone(failure: AlbumFailure): boolean {
  switch (failure.kind) {
    case "gone":
    case "album_off":
    case "suspended":
    case "no_ticket":
    case "forbidden":
    case "unavailable":
      return true;
    default:
      return false;
  }
}
