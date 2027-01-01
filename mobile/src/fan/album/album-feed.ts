import { ApiError, SignedOutError, type ApiClient } from "~/api/client";
import { getEventAlbum, isEventAlbumUnavailable } from "~/api/event-album";
import { NotFoundError } from "~/api/events";
import { isAbort, loadErrorMessage } from "~/fan/load-errors";
import { EVENT_ALBUM_MEMBER_PHOTO_CAP, type EventAlbumPage, type EventAlbumSummary, type EventPhoto } from "~/shared";

/** The first page: loading, shown, or why not. */
export type AlbumLoad =
  | { status: "loading" }
  | { status: "ready" }
  | { status: "error"; message: string; busy: boolean }
  /** 404: not in the event's chat (any more), or no such event. */
  | { status: "not-found" }
  /** 503: the server has no album for now (switched off, not set up). */
  | { status: "unavailable" }
  /** 409 `album_off`: the host has switched photos off (members only; the host still sees them). */
  | { status: "off" };

export interface AlbumSnapshot {
  load: AlbumLoad;
  /** Newest first, as the API pages them. */
  photos: readonly EventPhoto[];
  /** The album's summary from the newest page (counts, times, what's left to add); null until it's read. */
  summary: EventAlbumSummary | null;
  /** Older photos than the last shown. */
  hasOlder: boolean;
  older: { loading: boolean; failed: boolean };
  /** Reading it again (on focus, every minute) failed: what's shown stays, with a line that says so. */
  refreshFailed: boolean;
  /** Photos that went while they were shown (deleted, hidden, removed): the viewer says so on their page. */
  gone: ReadonlySet<string>;
}

export const EMPTY_ALBUM: AlbumSnapshot = {
  load: { status: "loading" },
  photos: [],
  summary: null,
  hasOlder: false,
  older: { loading: false, failed: false },
  refreshFailed: false,
  gone: new Set(),
};

type PageReader = (page: { before?: number; since?: string }, signal?: AbortSignal) => Promise<EventAlbumPage>;

/**
 * One event's album for this account, shared by the album screen and the viewer (so the viewer pages through what the
 * grid shows, and a delete or a hide there shows in the grid at once): the newest page with the album's summary, older
 * pages on request (60 each), and reading the newest page again with `since` to drop what was hidden or deleted
 * meanwhile (a `reload`, or a `since` the server no longer takes, starts again). Errors are kept as the load's
 * status; a failed re-read keeps what's shown.
 */
export class AlbumFeed {
  private snap: AlbumSnapshot = EMPTY_ALBUM;
  private listeners = new Set<() => void>();
  private since: string | undefined;
  private loading: Promise<void> | null = null;
  private generation = 0;

  constructor(
    readonly eventId: string,
    private readonly read: PageReader,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): AlbumSnapshot => this.snap;

  private set(next: Partial<AlbumSnapshot>) {
    this.snap = { ...this.snap, ...next };
    for (const listener of this.listeners) listener();
  }

  /** The newest page, from nothing (the first read, Try again). Joins a read already under way. */
  load(): Promise<void> {
    if (this.loading) return this.loading;
    const generation = ++this.generation;
    if (this.snap.load.status !== "ready") this.set({ load: { status: "loading" } });
    this.loading = this.read({}).then(
      (page) => {
        if (generation !== this.generation) return;
        this.since = page.serverTime;
        this.set({
          load: { status: "ready" },
          photos: page.items,
          summary: page.album ?? this.snap.summary,
          hasOlder: page.hasMore,
          older: { loading: false, failed: false },
          refreshFailed: false,
        });
      },
      (error: unknown) => {
        if (generation !== this.generation || isAbort(error)) return;
        this.set({ load: loadFailure(error) });
      },
    );
    const done = this.loading.finally(() => {
      if (generation === this.generation) this.loading = null;
    });
    this.loading = done;
    return done;
  }

  /**
   * The newest page again, with what went since the last read (`since`): new photos lead, older pages already shown stay,
   * and anything hidden or deleted meanwhile goes. Before the first page is in, the same as load(). A failure keeps what's
   * shown (refreshFailed); an answer that says the account isn't in the album any more replaces it.
   */
  async refresh(): Promise<void> {
    if (this.snap.load.status !== "ready" || !this.since) return this.load();
    if (this.loading) return this.loading;
    const generation = this.generation;
    let page: EventAlbumPage;
    try {
      page = await this.read({ since: this.since });
    } catch (error) {
      if (generation !== this.generation || isAbort(error)) return;
      if (error instanceof ApiError && error.status === 400 && error.body?.code === "since_out_of_range") return this.restart();
      const failure = loadFailure(error);
      if (failure.status === "error") return this.set({ refreshFailed: true });
      this.set({ load: failure });
      return;
    }
    if (generation !== this.generation) return;
    if (page.reload) return this.restart();
    this.since = page.serverTime;
    const removed = new Set(page.removedSince);
    const fresh = new Map(page.items.map((photo) => [photo.photoId, photo]));
    const oldest = page.items[page.items.length - 1]?.seq ?? Number.POSITIVE_INFINITY;
    // The newest page as it is now, then what was shown further back than it (minus what went).
    const rest = page.hasMore ? this.snap.photos.filter((photo) => photo.seq < oldest && !fresh.has(photo.photoId) && !removed.has(photo.photoId)) : [];
    const photos = [...page.items, ...rest];
    const stays = new Set(photos.map((photo) => photo.photoId));
    const gone = new Set(this.snap.gone);
    for (const photo of this.snap.photos) if (!stays.has(photo.photoId)) gone.add(photo.photoId);
    this.set({
      photos,
      summary: page.album ?? this.snap.summary,
      hasOlder: page.hasMore && (rest.length === 0 ? true : this.snap.hasOlder),
      refreshFailed: false,
      gone,
    });
  }

  private restart(): Promise<void> {
    this.generation += 1;
    this.loading = null;
    this.since = undefined;
    this.set({ load: { status: "loading" }, photos: [], hasOlder: false });
    return this.load();
  }

  /** The 60 before the last shown, one read at a time. */
  async loadOlder(): Promise<void> {
    const last = this.snap.photos[this.snap.photos.length - 1];
    if (!last || !this.snap.hasOlder || this.snap.older.loading || this.snap.load.status !== "ready") return;
    const generation = this.generation;
    this.set({ older: { loading: true, failed: false } });
    try {
      const page = await this.read({ before: last.seq });
      if (generation !== this.generation) return;
      const shown = new Set(this.snap.photos.map((photo) => photo.photoId));
      this.set({
        photos: [...this.snap.photos, ...page.items.filter((photo) => !shown.has(photo.photoId))],
        hasOlder: page.hasMore,
        older: { loading: false, failed: false },
      });
    } catch (error) {
      if (generation !== this.generation || isAbort(error)) return;
      this.set({ older: { loading: false, failed: true } });
    }
  }

  /** A photo this account has just added: it leads the grid, and the counts move. */
  added(photo: EventPhoto): void {
    if (this.snap.photos.some((shown) => shown.photoId === photo.photoId)) return;
    const summary = this.snap.summary;
    this.set({
      photos: [photo, ...this.snap.photos].sort((a, b) => b.seq - a.seq),
      summary: summary
        ? {
            ...summary,
            photoCount: summary.photoCount === null ? null : summary.photoCount + 1,
            yourPhotoCount: summary.yourPhotoCount + 1,
            uploadsLeft: Math.max(0, Math.min(summary.uploadsLeft - 1, EVENT_ALBUM_MEMBER_PHOTO_CAP - summary.yourPhotoCount - 1)),
          }
        : null,
    });
  }

  /** A photo deleted (or reported out of view): gone from the grid, and its page in the viewer says so. */
  removed(photoId: string): void {
    const photo = this.snap.photos.find((shown) => shown.photoId === photoId);
    if (!photo) return;
    const summary = this.snap.summary;
    const gone = new Set(this.snap.gone).add(photoId);
    this.set({
      photos: this.snap.photos.filter((shown) => shown.photoId !== photoId),
      gone,
      summary:
        summary && summary.photoCount !== null
          ? { ...summary, photoCount: Math.max(0, summary.photoCount - 1), yourPhotoCount: photo.fromYou ? Math.max(0, summary.yourPhotoCount - 1) : summary.yourPhotoCount }
          : summary,
    });
  }

  /** The host hid or showed one. */
  setHidden(photoId: string, hidden: boolean): void {
    this.set({
      photos: this.snap.photos.map((photo) => {
        if (photo.photoId !== photoId) return photo;
        if (hidden) return { ...photo, hidden: true as const };
        const { hidden: _was, ...shown } = photo;
        return shown;
      }),
    });
  }

  /** The host's "Photos on" changed. */
  setEnabled(enabled: boolean): void {
    if (this.snap.summary) this.set({ summary: { ...this.snap.summary, enabled } });
  }

  /** Stops answers still on their way from landing (sign-out, a different account). */
  dispose(): void {
    this.generation += 1;
    this.listeners.clear();
  }
}

function loadFailure(error: unknown): AlbumLoad {
  if (error instanceof NotFoundError) return { status: "not-found" };
  if (isEventAlbumUnavailable(error)) return { status: "unavailable" };
  if (error instanceof ApiError && error.status === 409 && error.body?.code === "album_off") return { status: "off" };
  if (error instanceof SignedOutError) return { status: "error", message: error.message, busy: false };
  return { status: "error", message: loadErrorMessage(error), busy: error instanceof ApiError && error.status === 429 };
}

// One feed per event, for whichever client is signed in: the album screen and the viewer share it.
const feeds = new Map<string, { api: ApiClient; feed: AlbumFeed }>();

/** The event's album feed for this client (a new one after a sign-in as someone else). */
export function albumFeedFor(api: ApiClient, eventId: string): AlbumFeed {
  const kept = feeds.get(eventId);
  if (kept && kept.api === api) return kept.feed;
  kept?.feed.dispose();
  const feed = new AlbumFeed(eventId, (page, signal) => getEventAlbum(api, eventId, page, signal));
  feeds.set(eventId, { api, feed });
  return feed;
}

/** The event's album feed if one has been made (the report page drops a photo it hid). */
export function existingAlbumFeed(eventId: string): AlbumFeed | null {
  return feeds.get(eventId)?.feed ?? null;
}

/** For tests: forget every album. */
export function forgetAlbumFeeds(): void {
  for (const { feed } of feeds.values()) feed.dispose();
  feeds.clear();
}
