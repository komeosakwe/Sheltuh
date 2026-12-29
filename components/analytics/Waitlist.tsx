import { Panel } from "@/components/ui/Section";
import { formatCount } from "@/lib/analytics-format";

/**
 * How many people are on the event's waitlist now: a count, never who
 * (docs/architecture.md, "Waitlist"). Nothing shows while it's empty, or
 * when it's absent from older responses.
 */
export function waitlistShown(count: number | undefined): count is number {
  return count !== undefined && count > 0;
}

export default function Waitlist({ count }: { count: number | undefined }) {
  if (!waitlistShown(count)) return null;

  return (
    <Panel title="Waitlist" titleId="waitlist">
      <dl className="flex flex-col gap-2">
        <dt className="eyebrow text-muted">On the waitlist</dt>
        <dd className="font-heading text-[1.75rem] leading-8 font-extrabold tabular-nums @5xl:text-[2.5rem] @5xl:leading-10">
          {formatCount(count)}
        </dd>
        <dd className="text-sm text-muted">
          {count === 1 ? "Person" : "People"} who asked to hear if tickets free up. Counted now, whatever the dates above.
        </dd>
      </dl>
    </Panel>
  );
}
