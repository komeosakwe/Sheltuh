import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { ApiClient } from "~/api/client";
import { accountOf, useAuth } from "~/auth/AuthProvider";
import { ALBUM_POLL_MS, EMPTY_ALBUM_FEED_SNAPSHOT, EMPTY_ALBUM_UPLOADS, type AlbumUploadSnapshot, type EventAlbumSummary } from "~/shared";
import { albumFor, existingAlbum, type AlbumView, type AppAlbum } from "./album-feed";
import { uploadQueueFor, type AppUploadQueue, type PickedPhoto } from "./upload-queue";

const noStore = () => () => undefined;
const NO_ALBUM: AlbumView = { load: { status: "loading" }, snap: EMPTY_ALBUM_FEED_SNAPSHOT };
const noAlbum = (): AlbumView => NO_ALBUM;
const noUploads = (): AlbumUploadSnapshot<PickedPhoto> => EMPTY_ALBUM_UPLOADS;

/** The account whose albums and uploads these are (the signed-in one; null signed out). */
export function useAlbumAccount(): string | null {
  const { state } = useAuth();
  return state.status === "signed-in" ? accountOf(state) : null;
}

/**
 * An event's album for a screen (album-feed.ts): this account's shared one, its first page read once when first asked
 * for. `eventId` null (the build has no album, not in the chat): nothing is read. `init`: whether they're the host, and
 * the chat state's summary (shown until the newest page's).
 */
export function useAlbum(
  api: ApiClient | null,
  eventId: string | null,
  init: { isHost: boolean; summary?: EventAlbumSummary } | null,
): { album: AppAlbum | null; view: AlbumView } {
  const account = useAlbumAccount();
  const isHost = init?.isHost ?? false;
  const summary = init?.summary;
  const ready = init !== null;
  // The summary only seeds a new album: a later one finds the same album (albumFor keeps it for this client).
  const album = useMemo(
    () => (api && account && eventId && ready ? albumFor(api, account, eventId, { isHost, ...(summary ? { summary } : {}) }) : null),
    [api, account, eventId, ready, isHost, summary],
  );
  const view = useSyncExternalStore(album?.subscribe ?? noStore, album?.getSnapshot ?? noAlbum);
  useEffect(() => {
    if (album && album.getSnapshot().load.status === "loading") void album.open();
  }, [album]);
  return { album, view };
}

/** The event's uploads for this account (upload-queue.ts); each photo added leads the album's grid. */
export function useUploads(api: ApiClient | null, eventId: string | null): { queue: AppUploadQueue | null; uploads: AlbumUploadSnapshot<PickedPhoto> } {
  const account = useAlbumAccount();
  const queue = useMemo(
    () => (api && account && eventId ? uploadQueueFor(api, account, eventId, (photo) => existingAlbum(eventId)?.feed.added(photo)) : null),
    [api, account, eventId],
  );
  const uploads = useSyncExternalStore(queue?.subscribe ?? noStore, queue?.getSnapshot ?? noUploads);
  return { queue, uploads };
}

/** Whether the app is in front: false in the background, where nothing is polled. */
function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => setActive(next !== "background"));
    return () => subscription.remove();
  }, []);
  return active;
}

/**
 * Keeps a shown album up to date (docs/design/event-chat.md §5.9): a poll (new photos, removals, fresh links) as the
 * screen comes back in front and every ALBUM_POLL_MS while it, the app and the connection are there; the phone's
 * connection handed to the feed (back online, a poll at once); a 401 asks Supabase for the session again, and polling
 * carries on if it's still good.
 */
export function useAlbumPolling(album: AppAlbum | null, view: AlbumView, { focused, online }: { focused: boolean; online: boolean }): void {
  const active = useAppActive();
  const { recheckSession } = useAuth();
  const ready = view.load.status === "ready";
  const expired = view.snap.sessionExpired;

  useEffect(() => {
    album?.feed.setOnline(online);
  }, [album, online]);

  const running = album !== null && ready && focused && active && online && !expired;
  const polledFor = useRef<AppAlbum | null>(null);
  useEffect(() => {
    if (!album || !running) return;
    // The first page has just been read when it first runs: the next poll waits its turn. Back in front (or online),
    // it polls at once.
    if (polledFor.current === album) void album.feed.poll();
    else polledFor.current = album;
    const timer = setInterval(() => void album.feed.poll(), ALBUM_POLL_MS);
    return () => clearInterval(timer);
  }, [album, running]);

  useEffect(() => {
    if (!album || !expired || !online) return;
    let live = true;
    recheckSession().then(
      (result) => {
        if (live && result === "signed-in") album.feed.signedIn();
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [album, expired, online, recheckSession]);
}
