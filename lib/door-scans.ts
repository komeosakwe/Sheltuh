const DAY_MS = 24 * 60 * 60_000;

/**
 * Check-ins are deleted 25 months after an event ends (docs/architecture/organiser-analytics.md,
 * "Retention") and the count then reads 0. From two years on, 0 may no longer
 * mean unscanned.
 */
const CHECK_INS_SURE_MS = 730 * DAY_MS;
/** Waitlist entries are deleted 30 days after the event ends. */
const WAITLIST_KEPT_MS = 30 * DAY_MS;
/** Under this share of sold tickets scanned, the count says more about the scanning than about who came. */
export const FEW_SHARE = 0.1;

/**
 * What the door's count can honestly say:
 * - `not-yet`: nothing scanned, and the event isn't over;
 * - `not-scanned`: it's over and nothing was;
 * - `deleted`: over so long ago that the check-ins may be gone;
 * - `few-so-far` / `few`: under 10% scanned, before / after the end;
 * - `counted`: enough to show as a share of the tickets sold.
 */
export type DoorScans = "not-yet" | "not-scanned" | "deleted" | "few-so-far" | "few" | "counted";

/** `now` is ms since the epoch; null (no clock yet) counts as before the end. */
export function doorScans(
  { checkedIn, ticketsSold }: { checkedIn: number; ticketsSold: number },
  endsAt: string,
  now: number | null,
): DoorScans {
  const since = now === null ? -1 : now - Date.parse(endsAt);
  if (checkedIn === 0) return since < 0 ? "not-yet" : since < CHECK_INS_SURE_MS ? "not-scanned" : "deleted";
  if (checkedIn >= ticketsSold * FEW_SHARE) return "counted";
  return since < 0 ? "few-so-far" : "few";
}

/** Whether the event's waitlist has been deleted, so a count of 0 says nothing. */
export function waitlistDeleted(endsAt: string, now: number | null): boolean {
  return now !== null && now - Date.parse(endsAt) >= WAITLIST_KEPT_MS;
}
