import { DEFAULT_REFUND_POLICY, eventZone, refundTermsLine, type SheltuhEvent } from "~/shared";

/**
 * The line for a no-change-of-mind policy (E3, E4). App v8 says "No refunds unless the event is cancelled or moved.";
 * that reads as limiting the buyer's rights to those two cases, which the Australian Consumer Law doesn't allow (a
 * "no refunds" statement can mislead), so the app keeps the web's meaning (lib/refund-policy.ts: no refunds for change
 * of mind; a cancelled or significantly changed event is always refunded) in App v8's few words.
 */
export const NO_REFUNDS_LINE = "No refunds for change of mind. Cancelled or moved events are always refunded.";

/**
 * The refund line under the Tickets sheet's tickets (E3) and in the checkout's terms (E4), from the event's own policy
 * (the web's refundTermsLine, the default policy when an event has none): NO_REFUNDS_LINE for no change of mind, or
 * once a days-before window has closed; while it's open, when it closes, then what happens after that.
 */
export function refundLine(event: Pick<SheltuhEvent, "refundPolicy" | "refundDays" | "startsAt" | "timeZone">, now: Date = new Date()): string {
  const policy = event.refundPolicy ?? DEFAULT_REFUND_POLICY;
  if (policy !== "days_before") return NO_REFUNDS_LINE;
  const line = refundTermsLine(policy, event.refundDays, event.startsAt, { timeZone: eventZone(event.timeZone), now });
  if (!line || !line.startsWith("Refunds available")) return NO_REFUNDS_LINE;
  return `${line} After that, no refunds for change of mind. Cancelled or moved events are always refunded.`;
}
