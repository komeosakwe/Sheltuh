import { useId, type ReactNode } from "react";
import type { BeforeYouGoItem } from "@/lib/before-you-go";
import { BEFORE_YOU_GO_TITLE } from "@/lib/before-you-go";
import { formatAudExact, formatDateShortYear } from "@/lib/format";
import { SUPPORT_LABEL } from "@/lib/support";

export interface TicketSummaryAmounts {
  subtotalCents: number;
  buyerFeeCents: number;
  /** Support Sheltüh, when the buyer added some. */
  supportCents?: number;
  totalCents: number;
}

function SummaryRow({ label, value, total = false, ...rest }: { label: string; value: ReactNode; total?: boolean; "data-summary-row"?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4" {...rest}>
      <dt className={total ? "font-semibold text-foreground" : "text-muted"}>{label}</dt>
      <dd className={`min-w-0 text-right break-words text-foreground tabular-nums ${total ? "font-bold" : ""}`.trim()}>{value}</dd>
    </div>
  );
}

/**
 * The order summary, as the ticket email has it (Figma "Ticket email v3"): hairlines above and below, "Order
 * summary", the reference (IBM Plex Mono, so 0 and O read apart), the date it was ordered (in Melbourne, with the
 * year), the tickets, the booking fee, any Support Sheltüh
 * and the total paid, to the cent, all from the order as recorded (the page has no other amounts, and never works
 * a price out itself); then `notes` (the refund terms). A free order says Free, totals as "Total" and, as the email
 * does, says there's no tax invoice. Rows the email has that the API
 * doesn't give the page (card, GST) are left out, not shown empty.
 */
export function TicketOrderSummary({
  reference,
  orderedAt,
  ticketsLabel,
  amounts,
  notes,
}: {
  /** "#A90133C9". */
  reference: string;
  /** When the order was placed (an ISO instant). Left out (an older API doesn't send it): no "Ordered" row. */
  orderedAt?: string;
  /** "1 × Second release" when the order is one kind of ticket, "4 tickets" otherwise (mixed kinds, or group tickets). */
  ticketsLabel: string;
  amounts: TicketSummaryAmounts;
  notes?: ReactNode;
}) {
  const id = useId();
  const free = amounts.totalCents <= 0;
  const support = amounts.supportCents !== undefined && amounts.supportCents > 0 ? amounts.supportCents : 0;
  return (
    <section aria-labelledby={`${id}-title`} data-order-summary="" className="flex flex-col gap-4 border-y border-surface-border py-6">
      <h2 id={`${id}-title`} className="text-xl leading-7 font-bold text-foreground">
        Order summary
      </h2>
      <dl className="body-m flex flex-col gap-2">
        <SummaryRow label="Order reference" value={<span className="font-mono">{reference}</span>} />
        {orderedAt && <SummaryRow label="Ordered" value={formatDateShortYear(orderedAt)} data-summary-row="ordered" />}
        <SummaryRow label={ticketsLabel} value={free ? "Free" : formatAudExact(amounts.subtotalCents)} />
        {!free && amounts.buyerFeeCents > 0 && <SummaryRow label="Booking fee" value={formatAudExact(amounts.buyerFeeCents)} />}
        {!free && support > 0 && <SummaryRow label={SUPPORT_LABEL} value={formatAudExact(support)} data-summary-row="support" />}
        <SummaryRow label={free ? "Total" : "Total paid"} value={free ? "Free" : formatAudExact(amounts.totalCents)} total />
      </dl>
      {support > 0 && <p className="body-s text-foreground">Thanks for supporting Sheltüh.</p>}
      {(free || notes) && (
        <div className="body-s flex flex-col gap-2 text-muted">
          {free && <p>No payment was taken, so there’s no tax invoice for this order.</p>}
          {notes}
        </div>
      )}
    </section>
  );
}

/**
 * The event's "Before you go" rows (lib/before-you-go.ts), as the ticket email boxes them: a 1px outline, the title,
 * then each row's label (IBM Plex Mono, in capitals by CSS) over its value. Plain text, escaped by React. Nothing
 * without rows.
 */
export function TicketBeforeYouGo({ items }: { items: readonly BeforeYouGoItem[] }) {
  const id = useId();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={`${id}-title`} data-ticket-before-you-go="" className="flex flex-col gap-4 rounded-control border border-foreground p-6">
      <h2 id={`${id}-title`} className="body-m font-semibold text-foreground">
        {BEFORE_YOU_GO_TITLE}
      </h2>
      <dl className="flex flex-col gap-3">
        {items.map((item, index) => (
          <div key={index} className="flex flex-col gap-0.5">
            <dt className="font-mono text-xs leading-4 break-words text-muted uppercase">{item.label}</dt>
            <dd className="body-s break-words text-foreground">{item.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
