import type { Ref } from "react";
import PromoField from "./PromoField";
import { todayIn, type PromoErrors } from "./promo-code-draft";

/**
 * A code's two optional limits, in the new code and edit forms: how many orders can use it, and its last day.
 * Side by side where both fit at the size the text is shown, one under the other where they don't.
 */
export default function PromoLimitFields({
  id,
  timeZone,
  limit,
  lastDay,
  errors,
  limitRef,
  lastDayRef,
  onLimit,
  onLastDay,
}: {
  /** The form's, for the inputs' own ids. */
  id: string;
  timeZone: string;
  limit: string;
  lastDay: string;
  errors: Pick<PromoErrors, "maxUses" | "endsOn">;
  limitRef?: Ref<HTMLInputElement>;
  lastDayRef: Ref<HTMLInputElement>;
  onLimit: (limit: string) => void;
  onLastDay: (lastDay: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-6">
      <div data-promo-field="maxUses" className="min-w-0 grow basis-40">
        <PromoField
          ref={limitRef}
          id={`${id}-limit`}
          label="Limit (optional)"
          hint="How many orders can use it."
          error={errors.maxUses}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={limit}
          onChange={(e) => onLimit(e.target.value)}
          className="tabular-nums"
        />
      </div>
      <div data-promo-field="endsOn" className="min-w-0 grow basis-40">
        <PromoField
          ref={lastDayRef}
          id={`${id}-last-day`}
          label="Last day (optional)"
          hint="Works until the end of this day, in the event’s time zone."
          error={errors.endsOn}
          type="date"
          min={todayIn(timeZone)}
          value={lastDay}
          onChange={(e) => onLastDay(e.target.value)}
        />
      </div>
    </div>
  );
}
