import type { ApiClient } from "~/api/client";
import { getEventAlbum } from "~/api/event-album";
import {
  ALBUM_FAILURE_WORDS,
  AlbumFeed,
  albumLoadOutcome,
  type AlbumFeedSnapshot,
  type AlbumGone,
  type EventAlbumSummary,
} from "~/shared";
import { announceQueued } from "~/ui/announce";
import { albumFailure } from "./album-errors";
import { phoneOnline } from "./phone-state";

/** The first page: loading, shown, or why not (lib/event-album-failures.ts albumLoadOutcome). */
export type AlbumLoad = { status: "loading" } | { status: "ready" } | { status: "gone"; reason: AlbumGone } | { status: "error"; message: string };

export interface AlbumView {
  load: AlbumLoad;
  /** The shared feed's photos, summary, polling and connection state. */
  snap: AlbumFeedSnapshot;
}

/**
 * One event's album for this account, shared by the album screen, the viewer and the report page (so the viewer pages
 * through what the grid shows, and a delete, a hide or a report shows in the grid at once): the web's shared feed
 * (lib/event-album-feed.ts: the newest 60 with the album's summary, older pages on request, polling with `since` on
 * every page, removals from every page, fresh links for images that failed, the host's hidden photos kept marked) over
 * the app's API client and its error reader (album-errors.ts), plus how its first read went. Polling is the screen's
 * (useAlbum): while it's in front, the app is, and the phone is online.
 */
export class AppAlbum {
  readonly feed: AlbumFeed;
  private view: AlbumView;
  private readonly listeners = new Set<() => void>();
  private readonly goneListeners = new Set<() => void>();
  private opening: Promise<void> | null = null;
  private disposed = false;
  private host: boolean;

  constructor(
    readonly eventId: string,
    readonly api: ApiClient,
    init: { isHost: boolean; summary?: EventAlbumSummary },
  ) {
    this.host = init.isHost;
    this.feed = new AlbumFeed({
      api: { getPage: (page) => getEventAlbum(api, eventId, page) },
      classify: (error) => albumFailure(error, "read"),
      isOnline: phoneOnline,
      isHost: init.isHost,
      ...(init.summary ? { summary: init.summary } : {}),
      announce: announceQueued,
      onGone: () => {
        for (const listener of [...this.goneListeners]) listener();
      },
    });
    this.view = { load: { status: "loading" }, snap: this.feed.getSnapshot() };
    this.feed.subscribe(() => this.set({ snap: this.feed.getSnapshot() }));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AlbumView => this.view;

  private set(patch: Partial<AlbumView>) {
    if (this.disposed) return;
    this.view = { ...this.view, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  /** The first page, once (a second call while it's read joins it; once it's in, nothing). */
  open(): Promise<void> {
    if (this.view.load.status === "ready") return Promise.resolve();
    if (this.opening) return this.opening;
    if (this.view.load.status !== "loading") this.set({ load: { status: "loading" } });
    const run = this.feed.load().then(
      () => this.set({ load: { status: "ready" } }),
      (error: unknown) => {
        const outcome = albumLoadOutcome(albumFailure(error, "read"));
        if (outcome.status === "session") this.set({ load: { status: "error", message: ALBUM_FAILURE_WORDS.session } });
        else this.set({ load: outcome });
      },
    );
    const done = run.finally(() => {
      if (this.opening === done) this.opening = null;
    });
    this.opening = done;
    return done;
  }

  /** Whether this account is the event's host (sees hidden photos, marked). */
  setHost(isHost: boolean): void {
    this.host = isHost;
    this.feed.setHost(isHost);
  }

  get isHost(): boolean {
    return this.host;
  }

  /** Not in the album any more, or it was switched off: the screen reads the chat's state again. */
  onGone(listener: () => void): () => void {
    this.goneListeners.add(listener);
    return () => {
      this.goneListeners.delete(listener);
    };
  }

  dispose(): void {
    this.disposed = true;
    this.feed.dispose();
    this.listeners.clear();
    this.goneListeners.clear();
  }
}

// One album per account and event: the album screen, the viewer and the report page share it. Signing out (or
// another account signing in) forgets them all (forgetAlbumFeeds).
const albums = new Map<string, AppAlbum>();

/** The event's album for this account and client (a new one for a new client: a fresh session). */
export function albumFor(api: ApiClient, account: string, eventId: string, init: { isHost: boolean; summary?: EventAlbumSummary }): AppAlbum {
  const key = `${account}:${eventId}`;
  const kept = albums.get(key);
  if (kept && kept.api === api) {
    kept.setHost(init.isHost);
    return kept;
  }
  kept?.dispose();
  const album = new AppAlbum(eventId, api, init);
  albums.set(key, album);
  return album;
}

/** The event's album if one has been made (only the signed-in account's are kept): the report page, the host's switch. */
export function existingAlbum(eventId: string): AppAlbum | null {
  for (const album of albums.values()) if (album.eventId === eventId) return album;
  return null;
}

/** Signed out, or another account signed in (and tests): every album is stopped and forgotten. */
export function forgetAlbumFeeds(): void {
  for (const album of albums.values()) album.dispose();
  albums.clear();
}
