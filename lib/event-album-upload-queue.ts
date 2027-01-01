/**
 * Adding photos to an event's album (docs/design/event-chat.md §5.10;
 * docs/architecture.md, "Event album"): the upload state machine the website
 * (components/event-album/EventAlbum.tsx) and the app share
 * (mobile/shared-modules.json). No React, no fetch, no platform: shrinking
 * (`prepare`), the PUT with progress and cancelling (`put`), the API's two
 * calls, the error reader (`classify`), timers and the clock are handed in.
 * Tests: tests/event-album-upload-queue.test.ts.
 *
 * Each photo: prepared (shrunk) once, then the three steps: ask for an
 * address (`createUpload`), PUT the bytes, claim it (`claim`, POST …/album).
 * Two at a time. Per photo the queue keeps what it got to ({uploadId, url,
 * expiresAt, putDone}), so Try again carries on from there: a PUT that
 * finished goes straight to the claim; an address still usable is PUT to
 * again, not asked for anew. "Usable" is measured on this device's clock from
 * when the address arrived (EVENT_ALBUM_UPLOAD_URL_SECONDS, less a minute),
 * never by comparing `expiresAt` with this clock, which may be set wrong: an
 * address just handed out is always used.
 *
 * - The storage refusing the PUT (a 4xx: expired, or not as signed) asks for
 *   a new address once, silently.
 * - A claim before the storage had the file (409 `upload_not_received`) waits
 *   CLAIM_RETRY_WAIT_MS and tries once more; if that fails too, Try again PUTs
 *   it again.
 * - A used-up or expired upload (410 `upload_gone`, or past the claim's hour
 *   on this clock) starts again from a new address, once.
 * - A failure that would fail the rest too (`stopBatch`: a cap, closed, the
 *   daily limit, the session, offline) fails what's waiting with it. Try again
 *   only offers photos whose failure isn't `final`.
 * - **Cancel** stops what's waiting, being shrunk or being PUT: those leave
 *   the tray ("Cancelled."). A claim already sent can't be taken back (the
 *   server may have added the photo), so a photo being added is left to
 *   finish and shows as added or failed like any other; `cancel()` says how
 *   many are finishing so the screen can say so.
 * - **dispose** (the screen went) aborts what it can and empties the tray;
 *   answers still on their way are dropped. **reopen** makes it usable again
 *   (React's development mount runs effects twice).
 *
 * An external store (subscribe / getSnapshot) for useSyncExternalStore.
 */
import type { EventAlbumAddInput, EventAlbumUpload, EventAlbumUploadInput, EventPhoto } from "@/lib/api/types";
import { isAbortLike, type AlbumFailure } from "@/lib/event-album-failures";
import { EVENT_ALBUM_CLAIM_WITHIN_MINUTES, EVENT_ALBUM_UPLOAD_URL_SECONDS, type EventAlbumUploadType } from "@/lib/event-album-rules";
import { defaultTimers, type ChatFeedTimers } from "@/lib/event-chat-feed";

/** Where one photo is: waiting its turn, being shrunk, its bytes going, being added, done, or failed. */
export type AlbumUploadStatus = "waiting" | "preparing" | "uploading" | "adding" | "done" | "failed";

/** A photo ready to send: the platform's body (a Blob, a file's uri), its exact size and type. */
export interface PreparedAlbumPhoto<B> {
  body: B;
  sizeBytes: number;
  contentType: EventAlbumUploadType;
}

/** What an item got to with its address: kept so Try again carries on from there. */
export interface AlbumUploadProgress {
  uploadId: string;
  url: string;
  expiresAt: string;
  /** The bytes are at the storage: Try again goes straight to the claim. */
  putDone: boolean;
}

export interface AlbumUploadItem<F> {
  id: string;
  /** Its place in the tray, from 1 ("Photo 3"). */
  n: number;
  file: F;
  /** The file's name, when the platform has one (for labels). */
  name?: string;
  caption?: string;
  /** A small local picture of it for the tray, or null. The queue releases it when the item goes. */
  preview: string | null;
  status: AlbumUploadStatus;
  /** 0 to 1: the bar's share for this photo. */
  progress: number;
  failure?: AlbumFailure;
  photo?: EventPhoto;
  upload?: AlbumUploadProgress;
}

export interface AlbumUploadSnapshot<F> {
  items: readonly AlbumUploadItem<F>[];
  /** Something is still waiting or on its way. */
  running: boolean;
  done: number;
  failed: number;
  /** 0 to 1, across the batch (what's done or failed counts as sent). */
  fraction: number;
  /** A failure was the session running out: sign in again, then Try again. */
  sessionExpired: boolean;
}

export const EMPTY_ALBUM_UPLOADS: AlbumUploadSnapshot<never> = {
  items: [],
  running: false,
  done: 0,
  failed: 0,
  fraction: 0,
  sessionExpired: false,
};

/** What the queue tells its owner (set with `listen`, afresh each render on the web). */
export interface AlbumUploadEvents {
  /** A photo is in the album (201, or 200 for one already there). */
  onAdded?: (photo: EventPhoto) => void;
  /** The batch has nothing left to do. */
  onFinished?: (result: { added: number; failed: number }) => void;
}

export interface AlbumUploadQueueDeps<F, B> {
  /** Shrinks and re-encodes the file; throws AlbumPhotoPrepError for a file it can't use. */
  prepare: (file: F) => Promise<PreparedAlbumPhoto<B>>;
  createUpload: (input: EventAlbumUploadInput) => Promise<EventAlbumUpload>;
  /** PUTs the bytes to `upload.url` with exactly `upload.headers`; rejects on a refusal, or an AbortError once aborted. */
  put: (upload: EventAlbumUpload, photo: PreparedAlbumPhoto<B>, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => Promise<void>;
  /** POST …/album {uploadId, caption?}. */
  claim: (input: EventAlbumAddInput) => Promise<EventPhoto>;
  /** The platform's errors, as the album reads them: classifyAlbumError(error, reader, "upload"). */
  classify: (error: unknown) => AlbumFailure;
  timers?: ChatFeedTimers;
  /** Frees a preview handed in with `start` once its item goes. */
  release?: (preview: string) => void;
  /** Frees a prepared photo once it's no longer needed (the app's temporary file). */
  discard?: (photo: PreparedAlbumPhoto<B>) => void;
  newId?: () => string;
  /** At most this many at once (§5.10: two). */
  concurrency?: number;
}

/** What the tray says about stopping (the spec's words). */
export const ALBUM_UPLOAD_WORDS = {
  cancelled: "Cancelled.",
  finishing: (count: number) =>
    count === 1 ? "Stopped. 1 photo was already being added, so it’ll finish." : `Stopped. ${count} photos were already being added, so they’ll finish.`,
  keepOpen: "Keep this page open until they’re added.",
} as const;

/** A claim that came before the storage had the file is tried once more after this long. */
export const CLAIM_RETRY_WAIT_MS = 1500;
/** An address is used for this long after it arrived (its 15 minutes, less a minute), on this device's clock. */
export const UPLOAD_URL_USABLE_MS = EVENT_ALBUM_UPLOAD_URL_SECONDS * 1000 - 60_000;
/** An upload is claimed within this long after its address arrived (its hour, less a minute); later starts again. */
export const UPLOAD_CLAIM_USABLE_MS = EVENT_ALBUM_CLAIM_WITHIN_MINUTES * 60_000 - 60_000;

interface Work<B> {
  prepared?: PreparedAlbumPhoto<B>;
  upload?: EventAlbumUpload;
  /** When `upload` arrived, on this device's clock. */
  receivedAt: number;
  putDone: boolean;
  controller?: AbortController;
}

const aborted = () => {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
};

export class AlbumUploadQueue<F, B> {
  private snapshot: AlbumUploadSnapshot<F> = EMPTY_ALBUM_UPLOADS;
  private readonly listeners = new Set<() => void>();
  private readonly work = new Map<string, Work<B>>();
  private readonly timers: ChatFeedTimers;
  private active = 0;
  private counter = 0;
  private batchAdded = 0;
  private disposed = false;
  /** Bumped by dispose: work started before it never touches the queue again. */
  private epoch = 0;
  /** Something was started since the batch last finished (onFinished is called once per batch). */
  private unfinished = false;
  private events: AlbumUploadEvents = {};

  constructor(private readonly deps: AlbumUploadQueueDeps<F, B>) {
    this.timers = deps.timers ?? defaultTimers;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): AlbumUploadSnapshot<F> => this.snapshot;

  /** Who hears about added photos and finished batches. */
  listen(events: AlbumUploadEvents) {
    this.events = events;
  }

  /** Adds photos to the tray and starts them. A finished batch still on screen is cleared first. */
  start(picked: readonly { file: F; name?: string; caption?: string; preview?: string | null }[]) {
    if (picked.length === 0 || this.disposed) return;
    if (!this.snapshot.running) this.clear();
    const items = picked.map((p): AlbumUploadItem<F> => {
      this.counter += 1;
      const caption = p.caption?.trim();
      return {
        id: this.deps.newId?.() ?? `upload-${this.counter}`,
        n: this.counter,
        file: p.file,
        ...(p.name ? { name: p.name } : {}),
        ...(caption ? { caption } : {}),
        preview: p.preview ?? null,
        status: "waiting",
        progress: 0,
      };
    });
    for (const item of items) this.work.set(item.id, { receivedAt: 0, putDone: false });
    this.unfinished = true;
    this.set([...this.snapshot.items, ...items]);
    this.pump();
  }

  /** Tries one failed photo again, from where it got to. Not for a `final` failure. */
  retry(id: string) {
    const item = this.snapshot.items.find((i) => i.id === id);
    if (!item || item.status !== "failed" || item.failure?.final) return;
    this.again(new Set([id]));
  }

  /** Tries every failed photo that can be tried again. */
  retryFailed() {
    const ids = new Set(this.snapshot.items.filter((i) => i.status === "failed" && !i.failure?.final).map((i) => i.id));
    if (ids.size > 0) this.again(ids);
  }

  private again(ids: ReadonlySet<string>) {
    if (this.disposed) return;
    this.unfinished = true;
    this.set(this.snapshot.items.map((i) => (ids.has(i.id) ? { ...i, status: "waiting", failure: undefined, progress: 0 } : i)));
    this.pump();
  }

  /**
   * Stops what's waiting, being shrunk or being PUT (they leave the tray). A photo whose claim was sent is left to
   * finish. What's done or failed stays.
   */
  cancel(): { cancelled: number; finishing: number } {
    const stopped = this.snapshot.items.filter((i) => i.status === "waiting" || i.status === "preparing" || i.status === "uploading");
    const finishing = this.snapshot.items.filter((i) => i.status === "adding").length;
    for (const item of stopped) this.work.get(item.id)?.controller?.abort();
    this.drop(stopped.map((i) => i.id));
    return { cancelled: stopped.length, finishing };
  }

  /** Clears the tray once nothing's on its way. */
  clear() {
    if (this.snapshot.running) return;
    this.drop(this.snapshot.items.map((i) => i.id));
    this.batchAdded = 0;
  }

  /** Stops everything when the screen goes: what's on its way is aborted (a claim sent is left), the tray emptied. */
  dispose() {
    this.disposed = true;
    this.epoch += 1;
    for (const work of this.work.values()) {
      work.controller?.abort();
      if (work.prepared) this.deps.discard?.(work.prepared);
    }
    for (const item of this.snapshot.items) if (item.preview) this.deps.release?.(item.preview);
    this.work.clear();
    this.snapshot = EMPTY_ALBUM_UPLOADS;
    this.unfinished = false;
    this.batchAdded = 0;
    this.active = 0;
    for (const listener of [...this.listeners]) listener();
  }

  /** Back in use after dispose (React mounts effects twice in development, and a screen can come back). */
  reopen() {
    this.disposed = false;
  }

  private drop(ids: readonly string[]) {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    for (const item of this.snapshot.items) {
      if (!gone.has(item.id)) continue;
      if (item.preview) this.deps.release?.(item.preview);
      const work = this.work.get(item.id);
      if (work?.prepared) this.deps.discard?.(work.prepared);
      this.work.delete(item.id);
    }
    this.set(this.snapshot.items.filter((i) => !gone.has(i.id)));
    if (!this.snapshot.running) this.finish();
  }

  private set(items: AlbumUploadItem<F>[]) {
    if (this.disposed) return;
    const done = items.filter((i) => i.status === "done").length;
    const failed = items.filter((i) => i.status === "failed").length;
    const running = items.some((i) => i.status !== "done" && i.status !== "failed");
    const sent = items.reduce((sum, i) => sum + (i.status === "done" || i.status === "failed" ? 1 : i.progress), 0);
    this.snapshot = {
      items,
      running,
      done,
      failed,
      fraction: items.length === 0 ? 0 : sent / items.length,
      sessionExpired: items.some((i) => i.status === "failed" && i.failure?.kind === "session"),
    };
    for (const listener of [...this.listeners]) listener();
  }

  private update(id: string, change: Partial<AlbumUploadItem<F>>) {
    if (!this.snapshot.items.some((i) => i.id === id)) return;
    this.set(this.snapshot.items.map((i) => (i.id === id ? { ...i, ...change } : i)));
  }

  private progressOf(work: Work<B>): AlbumUploadProgress | undefined {
    return work.upload ? { uploadId: work.upload.uploadId, url: work.upload.url, expiresAt: work.upload.expiresAt, putDone: work.putDone } : undefined;
  }

  private pump() {
    const limit = this.deps.concurrency ?? 2;
    while (!this.disposed && this.active < limit) {
      const next = this.snapshot.items.find((i) => i.status === "waiting");
      if (!next) break;
      this.active += 1;
      this.update(next.id, { status: "preparing", progress: 0.02 });
      const epoch = this.epoch;
      void this.run(next).finally(() => {
        if (this.disposed || epoch !== this.epoch) return;
        this.active -= 1;
        this.pump();
      });
    }
  }

  private finish() {
    if (!this.unfinished || this.disposed) return;
    this.unfinished = false;
    const result = { added: this.batchAdded, failed: this.snapshot.failed };
    this.batchAdded = 0;
    this.events.onFinished?.(result);
  }

  private async run(item: AlbumUploadItem<F>) {
    const work = this.work.get(item.id);
    if (!work) return;
    const controller = new AbortController();
    work.controller = controller;
    const gone = () => this.disposed || !this.work.has(item.id);
    try {
      const photo = await this.send(item, work, controller.signal);
      if (gone()) return;
      if (work.prepared) this.deps.discard?.(work.prepared);
      work.prepared = undefined;
      this.batchAdded += 1;
      this.update(item.id, { status: "done", progress: 1, photo, upload: this.progressOf(work) });
      this.events.onAdded?.(photo);
    } catch (error) {
      if (gone() || (controller.signal.aborted && isAbortLike(error))) return;
      const failure = this.deps.classify(error);
      this.update(item.id, { status: "failed", failure, upload: this.progressOf(work) });
      if (failure.stopBatch) {
        // The rest would fail the same way: they stop here, and Try again (where it can help) starts them again.
        this.set(this.snapshot.items.map((i) => (i.status === "waiting" ? { ...i, status: "failed", failure } : i)));
      }
    } finally {
      work.controller = undefined;
      if (!this.disposed && !this.snapshot.running) this.finish();
    }
  }

  private async ask(item: AlbumUploadItem<F>, work: Work<B>, prepared: PreparedAlbumPhoto<B>): Promise<EventAlbumUpload> {
    const upload = await this.deps.createUpload({ contentType: prepared.contentType, sizeBytes: prepared.sizeBytes });
    work.upload = upload;
    work.receivedAt = this.timers.now();
    work.putDone = false;
    this.update(item.id, { upload: this.progressOf(work) });
    return upload;
  }

  private async send(item: AlbumUploadItem<F>, work: Work<B>, signal: AbortSignal): Promise<EventPhoto> {
    if (!work.prepared) work.prepared = await this.deps.prepare(item.file);
    const prepared = work.prepared;
    if (signal.aborted) throw aborted();
    const input = (uploadId: string): EventAlbumAddInput => (item.caption ? { uploadId, caption: item.caption } : { uploadId });
    let startedAgain = false;
    for (;;) {
      const age = this.timers.now() - work.receivedAt;
      // Past the claim's hour on this clock: that upload can't be added any more; start again.
      if (work.upload && age >= UPLOAD_CLAIM_USABLE_MS) {
        work.upload = undefined;
        work.putDone = false;
      }
      if (!work.putDone) await this.putBytes(item, work, prepared, signal);
      if (signal.aborted) throw aborted();
      const upload = work.upload;
      if (!upload) throw new Error("No upload address");
      this.update(item.id, { status: "adding", progress: 0.95, upload: this.progressOf(work) });
      try {
        return await this.claimOnce(upload.uploadId, input);
      } catch (error) {
        const failure = this.deps.classify(error);
        if (failure.kind === "upload_not_received") work.putDone = false;
        if (failure.kind === "upload_gone" && !startedAgain) {
          // Expired or already used: this photo again from a new address, once.
          startedAgain = true;
          work.upload = undefined;
          work.putDone = false;
          continue;
        }
        if (failure.kind === "upload_gone") {
          work.upload = undefined;
          work.putDone = false;
        }
        throw error;
      }
    }
  }

  /** A claim, and once more after a short wait when the storage hadn't finished with the file. */
  private async claimOnce(uploadId: string, input: (uploadId: string) => EventAlbumAddInput): Promise<EventPhoto> {
    try {
      return await this.deps.claim(input(uploadId));
    } catch (error) {
      if (this.deps.classify(error).kind !== "upload_not_received") throw error;
      await new Promise<void>((resolve) => this.timers.setTimeout(resolve, CLAIM_RETRY_WAIT_MS));
      if (this.disposed) throw aborted();
      return await this.deps.claim(input(uploadId));
    }
  }

  private async putBytes(item: AlbumUploadItem<F>, work: Work<B>, prepared: PreparedAlbumPhoto<B>, signal: AbortSignal) {
    const usable = work.upload && this.timers.now() - work.receivedAt < UPLOAD_URL_USABLE_MS;
    let upload = usable && work.upload ? work.upload : await this.ask(item, work, prepared);
    if (signal.aborted) throw aborted();
    this.update(item.id, { status: "uploading", progress: 0.05 });
    const onProgress = (fraction: number) => {
      if (this.work.has(item.id)) this.update(item.id, { progress: 0.05 + 0.85 * Math.min(1, Math.max(0, fraction)) });
    };
    try {
      await this.deps.put(upload, prepared, { signal, onProgress });
    } catch (error) {
      if (signal.aborted || this.deps.classify(error).kind !== "put_refused") throw error;
      // The address stopped working (expired, or refused as signed): a new one, once, without a word.
      upload = await this.ask(item, work, prepared);
      if (signal.aborted) throw aborted();
      await this.deps.put(upload, prepared, { signal, onProgress });
    }
    work.putDone = true;
    this.update(item.id, { upload: this.progressOf(work) });
  }
}
