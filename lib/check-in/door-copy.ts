/**
 * The door scanner's results and words (docs/design/check-in.md §5.A4,
 * §5.A8, §5.A9), kept apart from the components so the exact strings are
 * tested in one place. The words themselves are in door-words.ts (shared with
 * the native app); this file adds reading the web's thrown errors, which
 * needs the web's API client.
 */
import { ApiError } from "@/lib/api/client";
import type { UnverifiedReason } from "./door-outcome";

// The answer's meaning and the words (both shared with the native app) are re-exported for the door's callers.
export { isKnownOutcome, toneOf, type DoorResult, type DoorScan, type DoorTone, type UnverifiedReason } from "./door-outcome";
export {
  canRetry,
  checkedInPercent,
  formatCheckedInAt,
  ownScanNote,
  recentRow,
  relativeAgo,
  resultAnnouncement,
  undoAbout,
  UNKNOWN_OUTCOME_DETAIL,
  UNVERIFIED_DETAIL,
  UNVERIFIED_SPOKEN,
  type UndoTarget,
} from "./door-words";

/**
 * A thrown check-in error, read for the Not-verified panel. Aborts and
 * timeouts (and anything unexpected) count as "couldn't reach Sheltüh".
 */
export function unverifiedReason(error: unknown): UnverifiedReason {
  if (!(error instanceof ApiError) || error.status === 0) return "network";
  if (error.status === 429) return "rate-limited";
  if (error.status === 401) return "signed-out";
  if (error.status === 403 || error.status === 404) return "no-access";
  if (error.status === 400 || error.status === 413) return "unsendable";
  return "server";
}
