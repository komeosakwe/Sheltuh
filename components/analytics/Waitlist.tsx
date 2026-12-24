import { Panel } from "@/components/ui/Section";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { formatCount } from "@/lib/analytics-format";
import { waitlistDeleted } from "@/lib/door-scans";

/**
 * How many people are on the event's waitlist now: a count, never who
 * (docs/architecture.md, "Waitlist"). Absent from older responses (then
 * nothing shows).
 */
export default function Waitlist({ count, endsAt }: { count: number | undefined; endsAt: string }) {
  const now = useMinuteNow();
  if (count === undefined) return null;
  const ended = now !== null && now >= Date.parse(endsAt);

  return (
    <Panel title="Waitlist" titleId="waitlist">
      {count > 0 ? (
        <dl className="flex flex-col gap-2">
          <dt className="eyebrow text-muted">On the waitlist</dt>
          <dd className="font-heading text-[1.75rem] leading-8 font-extrabold tabular-nums @5xl:text-[2.5rem] @5xl:leading-10">
            {formatCount(count)}
          </dd>
          <dd className="text-sm text-muted">
            {count === 1 ? "Person" : "People"} who asked to hear if tickets free up. Counted now, whatever the dates above.
          </dd>
        </dl>
      ) : (
        <p className="text-sm text-muted">
          {waitlistDeleted(endsAt, now)
            ? "No record. Waitlists are deleted 30 days after an event ends."
            : ended
              ? "No one is on the waitlist."
              : "No one is on the waitlist. People can join when the event sells out."}
        </p>
      )}
    </Panel>
  );
}
