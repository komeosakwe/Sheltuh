import { calculateBookingFeeCents, calculateOrderSummary, describeBookingFee, describeBookingFeeShort } from "@/lib/fees";
import { formatAud } from "@/lib/format";
import type { FeePolicy } from "@/lib/types";

/** The worked example's ticket price. */
const EXAMPLE_CENTS = 2500;

/** What the buyer pays and the host gets for one example ticket, by who covers the fee. */
function example(policy: FeePolicy) {
  const fee = calculateBookingFeeCents(EXAMPLE_CENTS);
  return {
    buyerPays: formatAud(calculateOrderSummary(EXAMPLE_CENTS, 1, policy).totalCents),
    hostGets: formatAud(policy === "buyer-pays" ? EXAMPLE_CENTS : EXAMPLE_CENTS - fee),
  };
}

const EXAMPLES: readonly { title: string; policy: FeePolicy }[] = [
  { title: "Your buyer covers the fee", policy: "buyer-pays" },
  { title: "You cover the fee", policy: "organiser-absorbs" },
];

/** The ticket fee, the same on every plan, with a worked example. Every number comes from lib/fees.ts. */
export default function TicketFee({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="ticket-fee-title" className={`lg:grid lg:grid-cols-12 lg:gap-8 ${className}`.trim()}>
      <div className="lg:col-span-5">
        <h2 id="ticket-fee-title" className="heading-xl text-balance">
          One ticket fee on every plan
        </h2>
        <p className="mt-4 max-w-md body-l font-medium text-muted">
          The ticket fee is the same on Free, Pro and Enterprise. Free tickets have no fee.
        </p>
      </div>
      <div className="mt-8 lg:col-span-7 lg:mt-0">
        <p className="figure-xl whitespace-nowrap">{describeBookingFeeShort()}</p>
        <p className="mt-2 body-m font-medium text-muted">{describeBookingFee()}</p>
        <h3 className="mt-8 font-mono text-sm leading-5">Example: a {formatAud(EXAMPLE_CENTS)} ticket</h3>
        <div className="mt-3 grid gap-x-8 sm:grid-cols-2">
          {EXAMPLES.map(({ title, policy }) => {
            const { buyerPays, hostGets } = example(policy);
            return (
              <div key={policy} className="border-t border-foreground py-4">
                <h4 className="heading-h4">{title}</h4>
                <dl className="mt-3 flex flex-col gap-1 body-m">
                  <div className="flex justify-between gap-4">
                    <dt>Buyer pays</dt>
                    <dd className="font-mono">{buyerPays}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt>You get</dt>
                    <dd className="font-mono">{hostGets}</dd>
                  </div>
                </dl>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
