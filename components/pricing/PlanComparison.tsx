import type { ReactNode } from "react";
import { formatAud } from "@/lib/format";
import { PRO_PRICE_CENTS } from "@/lib/plans";
import { ENTERPRISE_FEATURES, PRO_FEATURES } from "./pricing-content";

type Availability = "planned" | "ask" | "none";

interface Row {
  label: string;
  /** Free, Pro, Enterprise. */
  plans: readonly [Availability, Availability, Availability];
}

const GROUPS: readonly { title: string; rows: readonly Row[] }[] = [
  {
    title: "More reports",
    rows: PRO_FEATURES.map((feature): Row => ({ label: feature.title, plans: ["none", "planned", "ask"] })),
  },
  {
    title: "Teams and venues",
    rows: ENTERPRISE_FEATURES.map((feature): Row => ({ label: feature.title, plans: ["none", "none", "planned"] })),
  },
];

/** The two dots drawn as outlines: planned, where a solid pair would say it is available. */
function OutlinedDots() {
  return (
    <svg aria-hidden="true" viewBox="0 0 22 8" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-auto w-5 shrink-0 sm:w-8">
      <rect x="0.75" y="0.75" width="6.5" height="6.5" rx="1.5" />
      <rect x="14.75" y="0.75" width="6.5" height="6.5" rx="1.5" />
    </svg>
  );
}

const MARKS: Record<Availability, { mark: ReactNode; label: string }> = {
  planned: { mark: <OutlinedDots />, label: "Planned" },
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

const PLAN_NAMES = ["Free", "Pro", "Enterprise"] as const;

const CELL = "border-b border-surface-border px-0.5 py-3 text-center align-middle body-s sm:px-2";

/**
 * What differs between the plans: the price, and what is planned for Pro and Enterprise (everything in Free has its own
 * list, FreeFeatures; the ticket fee, the same on every plan, its own section). One real table at every width: on phones the three plan columns are only as wide as
 * their names, and the names stay in view under the site header while the rows scroll.
 */
export default function PlanComparison({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="compare-title" className={className}>
      <h2 id="compare-title" className="heading-xl">
        Compare plans
      </h2>
      <p className="mt-6 flex items-center gap-2 body-s">
        {MARKS.planned.mark} {MARKS.planned.label}
      </p>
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
            {PLAN_NAMES.map((name) => (
              <th
                key={name}
                scope="col"
                className="sticky top-(--header-h) z-1 border-b-2 border-foreground bg-background px-0 py-3 text-center align-bottom"
              >
                <span className="block text-sm leading-5 font-semibold sm:text-lg sm:leading-6">{name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <RowHead>Price a month</RowHead>
            <td className={`${CELL} font-mono`}>{formatAud(0)}</td>
            <td className={CELL}>
              <span className="block font-mono">{formatAud(PRO_PRICE_CENTS)}</span>{" "}
              <span className="block text-xs leading-4">Planned</span>
            </td>
            <td className={CELL}>Ask us</td>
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
                  <td key={PLAN_NAMES[i]} className={CELL}>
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
