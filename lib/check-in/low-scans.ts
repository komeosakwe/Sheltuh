import { formatCount } from "@/lib/analytics-format";
import { DOOR_TIMING } from "./timing";

/** Under this share of sold tickets checked in, most of the door wasn't scanned. */
const LOW_SHARE = 0.1;
/** Fewer sold than this says too little to warn at the door. */
const MIN_SOLD_AT_DOOR = 20;
/**
 * Check-in times are cleared 25 months after an event ends, and the count
 * then reads 0 (lib/api/types.ts, `attendance`): nothing is said after two
 * years, when 0 may no longer mean unscanned.
 */
const COUNT_KEPT_MS = 730 * 24 * 60 * 60_000;

interface Counts {
  checkedIn: number;
  ticketsSold: number;
}

function isLow({ checkedIn, ticketsSold }: Counts): boolean {
  return ticketsSold > 0 && checkedIn < ticketsSold * LOW_SHARE;
}

/** The door page's notice: well into the event, almost nothing scanned. Times are ms since the epoch. */
export function fewScannedAtDoor(counts: Counts, event: { startsAt: string; endsAt: string }, now: number): boolean {
  return (
    counts.ticketsSold >= MIN_SOLD_AT_DOOR &&
    isLow(counts) &&
    now >= Date.parse(event.startsAt) + DOOR_TIMING.fewScannedAfterMs &&
    now < Date.parse(event.endsAt)
  );
}

/** What the notice means. Also announced once as it appears, without the numbers: the count has its own announcement. */
export const FEW_SCANNED_MEANS = "If people are already inside, their tickets weren’t scanned.";

/** The notice's words. */
export function fewScannedNotice({ checkedIn, ticketsSold }: Counts): string {
  const sold = formatCount(ticketsSold);
  const count = checkedIn === 0 ? `None of ${sold} tickets are` : `Only ${formatCount(checkedIn)} of ${sold} tickets ${checkedIn === 1 ? "is" : "are"}`;
  return `${count} checked in. ${FEW_SCANNED_MEANS}`;
}

/** The report's line: the event is over and its check-ins can't stand for its turnout. */
export function fewScannedOverall(counts: Counts, event: { endsAt: string }, now: number): boolean {
  const since = now - Date.parse(event.endsAt);
  return isLow(counts) && since >= 0 && since < COUNT_KEPT_MS;
}
