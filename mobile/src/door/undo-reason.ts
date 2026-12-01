import { ApiError } from "~/api/client";
import type { MAX_UNDO_REASON_LENGTH as WebMax, MIN_UNDO_REASON_LENGTH as WebMin } from "~/shared";

/**
 * An undo reason's bounds, in characters (code points) after trimming, as lib/api/types.ts (the API's own). That
 * file is types-only for the app, so the values are copied here; their types are the web's literal types, so the
 * app stops compiling the moment the web's change.
 */
export const MIN_UNDO_REASON_LENGTH: typeof WebMin = 3;
export const MAX_UNDO_REASON_LENGTH: typeof WebMax = 200;

/**
 * Characters as the server counts them: after its NFC normalisation (lib/server/message-input.ts), in code points,
 * so an emoji is one, not two UTF-16 units, and "e" plus a combining accent is one "é".
 */
export function reasonLength(reason: string): number {
  return Array.from(reason.normalize("NFC")).length;
}

/** The reason's problem before sending, or null when the server would take its length. */
export function reasonError(reason: string): string | null {
  const length = reasonLength(reason.trim());
  if (length < MIN_UNDO_REASON_LENGTH) return `Give a reason of at least ${MIN_UNDO_REASON_LENGTH} characters.`;
  if (length > MAX_UNDO_REASON_LENGTH) return `Keep the reason to ${MAX_UNDO_REASON_LENGTH} characters or fewer.`;
  return null;
}

/** What the door made of an undo request, for the sheet. */
export type UndoOutcome = { ok: true } | { ok: false; fieldError: string } | { ok: false; notice: string; signIn?: boolean };

/** An undo's thrown error, read for the sheet (the web's undoErrorOutcome, docs/design/check-in.md §5.A10). */
export function undoErrorOutcome(error: unknown): UndoOutcome {
  if (error instanceof ApiError) {
    if (error.status === 400 && error.fieldErrors?.reason) return { ok: false, fieldError: error.fieldErrors.reason };
    if (error.status === 401) return { ok: false, notice: "Sheltüh didn’t accept this sign-in. Check again, then undo.", signIn: true };
    if (error.status === 404) return { ok: false, notice: "That check-in can’t be found. Refresh the list and try again." };
    if (error.status === 429) return { ok: false, notice: "Too many scans and undos right now. Wait a few seconds and try again." };
  }
  // No answer (or one that didn't arrive whole): the undo may still have gone through, so nothing is promised.
  return { ok: false, notice: "Couldn’t confirm the undo. Check Recent scans to see whether it went through, then try again if not." };
}
