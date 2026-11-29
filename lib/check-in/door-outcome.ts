/**
 * What a door scan's answer means (docs/design/check-in.md §5.A4): let in, don't let in, or not verified.
 * Shared by the web's door scanner and the native app (mobile/shared-modules.json), so it imports types only:
 * nothing from React, Next, Node or the web's API client (tests/shared-with-mobile.test.ts).
 */
import type { CheckInResult } from "@/lib/api/types";

/** One scan: the canonical code and its request id (reused by its retries). */
export interface DoorScan {
  code: string;
  requestId: string;
}

/** Why a scan couldn't be verified (nothing was marked). */
export type UnverifiedReason = "network" | "rate-limited" | "server" | "signed-out" | "no-access" | "unsendable";

/** What the result panel shows. */
export type DoorResult =
  /** The server answered. `ownAgoMs`: this device admitted this code that long ago (within the last minute). */
  | { kind: "server"; scan: DoorScan; result: CheckInResult; ownAgoMs: number | null }
  /** A QR code that isn't a Sheltüh ticket: shown locally, never sent. */
  | { kind: "foreign" }
  | { kind: "unverified"; scan: DoorScan; reason: UnverifiedReason };

/** Let in, don't let in, or not verified: the panel's treatment, sound and vibration. */
export type DoorTone = "admit" | "refuse" | "hold";

/** The outcomes this client knows how to show. */
const KNOWN_OUTCOMES: ReadonlySet<string> = new Set<CheckInResult["outcome"]>([
  "admitted",
  "already_checked_in",
  "not_admissible",
  "other_event",
  "invalid",
  "transferred",
]);

/**
 * Whether the server's answer is one this client understands. An outcome it
 * doesn't know (a newer server, a bad response) fails closed: Not verified,
 * never let in and never a definite refusal.
 */
export function isKnownOutcome(result: CheckInResult): boolean {
  return KNOWN_OUTCOMES.has(result.outcome);
}

export function toneOf(result: DoorResult): DoorTone {
  if (result.kind === "unverified") return "hold";
  if (result.kind === "server" && !isKnownOutcome(result.result)) return "hold";
  if (result.kind === "server" && result.result.outcome === "admitted") return "admit";
  return "refuse";
}
