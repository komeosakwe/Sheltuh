import type { CheckInResult, DoorScan } from "~/shared";
import type { OfflineDoorHooks } from "../scan-machine";
import { EventDoorLog } from "./queue";
import type { DoorEntry, DoorStore } from "./store";
import { LIVE_QUIET_MS, SyncRunner, type SyncStatus } from "./sync";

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
  sync: SyncStatus;
}

const ENABLED = "offline-door";
/** Why the Offline door can't be used: the phone's storage or keychain refused (say, before the first unlock). */
export const STORAGE_FAILED = "This phone’s storage couldn’t be opened. Restart the app, and unlock the phone if it’s locked.";
const VIBRATE = "vibrate";

/**
 * The Offline door for the signed-in account (the native app plan §2.1), without React: the settings, each
 * open event's log (src/door/offline/queue.ts), and the sync. src/door/offline/OfflineDoorProvider.tsx binds it
 * to the phone (expo-sqlite, SecureStore, NetInfo, AppState) and to the screens.
 */
export class OfflineDoor {
  private snapshot: OfflineDoorSnapshot = { status: "loading", error: null, enabled: false, vibrate: true, pending: 0, sync: { kind: "idle" } };
  private readonly listeners = new Set<() => void>();
  private readonly logs = new Map<string, Promise<EventDoorLog>>();
  private readonly opened = new Map<string, EventDoorLog>();
  private readonly sync: SyncRunner;
  private liveInFlight = false;
  private lastLiveAt = -Infinity;
  private readonly now: () => number;

  constructor(
    private readonly options: {
      store: DoorStore;
      account: string;
      send(eventId: string, scan: DoorScan, signal: AbortSignal): Promise<CheckInResult>;
      now?: () => number;
    },
  ) {
    this.now = options.now ?? Date.now;
    this.sync = new SyncRunner({
      store: options.store,
      account: options.account,
      send: options.send,
      now: this.now,
      liveBusy: () => this.liveInFlight || this.now() - this.lastLiveAt < LIVE_QUIET_MS,
      onSettled: (entry) => this.onSettled(entry),
      onStatus: (sync) => this.patch({ sync }),
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): OfflineDoorSnapshot => this.snapshot;

  /** Claims the phone for this account (wiping another's), prunes, reads the settings, and starts syncing. */
  async init(): Promise<void> {
    const { store, account } = this.options;
    try {
      await store.open();
      await store.claim(account);
      await store.prune();
      const [enabled, vibrate, pending] = await Promise.all([store.getSetting(ENABLED), store.getSetting(VIBRATE), store.pendingCount(account)]);
      this.patch({ status: "ready", error: null, enabled: enabled === "on", vibrate: vibrate !== "off", pending });
      this.sync.start();
      this.sync.kick();
    } catch {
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
      log = EventDoorLog.open(this.options.store, this.options.account, eventId, () => this.snapshot.status === "ready" && this.snapshot.enabled);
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
      enabled: () => log.enabled(),
      sighting: (code) => log.sighting(code),
      hasRoom: () => log.hasRoom(),
      enqueue: async (scan, decidedAt) => {
        if (!(await log.enqueue(scan, decidedAt))) return false;
        await this.refreshPending();
        this.sync.kick();
        return true;
      },
    };
  }

  /** A live scan's request started or ended: replays wait for it (and a moment after). */
  noteLive(inFlight: boolean): void {
    this.liveInFlight = inFlight;
    this.lastLiveAt = this.now();
  }

  /** Back online, or the app came to the front: sync (and prune). A 401 pause is tried once more. */
  wake(): void {
    if (this.snapshot.status !== "ready") return;
    void this.options.store.prune().catch(() => undefined);
    this.sync.resume();
    this.sync.kick();
  }

  /** Let-ins that would be lost by signing out now. */
  async unsyncedCount(): Promise<number> {
    if (this.snapshot.status !== "ready") return 0;
    return this.options.store.pendingCount(this.options.account);
  }

  /** Sign-out: stops syncing and deletes everything on the phone, the key included. */
  async wipe(): Promise<void> {
    this.sync.stop();
    this.logs.clear();
    this.opened.clear();
    await this.options.store.wipe();
    this.patch({ enabled: false, vibrate: true, pending: 0 });
  }

  /** The door's screens closed: no more syncing until init() again. */
  dispose(): void {
    this.sync.stop();
  }

  private async refreshPending(): Promise<void> {
    this.patch({ pending: await this.options.store.pendingCount(this.options.account) });
  }

  private onSettled(entry: DoorEntry): void {
    this.opened.get(entry.eventId)?.settled(entry);
    void this.refreshPending().catch(() => undefined);
  }

  private patch(next: Partial<OfflineDoorSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.listeners) listener();
  }
}
