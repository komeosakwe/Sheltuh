import type { Sighting } from "../door-result";
import type { DoorEntry } from "./store";

/**
 * The Offline door's per-event, per-account guard (the native app plan §2.1.2), in memory for the open door:
 * which codes this phone has already admitted (the server's answer here), let in offline, or had definitely
 * refused. Built from the event's stored rows (src/door/offline/store.ts) for one account, and kept in step as
 * rows are added, synced, pruned or undone. A row whose code was cut to its last four characters no longer
 * matches anything.
 *
 * Offline, a code it knows is refused with no override ("Scanned on this device at 8:42 pm"); and a let-in that
 * hasn't synced is refused even online, before any request (src/door/scan-machine.ts).
 */
export class DoorGuard {
  private readonly byCode = new Map<string, Map<number, DoorEntry>>();
  private readonly codeOf = new Map<number, string>();

  constructor(entries: DoorEntry[] = []) {
    for (const entry of entries) this.put(entry);
  }

  /** Adds a row, or replaces it after a change (a sync, a prune). */
  put(entry: DoorEntry): void {
    this.remove(entry.id);
    const code = entry.payload.code;
    if (!code) return;
    const rows = this.byCode.get(code) ?? new Map<number, DoorEntry>();
    rows.set(entry.id, entry);
    this.byCode.set(code, rows);
    this.codeOf.set(entry.id, code);
  }

  remove(id: number): void {
    const code = this.codeOf.get(id);
    if (code === undefined) return;
    this.codeOf.delete(id);
    const rows = this.byCode.get(code);
    rows?.delete(id);
    if (rows?.size === 0) this.byCode.delete(code);
  }

  /** How this phone met `code`: an unsynced let-in first, else the latest time. */
  sighting(code: string): Sighting | null {
    const rows = this.byCode.get(code);
    if (!rows) return null;
    let best: DoorEntry | null = null;
    for (const entry of rows.values()) {
      const pending = entry.kind === "queued" && entry.state === "pending";
      if (pending) return { how: "queued", at: entry.payload.at, pending: true };
      if (!best || entry.payload.at > best.payload.at) best = entry;
    }
    return best ? { how: best.kind, at: best.payload.at, pending: false } : null;
  }

  /** The rows for `code` (to replace an older answer with a newer one). */
  rowsFor(code: string): DoorEntry[] {
    return [...(this.byCode.get(code)?.values() ?? [])];
  }

  /** The rows recording the admission `checkInId` (an undo forgets them). */
  rowsForAdmission(checkInId: string): DoorEntry[] {
    const out: DoorEntry[] = [];
    for (const rows of this.byCode.values()) for (const entry of rows.values()) if (entry.payload.checkInId === checkInId) out.push(entry);
    return out;
  }
}
