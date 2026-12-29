import Link from "next/link";
import { Panel } from "@/components/ui/Section";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { formatCount } from "@/lib/analytics-format";
import type { AnalyticsEventSummary, EventAttendance } from "@/lib/api/types";
import { backLinkClass } from "./shared";
import DataTable from "./DataTable";
import { doorScans, type DoorScans } from "@/lib/door-scans";

/** How long before the start the door's section shows when nothing has been scanned yet: from the event's day. */
const SHOWN_BEFORE_START_MS = 24 * 60 * 60_000;

/**
 * Whether the door's section has anything to say: not for an older response (no `attendance`), and not before the
 * event's day while nothing has been scanned (no clock yet counts as before).
 */
export function attendanceShown(
  attendance: EventAttendance | null | undefined,
  event: Pick<AnalyticsEventSummary, "startsAt">,
  now: number | null,
): boolean {
  if (attendance === undefined) return false;
  if ((attendance?.checkedIn ?? 0) > 0) return true;
  return now !== null && now >= Date.parse(event.startsAt) - SHOWN_BEFORE_START_MS;
}

/**
 * Door check-ins against tickets sold, all-time (docs/architecture.md,
 * "Organiser analytics" → What the report says about the door). Unscanned
 * tickets are never called no-shows. `attendance` is null until a ticket
 * sells, and absent from older responses (then nothing shows). Until the
 * event's day, with nothing scanned, there's nothing to say: it doesn't show
 * (the door check-in link is on the Manage event page).
 */
export default function Attendance({
  attendance,
  event,
  doorLink = true,
}: {
  attendance: EventAttendance | null | undefined;
  event: AnalyticsEventSummary;
  /** The organiser's door link; off in an admin's read-only report (the door is the organiser's). */
  doorLink?: boolean;
}) {
  const now = useMinuteNow();
  if (!attendanceShown(attendance, event, now)) return null;
  const sold = attendance?.ticketsSold ?? 0;
  const checkedIn = attendance?.checkedIn ?? 0;
  const percent = sold > 0 ? Math.round((checkedIn / sold) * 100) : null;
  const scans = doorScans({ checkedIn, ticketsSold: sold }, event.endsAt, now);
  const types = attendance?.byTicketType ?? [];

  return (
    <Panel title="At the door" titleId="at-the-door">
      {attendance === null || sold === 0 ? (
        <p className="text-sm text-muted">There are no sold tickets to check in.</p>
      ) : scans !== "counted" ? (
        <FewScans scans={scans} checkedIn={checkedIn} sold={sold} />
      ) : (
        <dl className="flex flex-col gap-2">
          <dt className="eyebrow text-muted">Checked in</dt>
          <dd className="font-heading text-[1.75rem] leading-8 font-extrabold tabular-nums @5xl:text-[2.5rem] @5xl:leading-10">
            {formatCount(checkedIn)}
          </dd>
          <dd className="text-sm text-muted">
            of {formatCount(sold)} tickets sold{percent !== null && ` (${percent}%)`}. All time, whatever the dates above.
          </dd>
        </dl>
      )}
      {checkedIn > 0 && checkedIn < sold && scans !== "few" && (
        <p className="mt-2 text-sm">Anyone let in without a scan isn&rsquo;t counted.</p>
      )}
      {checkedIn > 0 && types.length > 1 && (
        <div className="mt-6">
          <DataTable
            caption="Check-ins by ticket type, all time"
            columns={[
              { key: "type", label: "Ticket type" },
              { key: "sold", label: "Sold", numeric: true },
              { key: "scanned", label: "Scanned", numeric: true },
            ]}
            rows={types.map((type) => ({
              key: type.ticketTypeId,
              header: type.name,
              cells: [formatCount(type.ticketsSold), formatCount(type.checkedIn)],
            }))}
          />
        </div>
      )}
      {doorLink && event.status === "published" && (
        <Link href={`/dashboard/${encodeURIComponent(event.eventId)}/check-in`} className={`${backLinkClass} mt-2`}>
          Open door check-in
        </Link>
      )}
    </Panel>
  );
}

/** Nothing scanned, or too little to stand for the turnout: words or the plain count, never a percentage. */
function FewScans({ scans, checkedIn, sold }: { scans: Exclude<DoorScans, "counted">; checkedIn: number; sold: number }) {
  const one = sold === 1;
  const tickets = one ? "The 1 ticket sold" : `None of the ${formatCount(sold)} tickets sold`;
  const [value, meaning] = {
    "not-yet": ["Not scanned yet", `${tickets} ${one ? "hasn’t" : "have"} been scanned.`],
    "not-scanned": [
      "Not scanned",
      `${tickets} ${one ? "wasn’t" : "were"} scanned at the door, so we can’t say how many people came.`,
    ],
    deleted: ["No record", "Check-ins are deleted 25 months after an event ends."],
    "few-so-far": [`${formatCount(checkedIn)} of ${formatCount(sold)} scanned`, null],
    few: [`${formatCount(checkedIn)} of ${formatCount(sold)} scanned`, "Most tickets weren’t scanned, so this may not be the turnout."],
  }[scans];
  return (
    <dl className="flex flex-col gap-2">
      <dt className="eyebrow text-muted">Checked in</dt>
      <dd className="font-heading text-[1.75rem] leading-8 font-extrabold tabular-nums @5xl:text-[2.5rem] @5xl:leading-10">{value}</dd>
      {meaning && <dd className="text-sm">{meaning}</dd>}
      {checkedIn > 0 && <dd className="text-sm text-muted">All time, whatever the dates above.</dd>}
    </dl>
  );
}
