import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { ApiClient } from "~/api/client";
import { announceQueued } from "~/ui/announce";
import { albumFeedFor, EMPTY_ALBUM, existingAlbumFeed, type AlbumFeed, type AlbumSnapshot } from "./album-feed";
import { allUploadQueues, uploadQueueFor, type UploadQueue, type UploadSnapshot } from "./upload-queue";
import { phoneUploadSteps } from "./upload-steps";

const noFeed = () => () => undefined;
const emptyAlbum = (): AlbumSnapshot => EMPTY_ALBUM;
const EMPTY_UPLOADS: UploadSnapshot = { items: [], paused: false };
const emptyUploads = (): UploadSnapshot => EMPTY_UPLOADS;

/**
 * An event's album for a screen (album-feed.ts): the shared feed, read once when first asked for. `eventId` null (the
 * build has no album, not in the chat yet): nothing is read.
 */
export function useAlbum(api: ApiClient | null, eventId: string | null): { feed: AlbumFeed | null; snap: AlbumSnapshot } {
  const feed = useMemo(() => (api && eventId ? albumFeedFor(api, eventId) : null), [api, eventId]);
  const snap = useSyncExternalStore(feed?.subscribe ?? noFeed, feed?.getSnapshot ?? emptyAlbum);
  useEffect(() => {
    if (feed && feed.getSnapshot().load.status === "loading") void feed.load();
  }, [feed]);
  return { feed, snap };
}

// The app in the background pauses every album's uploads; back in front, they carry on (§5.10).
let watching = false;
function watchAppState() {
  if (watching) return;
  watching = true;
  AppState.addEventListener("change", (next) => {
    for (const queue of allUploadQueues()) {
      if (next === "background") queue.pause();
      else if (next === "active") queue.resume();
    }
  });
}

/** The event's uploads (upload-queue.ts), made with the phone's steps for this client; each photo added leads the grid. */
export function useUploads(api: ApiClient | null, eventId: string | null): { queue: UploadQueue | null; uploads: UploadSnapshot } {
  const queue = useMemo(() => {
    if (!api || !eventId) return null;
    watchAppState();
    return uploadQueueFor(eventId, () => ({
      steps: phoneUploadSteps(api, eventId),
      onAdded: (photo) => existingAlbumFeed(eventId)?.added(photo),
      announce: announceQueued,
    }));
  }, [api, eventId]);
  const uploads = useSyncExternalStore(queue?.subscribe ?? noFeed, queue?.getSnapshot ?? emptyUploads);
  return { queue, uploads };
}
