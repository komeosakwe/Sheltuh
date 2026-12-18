import type { Ref } from "react";
import {
  isValidRefundDays,
  MAX_REFUND_DAYS,
  MIN_REFUND_DAYS,
  REFUND_ACL_STATEMENT,
  refundPolicySummary,
  refundTermsLine,
  type RefundPolicy,
  type RefundTerms,
} from "@/lib/refund-policy";
import { FORM_HINT, FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";

interface Props {
  policy: RefundPolicy;
  onPolicyChange: (policy: RefundPolicy) => void;
  /** The days input as typed (validated on save), kept while the other option is chosen. */
  days: string;
  onDaysChange: (days: string) => void;
  /** fieldErrors.refundPolicy (a 400, or the 409 refusing a less generous policy). */
  policyError?: string;
  /** fieldErrors.refundDays. */
  daysError?: string;
  /**
   * The policy as last saved, to say what a refused tightening (409) can be
   * changed to: "It's currently 7 days: choose 7 or fewer, or keep it."
   */
  savedTerms?: Partial<RefundTerms>;
  /** The event's start as typed (an ISO instant), once it's a real one: the preview's date. */
  startsAt?: string;
  /** The zone the event's times are in, for the preview's date (Melbourne by default). */
  timeZone?: string;
  /** Admin authoring: "the organiser" rather than "you". */
  admin: boolean;
  /** The policy's select, to focus when a save is refused because of the policy. */
  checkedRef?: Ref<HTMLSelectElement>;
  /** The days input, focused instead when a refused save was from one number of days to another. */
  daysRef?: Ref<HTMLInputElement>;
  /** The label's style (the editor's field label). */
  legendClassName: string;
}

const POLICY_ERROR_ID = "refundPolicy-error";

/** "It's currently 7 days: choose 7 or fewer, or keep it." for a saved `days_before`; null otherwise. */
export function savedRefundTermsHint(saved: Partial<RefundTerms> | undefined): string | null {
  if (saved?.refundPolicy !== "days_before" || !isValidRefundDays(saved.refundDays)) return null;
  const days = saved.refundDays;
  return `It’s currently ${days} ${days === 1 ? "day" : "days"}: choose ${days} or fewer, or keep it.`;
}

/**
 * The event editor's "Refund policy" section (Sheltüh-ticketed events only:
 * an external event's ticketing site has its own terms; docs/architecture.md,
 * "Refund policy"). A radio group of two cards, each with a line on what it
 * means (as Seating's are): no refunds for change of mind (the default), or
 * refunds up to a number of days before the event. The days input (1–30) is
 * always usable: focusing or typing in it chooses its option, as does a click
 * anywhere on its card. Once the days are valid, a preview says what buyers
 * will see. The help says the Australian Consumer Law line that always goes
 * with it, and that once tickets are sold the policy can only become more
 * generous; a refused tightening says what it is now.
 */
export default function RefundPolicyField({
  policy,
  onPolicyChange,
  days,
  onDaysChange,
  policyError,
  daysError,
  savedTerms,
  startsAt,
  timeZone,
  admin,
  checkedRef,
  daysRef,
  legendClassName,
}: Props) {
  const daysChosen = policy === "days_before";
  const daysNumber = days.trim() === "" ? Number.NaN : Number(days);
  // What buyers will see: dated against the start once there is one, else the plain summary.
  const preview =
    daysChosen && isValidRefundDays(daysNumber)
      ? (refundTermsLine(policy, daysNumber, startsAt, { timeZone }) ?? refundPolicySummary(policy, daysNumber))
      : null;
  const savedHint = policyError ? savedRefundTermsHint(savedTerms) : null;
  const errorRef = policyError ? POLICY_ERROR_ID : null;
  const ids = (...list: (string | null)[]) => list.filter(Boolean).join(" ");

  return (
    <div className="flex min-w-0 flex-col gap-2" role="group" aria-labelledby="refund-policy-label" aria-describedby="refund-policy-help">
      {/* A select, as the New event frame draws it (807:12112 "Field · Refunds"), and the days it needs under it. */}
      <label id="refund-policy-label" htmlFor="refundPolicy" className={legendClassName}>
        Refunds
      </label>
      <select
        ref={checkedRef}
        id="refundPolicy"
        value={policy}
        onChange={(e) => onPolicyChange(e.target.value === "days_before" ? "days_before" : "no_change_of_mind")}
        aria-invalid={policyError ? true : undefined}
        aria-describedby={ids("refund-policy-help", errorRef)}
        className={`${FORM_INPUT} appearance-none`}
      >
        <option value="no_change_of_mind">Only if the event is cancelled or moved</option>
        <option value="days_before">Up to a number of days before the event</option>
      </select>
      <div id="refund-policy-help" className="flex flex-col gap-1">
        <p className={FORM_HINT}>Buyers are still covered by Australian Consumer Law if the event is cancelled or changes a lot.</p>
        {/* What the frame leaves out, still said to screen readers: buyers see the law's line, and when it can change. */}
        <p className="sr-only">
          Buyers see this on the event page and before they pay, always with: &ldquo;{REFUND_ACL_STATEMENT}&rdquo;{" "}
          {admin
            ? "Once tickets have been ordered, it can only become more generous: people keep the refunds they were offered."
            : "After you publish, only Sheltüh can change it, and once tickets have been ordered only to something more generous."}
        </p>
      </div>

      {daysChosen && (
        <div className="flex flex-col gap-2">
          <label htmlFor="refundDays" className={FORM_LABEL}>
            Days before the event
          </label>
          <input
            ref={daysRef}
            id="refundDays"
            type="number"
            inputMode="numeric"
            min={MIN_REFUND_DAYS}
            max={MAX_REFUND_DAYS}
            step={1}
            value={days}
            onChange={(e) => onDaysChange(e.target.value)}
            aria-invalid={daysError ? true : undefined}
            aria-describedby={ids("refundDays-hint", preview ? "refundDays-preview" : null, daysError ? "refundDays-error" : null)}
            className={`${FORM_INPUT} max-w-32`}
          />
          <p id="refundDays-hint" className={FORM_HINT}>
            A whole number from {MIN_REFUND_DAYS} to {MAX_REFUND_DAYS}. A bigger number closes refunds earlier.
          </p>
          {preview && (
            <p id="refundDays-preview" data-refund-preview="" className="text-sm leading-[1.3] text-pretty text-foreground">
              <span className="font-medium">Buyers will see:</span> {preview}
            </p>
          )}
          {daysError && (
            <p id="refundDays-error" className="text-sm leading-[1.3] text-foreground">
              {daysError}
            </p>
          )}
        </div>
      )}

      {policyError && (
        <div id={POLICY_ERROR_ID} className="flex flex-col gap-1 text-sm leading-[1.3] text-foreground">
          <p>{policyError}</p>
          {savedHint && <p className="font-semibold">{savedHint}</p>}
        </div>
      )}
    </div>
  );
}
