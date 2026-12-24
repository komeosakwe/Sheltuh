import type { ReactNode } from "react";
import DotsMark from "@/components/brand/DotsMark";
import { describeBookingFeeShort } from "@/lib/fees";
import { formatAud } from "@/lib/format";
import { PRO_PRICE_CENTS } from "@/lib/plans";
import { ENTERPRISE_FEATURES, FREE_GROUPS, PRO_FEATURES } from "./pricing-content";

type Availability = "live" | "planned" | "ask" | "none";

interface Row {
  label: string;
  /** Free, Pro, Enterprise. */
  plans: readonly [Availability, Availability, Availability];
}

const GROUPS: readonly { title: string; rows: readonly Row[] }[] = [
  ...FREE_GROUPS.map((group) => ({
    title: group.title,
    rows: group.features.map((label): Row => ({ label, plans: ["live", "planned", "planned"] })),
  })),
  {
    title: "More reports",
    rows: PRO_FEATURES.map((feature): Row => ({ label: feature.title, plans: ["none", "planned", "ask"] })),
  },
  {
    title: "Teams and venues",
    rows: ENTERPRISE_FEATURES.map((feature): Row => ({ label: feature.title, plans: ["none", "none", "planned"] })),
  },
];

/** The two dots drawn as outlines: planned, where the solid pair is available now. */
function OutlinedDots() {
  return (
    <svg aria-hidden="true" viewBox="0 0 22 8" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-auto w-5 shrink-0 sm:w-8">
      <rect x="0.75" y="0.75" width="6.5" height="6.5" rx="1.5" />
      <rect x="14.75" y="0.75" width="6.5" height="6.5" rx="1.5" />
    </svg>
  );
}

const MARKS: Record<Availability, { mark: ReactNode; label: string }> = {
  live: { mark: <DotsMark size="sm" className="sm:w-8" />, label: "Available now" },
  planned: { mark: <OutlinedDots />, label: "Planned, not available yet" },
  ask: { mark: null, label: "Ask us" },
  none: { mark: <span aria-hidden="true">–</span>, label: "Not included" },
};

function Mark({ value }: { value: Availability }) {
  const { mark, label } = MARKS[value];
  if (!mark) return label;
  return (
    <span className="inline-flex min-h-6 items-center justify-center">
      {mark}
      <span className="sr-only">{label}</span>
    </span>
  );
}

const PLAN_HEADS = [
  { name: "Free", status: "Now" },
  { name: "Pro", status: "Soon" },
  { name: "Enterprise", status: "Not yet" },
] as const;

const CELL = "border-b border-surface-border px-0.5 py-3 text-center align-middle body-s sm:px-2";

/**
 * Every feature by plan. One real table at every width: on phones the three plan columns are only as wide as
 * their names, and the names stay in view under the site header while the rows scroll.
 */
export default function PlanComparison({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="compare-title" className={className}>
      <h2 id="compare-title" className="heading-xl">
        Compare plans
      </h2>
      <ul aria-label="Key" className="mt-6 flex flex-wrap gap-x-6 gap-y-2 body-s">
        <li className="flex items-center gap-2">
          {MARKS.live.mark} {MARKS.live.label}
        </li>
        <li className="flex items-center gap-2">
          {MARKS.planned.mark} {MARKS.planned.label}
        </li>
      </ul>
      <table aria-labelledby="compare-title" className="mt-6 w-full table-fixed border-separate border-spacing-0">
        <colgroup>
          <col />
          <col className="w-13 sm:w-32 lg:w-48" />
          <col className="w-13 sm:w-32 lg:w-48" />
          <col className="w-20 sm:w-32 lg:w-48" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="sticky top-(--header-h) z-1 border-b-2 border-foreground bg-background px-0 py-3 text-left">
              <span className="sr-only">Feature</span>
            </th>
            {PLAN_HEADS.map((plan) => (
              <th
                key={plan.name}
                scope="col"
                className="sticky top-(--header-h) z-1 border-b-2 border-foreground bg-background px-0 py-3 text-center align-bottom"
              >
                <span className="block text-sm leading-5 font-semibold sm:text-lg sm:leading-6">{plan.name}</span>{" "}
                <span className="block font-mono text-xs leading-4 font-normal">{plan.status}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <RowHead>Price a month</RowHead>
            <td className={`${CELL} font-mono`}>{formatAud(0)}</td>
            <td className={`${CELL} font-mono`}>{formatAud(PRO_PRICE_CENTS)}</td>
            <td className={CELL}>Ask us</td>
          </tr>
          <tr>
            <RowHead>Fee per paid ticket</RowHead>
            <td colSpan={3} className={CELL}>
              <span className="font-mono whitespace-nowrap">{describeBookingFeeShort()}</span>{" "}
              <span className="block">Same on every plan</span>
            </td>
          </tr>
        </tbody>
        {GROUPS.map((group) => (
          <tbody key={group.title}>
            <tr>
              <th scope="rowgroup" colSpan={4} className="border-b border-foreground pt-10 pb-3 text-left heading-h4">
                {group.title}
              </th>
            </tr>
            {group.rows.map((row) => (
              <tr key={row.label}>
                <RowHead>{row.label}</RowHead>
                {row.plans.map((value, i) => (
                  <td key={PLAN_HEADS[i].name} className={CELL}>
                    <Mark value={value} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  );
}

function RowHead({ children }: { children: ReactNode }) {
  return (
    <th
      scope="row"
      className="border-b border-surface-border py-3 pr-2 text-left align-middle text-sm leading-5 font-medium sm:text-base sm:leading-6"
    >
      {children}
    </th>
  );
}
