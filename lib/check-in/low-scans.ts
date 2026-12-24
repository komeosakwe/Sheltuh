import { formatCount } from "@/lib/analytics-format";
import { DOOR_TIMING } from "./timing";

/** Under this share of sold tickets checked in, most of the door wasn't scanned. */
const LOW_SHARE = 0.1;
/** Fewer sold than this says too little to warn at the door. */
const MIN_SOLD_AT_DOOR = 20;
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
