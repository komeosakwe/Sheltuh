import { ApiError } from "@/lib/api/client";
import { AlbumPutError } from "@/lib/api/event-album";
import type { EventAlbumAddInput, EventAlbumUpload, EventAlbumUploadInput, EventPhoto } from "@/lib/api/types";
import { errorCode } from "@/components/event-chat/shared";
import { UPLOAD_WORDS, uploadFailure, type UploadFailure } from "./album-words";
import { PhotoPrepError } from "./shrink-photo";

/** Where one photo is: waiting its turn, shrinking, sending its bytes, being added, done, or failed. */
export type UploadStatus = "waiting" | "preparing" | "uploading" | "adding" | "done" | "failed";

export interface UploadItem {
  id: string;
  /** Its place in the tray, from 1 ("Photo 3"). */
  n: number;
  file: File;
  caption?: string;
  /** A local picture of it for the tray (an object URL), or null where there isn't one. */
  preview: string | null;
  status: UploadStatus;
  /** 0 to 1: the bar's share for this photo. */
  progress: number;
  failure?: UploadFailure;
  photo?: EventPhoto;
}

export interface UploadSnapshot {
  items: readonly UploadItem[];
  /** Something is still waiting or on its way. */
  running: boolean;
  done: number;
  failed: number;
  /** 0 to 1, across the batch (what's done or failed counts as sent). */
  fraction: number;
  /** A failure was the session running out: sign in again, then Try again. */
  sessionExpired: boolean;
}

export const EMPTY_UPLOADS: UploadSnapshot = { items: [], running: false, done: 0, failed: 0, fraction: 0, sessionExpired: false };

/** What the queue tells its owner (set with `listen`, afresh each render). */
export interface UploadQueueEvents {
  /** A photo is in the album (201, or 200 for one already there: the same image again counts as done). */
  onAdded?: (photo: EventPhoto) => void;
  /** The batch has nothing left to do. */
  onFinished?: (result: { added: number; failed: number }) => void;
}

export interface UploadQueueDeps {
  /** Shrinks and re-encodes the file (shrinkPhoto); throws PhotoPrepError. */
  prepare: (file: File) => Promise<Blob>;
  createUpload: (input: EventAlbumUploadInput) => Promise<EventAlbumUpload>;
  put: (upload: EventAlbumUpload, blob: Blob, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => Promise<void>;
  add: (input: EventAlbumAddInput) => Promise<EventPhoto>;
  preview?: (file: File) => string | null;
  release?: (url: string) => void;
  /** Waits before trying to add an upload the storage hadn't finished with (409 `upload_not_received`). */
  wait?: (ms: number) => Promise<void>;
  newId?: () => string;
  /** At most this many at once (§5.10: two). */
  concurrency?: number;
}

interface Work {
  blob?: Blob;
  uploadId?: string;
  controller?: AbortController;
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === "AbortError";

function prepFailure(err: PhotoPrepError): UploadFailure {
  switch (err.problem) {
    case "heic":
      return { message: UPLOAD_WORDS.heic, retry: false };
    case "too_large":
      return { message: UPLOAD_WORDS.tooLarge, retry: false };
    case "unreadable":
      return { message: UPLOAD_WORDS.notPhoto, retry: false };
  }
}

/**
 * The album's uploads (docs/design/event-chat.md §5.10): each photo shrunk in the browser, then the three steps
 * (ask for an address, PUT the bytes with progress, add it), two at a time. An expired address is asked for again
 * silently, an add that came before the storage had the file is tried again once, a used-up upload starts again once.
 * A failure that stops everything (the album full or closed, the daily limit, the session) fails the rest with it.
 * Cancel stops what's waiting and on its way; what's done stays. An external store (subscribe / getSnapshot), so the
 * tray renders it with useSyncExternalStore and tests drive it without React.
 */
export class AlbumUploadQueue {
  private snapshot: UploadSnapshot = EMPTY_UPLOADS;
  private readonly listeners = new Set<() => void>();
  private readonly work = new Map<string, Work>();
  private active = 0;
  private counter = 0;
  private batchAdded = 0;
  private disposed = false;
  /** Something was started since the batch last finished (onFinished is called once per batch). */
  private unfinished = false;
  private events: UploadQueueEvents = {};

  constructor(private readonly deps: UploadQueueDeps) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  /** Who hears about added photos and finished batches. */
  listen(events: UploadQueueEvents) {
    this.events = events;
  }

  /** Adds photos to the tray and starts them. A finished batch still on screen is cleared first. */
  start(picked: readonly { file: File; caption?: string }[]) {
    if (picked.length === 0) return;
    if (!this.snapshot.running) this.clear();
    const items = picked.map((p): UploadItem => {
      this.counter += 1;
      const caption = p.caption?.trim();
      return {
        id: this.deps.newId?.() ?? `upload-${this.counter}`,
        n: this.counter,
        file: p.file,
        ...(caption ? { caption } : {}),
        preview: this.deps.preview?.(p.file) ?? null,
        status: "waiting",
        progress: 0,
      };
    });
    for (const item of items) this.work.set(item.id, {});
    this.unfinished = true;
    this.set([...this.snapshot.items, ...items]);
    this.pump();
  }

  /** Tries one failed photo again (from where it got to). */
  retry(id: string) {
    const item = this.snapshot.items.find((i) => i.id === id);
    if (!item || item.status !== "failed" || item.failure?.retry === false) return;
    this.unfinished = true;
    this.set(this.snapshot.items.map((i) => (i.id === id ? { ...i, status: "waiting", failure: undefined, progress: 0 } : i)));
    this.pump();
  }

  /** Tries every failed photo that can be tried again. */
  retryFailed() {
    const again = this.snapshot.items.filter((i) => i.status === "failed" && i.failure?.retry !== false);
    if (again.length === 0) return;
    const ids = new Set(again.map((i) => i.id));
    this.unfinished = true;
    this.set(this.snapshot.items.map((i) => (ids.has(i.id) ? { ...i, status: "waiting", failure: undefined, progress: 0 } : i)));
    this.pump();
  }

  /** Stops what's waiting and on its way (they leave the tray); what's done or failed stays. */
  cancel() {
    const stopped = this.snapshot.items.filter((i) => i.status !== "done" && i.status !== "failed");
    for (const item of stopped) this.work.get(item.id)?.controller?.abort();
    this.drop(stopped.map((i) => i.id));
  }

  /** Clears the tray once nothing's on its way. */
  clear() {
    if (this.snapshot.running) return;
    this.drop(this.snapshot.items.map((i) => i.id));
    this.batchAdded = 0;
  }

  /** Stops everything when the page goes: what's on its way is aborted and the tray emptied. */
  dispose() {
    this.disposed = true;
    for (const work of this.work.values()) work.controller?.abort();
    for (const item of this.snapshot.items) if (item.preview) this.deps.release?.(item.preview);
    this.work.clear();
    this.snapshot = EMPTY_UPLOADS;
    this.unfinished = false;
    this.batchAdded = 0;
  }

  /** Back in use after dispose (React mounts effects twice in development, and a page can come back). */
  reopen() {
    this.disposed = false;
  }

  private drop(ids: readonly string[]) {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    for (const item of this.snapshot.items) {
      if (!gone.has(item.id)) continue;
      if (item.preview) this.deps.release?.(item.preview);
      this.work.delete(item.id);
    }
    this.set(this.snapshot.items.filter((i) => !gone.has(i.id)));
    if (!this.snapshot.running) this.finish();
  }

  private set(items: UploadItem[]) {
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
      sessionExpired: items.some((i) => i.status === "failed" && i.failure?.session === true),
    };
    for (const listener of this.listeners) listener();
  }

  private update(id: string, change: Partial<UploadItem>) {
    if (!this.snapshot.items.some((i) => i.id === id)) return;
    this.set(this.snapshot.items.map((i) => (i.id === id ? { ...i, ...change } : i)));
  }

  private pump() {
    const limit = this.deps.concurrency ?? 2;
    while (!this.disposed && this.active < limit) {
      const next = this.snapshot.items.find((i) => i.status === "waiting");
      if (!next) break;
      this.active += 1;
      this.update(next.id, { status: "preparing", progress: 0.02 });
      void this.run(next).finally(() => {
        this.active -= 1;
        if (this.disposed) return;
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

  private async run(item: UploadItem) {
    const work = this.work.get(item.id);
    if (!work) return;
    const controller = new AbortController();
    work.controller = controller;
    try {
      const photo = await this.send(item, work, controller.signal);
      if (controller.signal.aborted || !this.work.has(item.id)) return;
      work.blob = undefined;
      this.batchAdded += 1;
      this.update(item.id, { status: "done", progress: 1, photo });
      this.events.onAdded?.(photo);
    } catch (err) {
      if (isAbort(err) || controller.signal.aborted || !this.work.has(item.id)) return;
      const failure = err instanceof PhotoPrepError ? prepFailure(err) : uploadFailure(err);
      this.update(item.id, { status: "failed", failure });
      if (failure.stopAll || failure.session) {
        // The rest would fail the same way: they stop here, and Try again (where it can help) starts them again.
        this.set(this.snapshot.items.map((i) => (i.status === "waiting" ? { ...i, status: "failed", failure } : i)));
      }
    } finally {
      work.controller = undefined;
      if (!this.snapshot.running) this.finish();
    }
  }

  private async send(item: UploadItem, work: Work, signal: AbortSignal): Promise<EventPhoto> {
    if (!work.blob) work.blob = await this.deps.prepare(item.file);
    const blob = work.blob;
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const caption = item.caption;
    const input = (uploadId: string): EventAlbumAddInput => (caption ? { uploadId, caption } : { uploadId });

    const upload = async (): Promise<string> => {
      this.update(item.id, { status: "uploading", progress: 0.05 });
      const onProgress = (fraction: number) => this.update(item.id, { progress: 0.05 + 0.85 * fraction });
      let address = await this.deps.createUpload({ contentType: "image/jpeg", sizeBytes: blob.size });
      try {
        await this.deps.put(address, blob, { signal, onProgress });
      } catch (err) {
        // An address that stopped working (expired, or refused as signed): a new one, once, without a word.
        if (!(err instanceof AlbumPutError) || err.status < 400 || err.status >= 500) throw err;
        address = await this.deps.createUpload({ contentType: "image/jpeg", sizeBytes: blob.size });
        await this.deps.put(address, blob, { signal, onProgress });
      }
      return address.uploadId;
    };

    if (!work.uploadId) work.uploadId = await upload();
    this.update(item.id, { status: "adding", progress: 0.95 });
    try {
      return await this.deps.add(input(work.uploadId));
    } catch (err) {
      const code = errorCode(err);
      if (err instanceof ApiError && err.status === 409 && code === "upload_not_received") {
        await (this.deps.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))))(1500);
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        return await this.deps.add(input(work.uploadId));
      }
      if (err instanceof ApiError && err.status === 410) {
        // Expired or already used: start this photo again from a new address, once.
        work.uploadId = await upload();
        this.update(item.id, { status: "adding", progress: 0.95 });
        return await this.deps.add(input(work.uploadId));
      }
      throw err;
    }
  }
}
