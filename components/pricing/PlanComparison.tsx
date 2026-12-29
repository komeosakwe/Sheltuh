import PlanTick from "./PlanTick";
import { COMPARE_COLUMNS, COMPARE_NOTE, COMPARE_ROWS, type Availability } from "./pricing-content";

/** How a cell says its value: a black tick (in it now), a grey tick (planned), a dash (not in it), or the words. */
function Mark({ value }: { value: Availability }) {
  switch (value) {
    case "included":
      return <PlanTick label="Included" />;
    case "planned":
      return <PlanTick tone="planned" label="Planned" />;
    case "none":
      return (
        <span role="img" aria-label="Not included" className="text-grey-500">
          –
        </span>
      );
    case "some":
      return "Some";
    case "ask":
      return "Ask us";
  }
}

/** The other sites' column, shaded so it reads as theirs, not a fourth plan. */
const shade = (key: (typeof COMPARE_COLUMNS)[number]["key"]) => (key === "others" ? "bg-surface" : "");

const HEAD = "border-b border-foreground py-4 pricing-col-head align-bottom";
const CELL = "border-b border-surface-border py-4 pricing-cell align-middle";
/** The plan columns: no room to spare on a phone, the draft's 16px each side from 640px. */
const PLAN_COLUMN = "px-0.5 text-center sm:px-4";

/**
 * "Compare the features": what a host gets on Free today, what Pro and Enterprise are planned to have, and what the
 * other ticketing sites offer (COMPARE_NOTE says who, from where and when). One real table at every width, in the
 * design's fixed column widths: 30, 16, 17, 20 and 17%. On a page narrower than 384px (`@max-sm`, of `pricing-page`)
 * "Enterprise" and Pro's "Coming" no longer fit those, so down to 320px the columns are 27, 13, 17.5, 25.5 and 17%:
 * every word of every cell still fits its own column (e2e/pricing.spec.ts measures them).
 */
export default function PlanComparison() {
  return (
    <section aria-labelledby="compare-title" className="pricing-compare mx-auto max-w-220">
      <h2 id="compare-title" className="mb-8 text-center font-display pricing-subtitle">
        Compare the features
      </h2>
      <table aria-labelledby="compare-title" aria-describedby="compare-note" className="w-full table-fixed border-separate border-spacing-0">
        <colgroup>
          <col className="w-3/10 @max-sm:w-27/100" />
          <col className="w-4/25 @max-sm:w-13/100" />
          <col className="w-17/100 @max-sm:w-7/40" />
          <col className="w-1/5 @max-sm:w-51/200" />
          <col className="w-17/100" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={`${HEAD} pr-2 text-left`}>
              Feature
            </th>
            {COMPARE_COLUMNS.map((column) => (
              <th key={column.key} scope="col" className={`${HEAD} ${PLAN_COLUMN} ${shade(column.key)}`.trim()}>
                <span className="block">{column.name}</span>{" "}
                <span className="block pricing-col-status text-muted">{column.status}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {COMPARE_ROWS.map((row) => (
            <tr key={row.feature}>
              <th scope="row" className={`${CELL} pr-2 text-left @max-sm:pr-1`}>
                {row.feature}
              </th>
              {row.values.map((value, i) => (
                <td key={COMPARE_COLUMNS[i].key} className={`${CELL} ${PLAN_COLUMN} ${shade(COMPARE_COLUMNS[i].key)}`.trim()}>
                  <Mark value={value} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p id="compare-note" className="mt-5 text-center pricing-note text-muted">
        {COMPARE_NOTE}
      </p>
    </section>
  );
}
