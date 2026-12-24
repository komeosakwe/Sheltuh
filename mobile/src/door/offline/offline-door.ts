import type { CheckInResult, DoorScan } from "~/shared";
import type { OfflineDoorHooks } from "../scan-machine";
import { EventDoorLog } from "./queue";
import type { DoorEntry, DoorStore, ReviewEvent } from "./store";
import { LIVE_QUIET_MS, SyncRunner, type SyncStatus } from "./sync";

function reviewsOf(reviewEvents: ReviewEvent[]): { reviews: Record<string, number>; reviewEvents: ReviewEvent[] } {
  return { reviews: Object.fromEntries(reviewEvents.map((event) => [event.eventId, event.count])), reviewEvents };
}

/** The door's settings on this phone, and how its offline queue stands. */
export interface OfflineDoorSnapshot {
  status: "loading" | "ready" | "error";
  /** Why the Offline door can't be used (SQLite or the keychain failed). */
  error: string | null;
  /** The "Offline door" switch: off by default, and after every wipe. */
  enabled: boolean;
  /** Haptics on results: on by default. */
  vibrate: boolean;
  /** Let-ins waiting to sync, across this account's events. */
  pending: number;
  /** Let-ins that need review, per event. */
  reviews: Record<string, number>;
  /** The same, as a list with when the first was stored (the picker's Needs review section). */
  reviewEvents: ReviewEvent[];
  sync: SyncStatus;
}

const ENABLED = "offline-door";
const VIBRATE = "vibrate";
/** When a 429 said replays may go again (epoch ms), kept across a restart. */
const RATE_LIMIT_UNTIL = "rate-limit-until";
/** The picker's last event list (src/door/cached-door-events.ts). */
export const EVENT_LIST_CACHE = "door-events";
/** Why the Offline door can't be used: the phone's storage or keychain refused (say, before the first unlock). */
export const STORAGE_FAILED = "This phone’s storage couldn’t be opened. Restart the app, and unlock the phone if it’s locked.";
/** How often codes are cut to their last 4 while the door is open (as well as at opening and on coming back). */
export const PRUNE_EVERY_MS = 15 * 60 * 1000;

export interface OfflineDoorOptions {
  store: DoorStore;
  account: string;
  send(eventId: string, scan: DoorScan, signal: AbortSignal): Promise<CheckInResult>;
  /** The account signed in right now (null when none): replays go only while it's `account`. */
  signedInAccount(): string | null;
  now?: () => number;
}

/**
 * The Offline door for the signed-in account (the native app plan §2.1), without React: the settings, each
 * open event's log (src/door/offline/queue.ts), and the sync. src/door/offline/OfflineDoorProvider.tsx binds it
 * to the phone (expo-sqlite, SecureStore, NetInfo, AppState) and to the screens. Once disposed it does nothing
 * more: every await in init and wake checks, and the sync is ended for good.
 */
export class OfflineDoor {
  private snapshot: OfflineDoorSnapshot = {
    status: "loading",
    error: null,
    enabled: false,
    vibrate: true,
    pending: 0,
    reviews: {},
    reviewEvents: [],
    sync: { kind: "idle" },
  };
  private readonly listeners = new Set<() => void>();
  private readonly logs = new Map<string, Promise<EventDoorLog>>();
  private readonly opened = new Map<string, EventDoorLog>();
  private readonly sync: SyncRunner;
  /** Live scan requests out now (a counter: two can overlap at a retry's edge). */
  private liveInFlight = 0;
  private lastLiveAt = -Infinity;
  private disposed = false;
  /** The last count read failed: the next wake reads again (until then the badges may be stale). */
  private countsStale = false;
  private pruneTimer: ReturnType<typeof setInterval> | undefined;
  private readonly now: () => number;

  constructor(private readonly options: OfflineDoorOptions) {
    this.now = options.now ?? Date.now;
    this.sync = new SyncRunner({
      store: options.store,
      account: options.account,
      send: options.send,
      now: this.now,
      canSend: () => !this.disposed && options.signedInAccount() === options.account,
      liveBusy: () => this.liveInFlight > 0 || this.now() - this.lastLiveAt < LIVE_QUIET_MS,
      onSettled: (entry) => this.onSettled(entry),
      onStatus: (sync) => {
        this.patch({ sync });
        if (sync.kind === "waiting" && sync.why === "rate-limited") {
          // Kept across a restart: a 429's wait doesn't end because the app did.
          void options.store.setSetting(RATE_LIMIT_UNTIL, String(sync.until)).catch(() => undefined);
        }
      },
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): OfflineDoorSnapshot => this.snapshot;

  /** The account this door is for. */
  get account(): string {
    return this.options.account;
  }

  /** Claims the phone for this account (wiping another's), prunes, reads the settings, and starts syncing. */
  async init(): Promise<void> {
    const { store, account } = this.options;
    try {
      await store.open();
      if (this.disposed) return;
      await store.claim(account);
      if (this.disposed) return;
      await store.prune();
      if (this.disposed) return;
      const [enabled, vibrate, pending, reviewEvents, waitUntil] = await Promise.all([
        store.getSetting(ENABLED),
        store.getSetting(VIBRATE),
        store.pendingCount(account),
        store.reviewEvents(account),
        store.getSetting(RATE_LIMIT_UNTIL),
      ]);
      if (this.disposed) return;
      this.patch({ status: "ready", error: null, enabled: enabled === "on", vibrate: vibrate !== "off", pending, ...reviewsOf(reviewEvents) });
      this.sync.start();
      const until = Number(waitUntil);
      if (Number.isFinite(until) && until > this.now()) this.sync.waitUntil(until);
      else this.sync.kick();
      this.pruneTimer = setInterval(() => void this.prune(), PRUNE_EVERY_MS);
    } catch {
      if (this.disposed) return;
      // Fixed words: SQLite's and the keychain's own messages aren't for the door.
      this.patch({ status: "error", error: STORAGE_FAILED, enabled: false });
    }
  }

  async setEnabled(on: boolean): Promise<void> {
    await this.options.store.setSetting(ENABLED, on ? "on" : "off");
    this.patch({ enabled: on });
  }

  async setVibrate(on: boolean): Promise<void> {
    this.patch({ vibrate: on });
    await this.options.store.setSetting(VIBRATE, on ? "on" : "off");
  }

  /** The event's log (loaded once per run). */
  openEvent(eventId: string): Promise<EventDoorLog> {
    let log = this.logs.get(eventId);
    if (!log) {
      log = EventDoorLog.open(
        this.options.store,
        this.options.account,
        eventId,
        () => this.snapshot.status === "ready" && this.snapshot.enabled,
        // A review marked: the picker's badges are counted again (a failure leaves them stale until the next wake).
        () => this.recount(),
      );
      log.then(
        (opened) => this.opened.set(eventId, opened),
        () => this.logs.delete(eventId),
      );
      this.logs.set(eventId, log);
    }
    return log;
  }

  /** The scan machine's offline side for `log`: a let-in also counts as waiting and starts the sync. */
  hooksFor(log: EventDoorLog): OfflineDoorHooks {
    return {
      enabled: () => !this.disposed && log.enabled(),
      sighting: (code) => log.sighting(code),
      hasRoom: () => log.hasRoom(),
      enqueue: async (scan, decidedAt) => {
        if (this.disposed) throw new Error("The door has closed.");
        if (!(await log.enqueue(scan, decidedAt))) return false;
        // Saved: it's a let-in now, whatever follows. The sync starts, and the counts are read on their own (a
        // failure there must never report the stored let-in as unsaved).
        if (this.disposed) return true;
        this.sync.kick();
        this.recount();
        return true;
      },
    };
  }

  /** A live scan's request started or ended: replays wait for it (and a moment after). */
  noteLive(inFlight: boolean): void {
    this.liveInFlight = Math.max(0, this.liveInFlight + (inFlight ? 1 : -1));
    this.lastLiveAt = this.now();
  }

  /** A live scan got a 429: replays wait as long as Sheltüh asked. */
  noteRateLimited(retryAfterMs: number): void {
    if (this.disposed || this.snapshot.status !== "ready") return;
    this.sync.waitUntil(this.now() + retryAfterMs);
  }

  /**
   * Back online, or the app came to the front: sync and prune, and read the counts again if the last read failed. A
   * 401 pause is tried once more.
   */
  wake(): void {
    if (this.disposed || this.snapshot.status !== "ready") return;
    if (this.countsStale) this.recount();
    void this.prune();
    this.sync.resume();
    this.sync.kick();
  }

  /** Cuts codes settled over 24 hours ago to their last 4, and has every open log read its rows again. */
  async prune(): Promise<void> {
    if (this.disposed || this.snapshot.status !== "ready") return;
    try {
      await this.options.store.prune();
      for (const log of this.opened.values()) {
        if (this.disposed) return;
        await log.reload();
      }
    } catch {
      // The next prune (in 15 minutes, on coming back, or at opening) tries again; the rows stay encrypted.
    }
  }

  /**
   * Let-ins that would be lost by signing out now: a plain count, so it's asked whatever the door's state. It
   * rejects when the store can't be read (the sign-out then warns that some may not have synced).
   */
  unsyncedCount(): Promise<number> {
    return this.options.store.pendingCount(this.options.account);
  }

  /** Let-ins that need review, per event (the picker's badges). */
  reviewCounts(): Record<string, number> {
    return this.snapshot.reviews;
  }

  /** The picker's last event list, sealed for this account (wiped with everything else). */
  saveCached(name: string, value: string): Promise<void> {
    return this.options.store.setCached(this.options.account, name, value);
  }

  readCached(name: string): Promise<{ value: string; savedAt: number } | null> {
    return this.options.store.getCached(this.options.account, name);
  }

  /** Sign-out: stops syncing and deletes everything on the phone, the key included. */
  async wipe(): Promise<void> {
    this.sync.dispose();
    clearInterval(this.pruneTimer);
    this.logs.clear();
    this.opened.clear();
    await this.options.store.wipe();
    this.patch({ enabled: false, vibrate: true, pending: 0, reviews: {}, reviewEvents: [] });
  }

  /** The door's screens closed, or the account changed: nothing more happens on this one. */
  dispose(): void {
    this.disposed = true;
    clearInterval(this.pruneTimer);
    this.sync.dispose();
  }

  private async refreshCounts(): Promise<void> {
    const { store, account } = this.options;
    const [pending, reviewEvents] = await Promise.all([store.pendingCount(account), store.reviewEvents(account)]);
    if (!this.disposed) this.patch({ pending, ...reviewsOf(reviewEvents) });
  }

  /** The counts read again in the background; a failure is remembered so the next wake retries it. */
  private recount(): void {
    void this.refreshCounts().then(
      () => {
        this.countsStale = false;
      },
      () => {
        this.countsStale = true;
      },
    );
  }

  private onSettled(entry: DoorEntry): void {
    this.opened.get(entry.eventId)?.settled(entry);
    // Only the counts on screen: the rows themselves are stored already.
    this.recount();
  }

  private patch(next: Partial<OfflineDoorSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.listeners) listener();
  }
}
