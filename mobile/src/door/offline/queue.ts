import { isKnownOutcome, type CheckInResult, type DoorScan } from "~/shared";
import type { OfflineDoorHooks } from "../scan-machine";
import { DoorGuard } from "./guard";
import { DOOR_STORE_CAP, last4Of, type DoorEntry, type DoorStore } from "./store";

/** States that hold a row in the store for good (until synced, or reviewed): what fills the 2,000. */
const KEPT = new Set(["pending", "review", "failed"]);

/**
 * One event's Offline door on this phone, for one account (the native app plan §2.1): the guard, the queue of
 * let-ins, and what needs review. It's the scan machine's `offline` side (OfflineDoorHooks).
 *
 * - `enqueue`: a let-in is `{eventId, code, requestId (the not-verified scan's), decidedAt}`, stored pending.
 * - `recordAnswer`: while the switch is on, the server's admissions and definite refusals here go into the guard
 *   (and the store, so they outlive an app restart). Nothing is recorded with the switch off.
 * - `forgetAdmission`: an undo of an admission this phone recorded takes it out of the guard.
 * - `settled`: the sync's answer for one of this event's let-ins (src/door/offline/sync.ts).
 */
export class EventDoorLog implements OfflineDoorHooks {
  private guard: DoorGuard;
  private readonly rows = new Map<number, DoorEntry>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  /** The answer being saved: the next waits for it, so it sees (and replaces) that one's row. */
  private answers: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly store: DoorStore,
    private readonly account: string,
    readonly eventId: string,
    private readonly switchedOn: () => boolean,
    entries: DoorEntry[],
    /** The account's counts may have changed (a review marked): the picker's badges are read again. */
    private readonly onCountsChanged: () => void = () => undefined,
  ) {
    for (const entry of entries) this.rows.set(entry.id, entry);
    this.guard = new DoorGuard(entries);
  }

  static async open(
    store: DoorStore,
    account: string,
    eventId: string,
    switchedOn: () => boolean,
    onCountsChanged?: () => void,
  ): Promise<EventDoorLog> {
    return new EventDoorLog(store, account, eventId, switchedOn, await store.entries(account, eventId), onCountsChanged);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Changes whenever a row does (for useSyncExternalStore). */
  getVersion = (): number => this.version;

  enabled(): boolean {
    return this.switchedOn();
  }

  sighting(code: string) {
    return this.guard.sighting(code);
  }

  hasRoom(): boolean {
    let kept = 0;
    for (const entry of this.rows.values()) if (KEPT.has(entry.state)) kept += 1;
    return kept < DOOR_STORE_CAP;
  }

  /** False when the event already holds 2,000 rows nobody may drop (nothing is stored then). */
  async enqueue(scan: DoorScan, decidedAt: number): Promise<boolean> {
    const { entry, evicted } = await this.store.insert(this.account, this.eventId, {
      kind: "queued",
      state: "pending",
      payload: { code: scan.code, last4: last4Of(scan.code), requestId: scan.requestId, at: decidedAt },
    });
    if (!entry) return false;
    // Rows that made room under the cap leave the guard too.
    for (const id of evicted) this.drop(id);
    this.put(entry);
    return true;
  }

  recordAnswer(scan: DoorScan, result: CheckInResult, at: number): Promise<void> {
    if (!this.switchedOn() || !isKnownOutcome(result)) return Promise.resolve();
    // One at a time, in the order answered: two saved at once would both miss the other's row, leaving two answers.
    const saving = this.answers.then(() => this.saveAnswer(scan, result, at));
    // The next answer is saved whatever this one did; this one's failure is its own caller's.
    this.answers = saving.catch(() => undefined);
    return saving;
  }

  private async saveAnswer(scan: DoorScan, result: CheckInResult, at: number): Promise<void> {
    const kind = result.outcome === "admitted" ? "admitted" : "refused";
    // One answer per code is enough for the guard: the newest replaces older ones (never a let-in's own row), in one
    // transaction, so a failed save leaves the older answer in place (and the guard still refusing the code).
    const replaces = this.guard
      .rowsFor(scan.code)
      .filter((old) => old.kind !== "queued")
      .map((old) => old.id);
    const { entry, evicted } = await this.store.insert(this.account, this.eventId, {
      kind,
      state: "done",
      payload: {
        code: scan.code,
        last4: last4Of(scan.code),
        requestId: null,
        at,
        // The admission an undo reverses: this one (admitted), or the ticket's current one (already checked in), so
        // undoing it from either panel takes the code out of the guard.
        ...(result.checkInId && (result.outcome === "admitted" || result.outcome === "already_checked_in") ? { checkInId: result.checkInId } : {}),
        ...(result.ticket ? { ticketTypeName: result.ticket.ticketTypeName } : {}),
      },
    }, replaces);
    if (!entry) return;
    for (const id of [...replaces, ...evicted]) this.drop(id);
    this.put(entry);
  }

  forgetAdmission(checkInId: string): Promise<void> {
    // After any answer still being saved, so that answer's row is in the guard to be removed (not saved back after).
    const forgetting = this.answers.then(() => this.removeAdmission(checkInId));
    this.answers = forgetting.catch(() => undefined);
    return forgetting;
  }

  private async removeAdmission(checkInId: string): Promise<void> {
    for (const entry of this.guard.rowsForAdmission(checkInId)) {
      if (entry.kind === "queued" && entry.state !== "synced") continue;
      await this.store.remove(entry.id);
      this.drop(entry.id);
    }
  }

  /** Reads the event's rows again (after a prune cut codes to their last 4, the guard forgets them). */
  async reload(): Promise<void> {
    const entries = await this.store.entries(this.account, this.eventId);
    this.rows.clear();
    for (const entry of entries) this.rows.set(entry.id, entry);
    this.guard = new DoorGuard(entries);
    this.changed();
  }

  /** A row of this event changed elsewhere (the sync). */
  settled(entry: DoorEntry): void {
    if (entry.eventId === this.eventId) this.put(entry);
  }

  /** Let-ins Sheltüh refused or couldn't take at sync, oldest first, until marked reviewed. */
  needsReview(): DoorEntry[] {
    return [...this.rows.values()].filter((e) => e.kind === "queued" && (e.state === "review" || e.state === "failed"));
  }

  /** Let-ins waiting to sync. */
  pending(): number {
    let n = 0;
    for (const entry of this.rows.values()) if (entry.kind === "queued" && entry.state === "pending") n += 1;
    return n;
  }

  async markReviewed(id: number): Promise<void> {
    const entry = this.rows.get(id);
    if (!entry || (entry.state !== "review" && entry.state !== "failed")) return;
    // What was stored: a row past its 24 hours keeps only the last 4 (never its code back).
    this.put(await this.store.update(this.account, { ...entry, state: "reviewed" }));
    this.onCountsChanged();
  }

  private put(entry: DoorEntry): void {
    this.rows.set(entry.id, entry);
    this.guard.put(entry);
    this.changed();
  }

  private drop(id: number): void {
    this.rows.delete(id);
    this.guard.remove(id);
    this.changed();
  }

  private changed(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}
