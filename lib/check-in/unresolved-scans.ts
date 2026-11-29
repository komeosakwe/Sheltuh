/**
 * The door scanner's unresolved scans (docs/design/check-in.md §5.A4), shared by the web's useDoorScan and the
 * native app (mobile/shared-modules.json), so it imports types only (tests/shared-with-mobile.test.ts).
 */
import type { DoorScan } from "./door-outcome";

/**
 * Codes whose last scan wasn't verified (an error, a timeout, an answer this
 * client doesn't know), with that scan's request id. The server may have
 * processed it, so scanning or typing the same code again within
 * `DOOR_TIMING.unresolvedReuseMs` resends the same id: the server replays its
 * original answer (a lost "admitted" shows as Let in) instead of treating it
 * as a second scan, which would wrongly say "Already checked in" to a guest
 * it let in. A definite answer for the code clears it.
 *
 * `newRequestId` makes a fresh uuid: the browser's `crypto.randomUUID` by
 * default; the app passes expo-crypto's (Hermes has no `crypto.randomUUID`).
 */
export class UnresolvedScans {
  private scans = new Map<string, { requestId: string; at: number }>();

  constructor(
    private readonly windowMs: number,
    private readonly newRequestId: () => string = () => crypto.randomUUID(),
  ) {}

  /** `scan` ended without a definite answer at `now`. */
  remember(scan: DoorScan, now: number): void {
    this.scans.set(scan.code, { requestId: scan.requestId, at: now });
    for (const [code, entry] of this.scans) if (now - entry.at >= this.windowMs) this.scans.delete(code);
  }

  /** `code` got a definite answer. */
  resolve(code: string): void {
    this.scans.delete(code);
  }

  /** A scan of `code` at `now`: its unresolved request id when there is one, else a new one. */
  scanFor(code: string, now: number): DoorScan {
    const entry = this.scans.get(code);
    if (entry && now - entry.at < this.windowMs) return { code, requestId: entry.requestId };
    return { code, requestId: this.newRequestId() };
  }
}
