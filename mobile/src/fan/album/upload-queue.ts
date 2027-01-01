import { AccessibilityInfo } from "react-native";
import type { ApiClient } from "~/api/client";
import {
  AlbumPhotoPrepError,
  AlbumUploadQueue,
  EVENT_ALBUM_MAX_UPLOAD_BYTES,
  type AlbumFailureKind,
  type AlbumUploadQueueDeps,
  type EventAlbumAddInput,
  type EventAlbumUpload,
  type EventAlbumUploadInput,
  type EventPhoto,
} from "~/shared";
import { announceQueued } from "~/ui/announce";
import { albumFailure, PutFailedError } from "./album-errors";
import { addedText, failedText } from "./album-words";
import { onResume, pauseSignal, watchPhone, whenInFront } from "./phone-state";
import { phoneUploadSteps } from "./upload-steps";

/** A photo picked to add: the phone's file (the picker's copy), its size, and the caption typed for it. */
export interface PickedPhoto {
  uri: string;
  width: number;
  height: number;
  caption: string;
}

/** The phone's parts of adding a photo (upload-steps.ts on a phone; stand-ins in tests). */
export interface PhoneSteps {
  /** Shrinks the photo to the album's size and writes it again as a JPEG: the new file and its size in bytes. */
  prepare: (photo: PickedPhoto) => Promise<{ uri: string; size: number }>;
  create: (input: EventAlbumUploadInput) => Promise<EventAlbumUpload>;
  /** PUTs the file to the signed address, reporting bytes sent. Storage's refusal is PutFailedError; an abort, AbortError. */
  put: (upload: EventAlbumUpload, uri: string, onProgress: (sent: number) => void, signal: AbortSignal) => Promise<void>;
  add: (input: EventAlbumAddInput) => Promise<EventPhoto>;
  /** A file of the app's own (a shrunk copy, the picker's copy) isn't needed any more. */
  discard: (uri: string) => void;
}

/** The shared queue (lib/event-album-upload-queue.ts) over the phone's files: picked photos in, shrunk files' uris out. */
export type AppUploadQueue = AlbumUploadQueue<PickedPhoto, string>;

/** Failures a connection coming back can mend: tried again by themselves when the app is back in front or online. */
const CONNECTION_FAILURES: ReadonlySet<AlbumFailureKind> = new Set(["offline", "unreachable", "aborted"]);

const aborted = () => {
  const error = new Error("Stopped.");
  error.name = "AbortError";
  return error;
};

/** An AbortSignal that aborts with either of two (Hermes has no AbortSignal.any). */
function eitherSignal(a: AbortSignal, b: AbortSignal): { signal: AbortSignal; release: () => void } {
  const both = new AbortController();
  const stop = () => both.abort();
  if (a.aborted || b.aborted) stop();
  a.addEventListener("abort", stop);
  b.addEventListener("abort", stop);
  return {
    signal: both.signal,
    release: () => {
      a.removeEventListener("abort", stop);
      b.removeEventListener("abort", stop);
    },
  };
}

interface Held {
  queue: AppUploadQueue;
  /** The steps for the latest client: a later call with a fresh one (a new session) replaces them. */
  steps: PhoneSteps;
  stopResume: () => void;
}

/**
 * The phone's deps for the shared queue: each step waits while the app is in the background (iOS would suspend it
 * half-way), a PUT stopped by going to the background is sent again from the same address once back in front (the
 * queue keeps the address, and asks for a new one only if storage refuses it), and a shrunk file that's no longer
 * wanted (the photo was cancelled, or every queue was forgotten) is deleted at once.
 */
function phoneDeps(held: () => Held | undefined, fallback: PhoneSteps): AlbumUploadQueueDeps<PickedPhoto, string> {
  // The latest steps; once the queue is forgotten, the last ones (only their discard is still used).
  let last = fallback;
  const steps = () => {
    const current = held();
    if (current) last = current.steps;
    return last;
  };
  // Still in the tray and being shrunk: a file shrunk for a photo that's gone (cancelled, forgotten) is thrown away.
  const stillWanted = (file: PickedPhoto) => held()?.queue.getSnapshot().items.some((item) => item.file === file && item.status === "preparing") ?? false;
  return {
    async prepare(file) {
      await whenInFront();
      const own = steps();
      let made: { uri: string; size: number };
      try {
        made = await own.prepare(file);
      } catch {
        throw new AlbumPhotoPrepError("unreadable");
      }
      if (!stillWanted(file)) {
        own.discard(made.uri);
        throw aborted();
      }
      if (made.size > EVENT_ALBUM_MAX_UPLOAD_BYTES) {
        own.discard(made.uri);
        throw new AlbumPhotoPrepError("too_large");
      }
      return { body: made.uri, sizeBytes: made.size, contentType: "image/jpeg" };
    },
    async createUpload(input) {
      await whenInFront();
      return steps().create(input);
    },
    async put(upload, photo, { signal, onProgress }) {
      for (;;) {
        await whenInFront();
        if (signal.aborted) throw aborted();
        const paused = pauseSignal();
        const either = eitherSignal(signal, paused);
        try {
          await steps().put(upload, photo.body, (sent) => onProgress(photo.sizeBytes > 0 ? sent / photo.sizeBytes : 0), either.signal);
          return;
        } catch (error) {
          // Stopped by the app going to the background: the same address again once it's back.
          if (paused.aborted && !signal.aborted) continue;
          if (signal.aborted) throw aborted();
          throw error instanceof PutFailedError ? error : new PutFailedError(0);
        } finally {
          either.release();
        }
      }
    },
    async claim(input) {
      await whenInFront();
      return steps().add(input);
    },
    classify: (error) => albumFailure(error, "upload"),
    release: (preview) => steps().discard(preview),
    discard: (photo) => steps().discard(photo.body),
  };
}

/** Tries again, by itself, each photo that failed for the connection (back in front, or back online). */
export function retryConnectionFailures(queue: AppUploadQueue): void {
  for (const item of queue.getSnapshot().items) {
    if (item.status === "failed" && item.failure && !item.failure.final && CONNECTION_FAILURES.has(item.failure.kind)) queue.retry(item.id);
  }
}

// One queue per account and event, kept while the app runs: the album screen shows it whenever it's open, and leaving
// the album keeps it going. Signing out (or another account signing in) forgets them all (forgetUploadQueues).
const queues = new Map<string, Held>();
const keyOf = (account: string, eventId: string) => `${account}:${eventId}`;

/**
 * The event's upload queue for this account, made with the phone's steps for `api` (a later call with another client
 * uses its steps from then on). `onAdded`: a photo is in the album (the album's feed puts it in the grid).
 */
export function uploadQueueFor(api: ApiClient, account: string, eventId: string, onAdded: (photo: EventPhoto) => void): AppUploadQueue {
  const key = keyOf(account, eventId);
  const kept = queues.get(key);
  if (kept) {
    kept.steps = phoneUploadSteps(api, eventId);
    return kept.queue;
  }
  watchPhone();
  const steps = phoneUploadSteps(api, eventId);
  const queue: AppUploadQueue = new AlbumUploadQueue(phoneDeps(() => queues.get(key), steps));
  queue.listen({
    onAdded,
    onFinished({ added, failed }) {
      if (failed > 0) AccessibilityInfo.announceForAccessibility(failedText(failed));
      else if (added > 0) announceQueued(`${addedText(added)}.`);
    },
  });
  queues.set(key, { queue, steps, stopResume: onResume(() => retryConnectionFailures(queue)) });
  return queue;
}

/** Every queue (for tests). */
export function allUploadQueues(): AppUploadQueue[] {
  return [...queues.values()].map((held) => held.queue);
}

/**
 * Signed out, or another account signed in: every album's uploads stop (a claim already sent can't be taken back) and
 * are forgotten, and the files they made on this phone (the shrunk copies, the picker's copies) are deleted.
 */
export function forgetUploadQueues(): void {
  for (const held of queues.values()) {
    // Nothing is said about a batch stopped this way.
    held.queue.listen({});
    held.queue.cancel();
    held.queue.dispose();
    held.stopResume();
  }
  queues.clear();
}
