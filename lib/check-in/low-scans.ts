import { formatCount } from "@/lib/analytics-format";
import type { CheckInLogEntry } from "@/lib/api/types";
import { FEW_SHARE } from "@/lib/door-scans";
import { DOOR_TIMING } from "./timing";

/** Fewer sold than this says too little to warn at the door. */
const MIN_SOLD_AT_DOOR = 20;

interface Counts {
  checkedIn: number;
  ticketsSold: number;
}

function isLow({ checkedIn, ticketsSold }: Counts): boolean {
  return ticketsSold > 0 && checkedIn < ticketsSold * FEW_SHARE;
}

/** Whether the door is being scanned now, so a low count only means people are still arriving. */
function scanningNow(recent: readonly Pick<CheckInLogEntry, "result" | "at">[], now: number): boolean {
  return recent.some((entry) => entry.result === "admitted" && now - Date.parse(entry.at) < DOOR_TIMING.scanningNowMs);
}

/** The door page's notice: well into the event, almost nothing scanned, and nobody scanning. `now` is ms since the epoch. */
export function fewScannedAtDoor(
  counts: Counts & { recent: readonly Pick<CheckInLogEntry, "result" | "at">[] },
  event: { startsAt: string; endsAt: string },
  now: number,
): boolean {
  return (
    counts.ticketsSold >= MIN_SOLD_AT_DOOR &&
    isLow(counts) &&
    now >= Date.parse(event.startsAt) + DOOR_TIMING.fewScannedAfterMs &&
    now < Date.parse(event.endsAt) &&
    !scanningNow(counts.recent, now)
  );
}

/** What the notice means. Also announced once as it appears, without the numbers: the count has its own announcement. */
export const FEW_SCANNED_MEANS = "If more people are already inside, their tickets weren’t scanned.";

/** The notice's words. */
export function fewScannedNotice({ checkedIn, ticketsSold }: Counts): string {
  const sold = formatCount(ticketsSold);
  const count = checkedIn === 0 ? `None of ${sold} tickets are` : `Only ${formatCount(checkedIn)} of ${sold} tickets ${checkedIn === 1 ? "is" : "are"}`;
  return `${count} checked in. ${FEW_SCANNED_MEANS}`;
}
