import { DOOR_TIMING, toneOf as webToneOf, type DoorResult, type DoorScan, type DoorTone, type UnverifiedReason } from "~/shared";

/** How this phone met a code before (the Offline door's guard, src/door/offline/guard.ts). */
export interface Sighting {
  /** `admitted`/`refused`: the server's answer here; `queued`: let in offline by staff. */
  how: "admitted" | "queued" | "refused";
  /** When (epoch ms). */
  at: number;
  /** A queued let-in Sheltüh hasn't checked yet. */
  pending: boolean;
}

/** Why the Offline door can't take a let-in right now. */
export type OfflineProblem = "full" | "save-failed";

/** The web's reasons, and the app's own: the sign-in expired and couldn't be renewed (scan-errors.ts). */
export type AppUnverifiedReason = UnverifiedReason | "sign-in-expired";

/**
 * What the result panel shows: the web's three (lib/check-in/door-outcome.ts) plus the Offline door's
 * (the native app plan §2.1, staff override). None of the offline ones is ever green: "Let in" only comes from
 * the server.
 */
export type AppDoorResult =
  | Exclude<DoorResult, { kind: "unverified" }>
  | { kind: "unverified"; scan: DoorScan; reason: AppUnverifiedReason }
  /** Sheltüh couldn't be reached and the Offline door is on: staff decide, amber. */
  | { kind: "offline"; scan: DoorScan; reason: AppUnverifiedReason; problem: OfflineProblem | null }
  /** This phone already admitted, let in offline, or refused this code: refused here, with no override. */
  | { kind: "seen-here"; scan: DoorScan; sighting: Sighting }
  /** Staff let them in offline: queued for Sheltüh to check when the phone is back online. */
  | { kind: "queued"; scan: DoorScan };

export function toneOf(result: AppDoorResult): DoorTone {
  switch (result.kind) {
    case "offline":
    case "unverified":
    case "queued":
      return "hold";
    case "seen-here":
      return "refuse";
    default:
      return webToneOf(result);
  }
}

/** New camera scans are ignored this long after the result appears (Infinity: until it's resolved). */
export function minimumHold(result: AppDoorResult): number {
  if (result.kind === "queued") return DOOR_TIMING.admitHoldMs;
  const tone = toneOf(result);
  return tone === "admit" ? DOOR_TIMING.admitHoldMs : tone === "refuse" ? DOOR_TIMING.refuseHoldMs : Infinity;
}

/** When the panel goes back to the viewfinder by itself (null: it stays until resolved). */
export function returnAfter(result: AppDoorResult): number | null {
  if (result.kind === "queued") return DOOR_TIMING.admitReturnMs;
  const tone = toneOf(result);
  return tone === "admit" ? DOOR_TIMING.admitReturnMs : tone === "refuse" ? DOOR_TIMING.refuseReturnMs : null;
}

/** The scan a typed code retries (same request id) while its panel shows: any result that wasn't a server answer. */
export function unresolvedScanOf(result: AppDoorResult): DoorScan | null {
  return result.kind === "unverified" || result.kind === "offline" || result.kind === "seen-here" ? result.scan : null;
}
