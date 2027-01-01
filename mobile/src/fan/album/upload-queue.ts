import { ApiError } from "~/api/client";
import { EVENT_ALBUM_MAX_UPLOAD_BYTES, type EventAlbumAddInput, type EventAlbumUpload, type EventAlbumUploadInput, type EventPhoto } from "~/shared";
import { addedText, addingSaid, FINAL_UPLOAD_ERRORS, failedText, uploadErrorKind, type UploadErrorKind } from "./album-words";

/** A photo picked to add: the phone's file, its size if the picker knew it, and the caption typed for it. */
export interface PickedPhoto {
  uri: string;
  width: number;
  height: number;
  caption: string;
}

export type UploadStatus = "waiting" | "working" | "done" | "failed";

export interface UploadItem extends PickedPhoto {
  key: string;
  status: UploadStatus;
  /** Why it failed, for Details. */
  error?: UploadErrorKind;
  /** Bytes of the shrunk file sent so far, and its size (0 until it's shrunk). */
  sent: number;
  total: number;
}

export interface UploadSnapshot {
  items: readonly UploadItem[];
  /** The app went to the background: uploads wait until it's back. */
  paused: boolean;
}

/** The steps, as the queue uses them (upload-steps.ts on a phone; stand-ins in tests). */
export interface UploadSteps {
  /** Shrinks the photo to the album's size and writes it again as a JPEG: the new file and its size in bytes. */
  prepare: (photo: PickedPhoto) => Promise<{ uri: string; size: number }>;
  create: (input: EventAlbumUploadInput) => Promise<EventAlbumUpload>;
  /** PUTs the file to the signed address, reporting bytes sent. Rejects with ApiError(status) for an HTTP failure. */
  put: (upload: EventAlbumUpload, uri: string, onProgress: (sent: number) => void, signal: AbortSignal) => Promise<void>;
  add: (input: EventAlbumAddInput) => Promise<EventPhoto>;
  /** The shrunk copy isn't needed any more. */
  discard: (uri: string) => void;
  /** How long to wait before claiming again after 409 `upload_not_received`. */
  wait?: (ms: number) => Promise<void>;
}

/** At most this many photos upload at once (§5.10). */
const AT_ONCE = 2;
/** An upload address this close to running out is asked for again first. */
const EXPIRY_MARGIN_MS = 30_000;

class Cancelled extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "AbortError";
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The photos being added to one event's album (docs/design/event-chat.md §5.10): each shrunk on the phone, then an upload
 * address asked for, the file PUT straight to storage, and the upload claimed, two at a time. It lives beside the album
 * screen, not in it, so leaving the album keeps them going while the app is in front; `pause` (the app in the
 * background) stops what's under way, and `resume` starts it again. An upload address that ran out, a claim made before
 * the file had landed, and one that had gone (410) are each tried again once without a word. Each photo that fails says
 * why; those that can be mended can be tried again, alone or together. `announce` says the start and the end, once.
 */
export class UploadQueue {
  private snap: UploadSnapshot = { items: [], paused: false };
  private listeners = new Set<() => void>();
  private running = new Map<string, AbortController>();
  private prepared = new Map<string, { uri: string; size: number }>();
  private nextKey = 0;
  private said = false;

  constructor(
    private steps: UploadSteps,
    private readonly onAdded: (photo: EventPhoto) => void,
    private readonly announce: (text: string) => void,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): UploadSnapshot => this.snap;

  /** The steps for a client that changed (a fresh session). */
  useSteps(steps: UploadSteps): void {
    this.steps = steps;
  }

  private set(next: Partial<UploadSnapshot>) {
    this.snap = { ...this.snap, ...next };
    for (const listener of this.listeners) listener();
  }

  private update(key: string, change: Partial<UploadItem>) {
    this.set({ items: this.snap.items.map((item) => (item.key === key ? { ...item, ...change } : item)) });
  }

  /** Nothing left to do (all done or failed). */
  get settled(): boolean {
    return this.snap.items.every((item) => item.status === "done" || item.status === "failed");
  }

  /** Adds photos to the batch (a finished batch is cleared first) and starts them. */
  start(photos: readonly PickedPhoto[]): void {
    if (photos.length === 0) return;
    const keep = this.settled ? [] : this.snap.items;
    if (this.settled) this.clearPrepared();
    const added = photos.map((photo) => ({ ...photo, key: `u${++this.nextKey}`, status: "waiting" as const, sent: 0, total: 0 }));
    this.said = false;
    this.set({ items: [...keep, ...added] });
    this.announce(addingSaid(keep.length + added.length));
    this.pump();
  }

  /** Stops the rest (§5.10 Cancel): what's under way and waiting goes; finished ones stay. */
  cancel(): void {
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
    const items = this.snap.items.filter((item) => item.status === "done" || item.status === "failed");
    for (const [key, file] of this.prepared) {
      if (!items.some((item) => item.key === key)) {
        this.steps.discard(file.uri);
        this.prepared.delete(key);
      }
    }
    this.set({ items });
    this.finish();
  }

  /** Tries the failed ones again (only `key`, when given), except those trying won't mend. */
  retry(key?: string): void {
    let any = false;
    const items = this.snap.items.map((item) => {
      if (item.status !== "failed" || (key && item.key !== key) || (item.error && FINAL_UPLOAD_ERRORS.has(item.error))) return item;
      any = true;
      const { error: _error, ...rest } = item;
      return { ...rest, status: "waiting" as const, sent: 0 };
    });
    if (!any) return;
    this.said = false;
    this.set({ items });
    this.pump();
  }

  /** The tray is folded away: a finished batch is forgotten. */
  dismiss(): void {
    if (!this.settled) return;
    this.clearPrepared();
    this.set({ items: [] });
  }

  /** The app went to the background: what's under way stops, to start again on resume. */
  pause(): void {
    if (this.snap.paused) return;
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
    this.set({ paused: true, items: this.snap.items.map((item) => (item.status === "working" ? { ...item, status: "waiting" as const, sent: 0 } : item)) });
  }

  resume(): void {
    if (!this.snap.paused) return;
    this.set({ paused: false });
    this.pump();
  }

  private clearPrepared() {
    for (const file of this.prepared.values()) this.steps.discard(file.uri);
    this.prepared.clear();
  }

  private pump() {
    if (this.snap.paused) return;
    for (const item of this.snap.items) {
      if (this.running.size >= AT_ONCE) break;
      if (item.status !== "waiting" || this.running.has(item.key)) continue;
      const controller = new AbortController();
      this.running.set(item.key, controller);
      this.update(item.key, { status: "working" });
      void this.run(item, controller.signal).then(
        (photo) => {
          if (this.running.get(item.key) !== controller) return;
          this.running.delete(item.key);
          const file = this.prepared.get(item.key);
          if (file) this.steps.discard(file.uri);
          this.prepared.delete(item.key);
          const current = this.snap.items.find((shown) => shown.key === item.key);
          this.update(item.key, { status: "done", sent: current?.total ?? 0 });
          this.onAdded(photo);
          this.pump();
          this.finish();
        },
        (error: unknown) => {
          if (this.running.get(item.key) !== controller) return;
          this.running.delete(item.key);
          if (error instanceof Cancelled || controller.signal.aborted) return;
          const kind = error instanceof TooLarge ? "tooLarge" : uploadErrorKind(error);
          this.update(item.key, { status: "failed", error: kind });
          this.pump();
          this.finish();
        },
      );
    }
  }

  /** Once everything has settled: "7 photos added." or "2 couldn't be added." said once. */
  private finish() {
    if (!this.settled || this.said || this.snap.items.length === 0) return;
    this.said = true;
    const failed = this.snap.items.filter((item) => item.status === "failed").length;
    const done = this.snap.items.length - failed;
    this.announce(failed > 0 ? failedText(failed) : `${addedText(done)}.`);
  }

  private async run(item: UploadItem, signal: AbortSignal): Promise<EventPhoto> {
    const check = () => {
      if (signal.aborted) throw new Cancelled();
    };
    let file = this.prepared.get(item.key);
    if (!file) {
      file = await this.steps.prepare(item);
      check();
      this.prepared.set(item.key, file);
    }
    if (file.size > EVENT_ALBUM_MAX_UPLOAD_BYTES) throw new TooLarge();
    this.update(item.key, { total: file.size, sent: 0 });
    const caption = item.caption.trim();
    const claimOnce = (uploadId: string) => this.steps.add({ uploadId, ...(caption ? { caption } : {}) });
    // Claimed before storage had the file (409 `upload_not_received`): once more, a moment later.
    const claim = async (uploadId: string) => {
      try {
        return await claimOnce(uploadId);
      } catch (error) {
        check();
        if (!(error instanceof ApiError && error.status === 409 && error.body?.code === "upload_not_received")) throw error;
        await (this.steps.wait ?? sleep)(1_500);
        check();
        return await claimOnce(uploadId);
      }
    };

    for (let attempt = 0; ; attempt += 1) {
      let upload = await this.steps.create({ contentType: "image/jpeg", sizeBytes: file.size });
      check();
      if (Date.parse(upload.expiresAt) - Date.now() < EXPIRY_MARGIN_MS) {
        upload = await this.steps.create({ contentType: "image/jpeg", sizeBytes: file.size });
        check();
      }
      try {
        await this.steps.put(upload, file.uri, (sent) => this.update(item.key, { sent: Math.min(sent, file?.size ?? sent) }), signal);
      } catch (error) {
        check();
        // Storage refused the address (it ran out while waiting): a fresh one, once.
        if (attempt === 0 && error instanceof ApiError && (error.status === 403 || error.status === 400)) continue;
        throw error;
      }
      check();
      try {
        return await claim(upload.uploadId);
      } catch (error) {
        check();
        // The upload had gone (expired, or used): start this photo again, once.
        if (attempt === 0 && error instanceof ApiError && error.status === 410) continue;
        throw error;
      }
    }
  }
}

class TooLarge extends Error {}


// One queue per event, kept while the app runs: the album screen shows it whenever it's open.
const queues = new Map<string, UploadQueue>();

/** The event's upload queue (made with `steps`, which a later call refreshes). */
export function uploadQueueFor(eventId: string, make: () => { steps: UploadSteps; onAdded: (photo: EventPhoto) => void; announce: (text: string) => void }): UploadQueue {
  const made = make();
  const kept = queues.get(eventId);
  if (kept) {
    kept.useSteps(made.steps);
    return kept;
  }
  const queue = new UploadQueue(made.steps, made.onAdded, made.announce);
  queues.set(eventId, queue);
  return queue;
}

/** Every queue with work under way (the app going to the background pauses them all). */
export function allUploadQueues(): UploadQueue[] {
  return [...queues.values()];
}

/** For tests: forget every queue. */
export function forgetUploadQueues(): void {
  for (const queue of queues.values()) queue.cancel();
  queues.clear();
}
