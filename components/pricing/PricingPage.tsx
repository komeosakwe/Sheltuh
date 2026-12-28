import OrganisersLink from "@/components/nav/OrganisersLink";
import { buttonClass } from "@/components/ui/Button";
import { describeBookingFeeShort } from "@/lib/fees";
import { formatAud } from "@/lib/format";
import { PRO_PRICE_CENTS } from "@/lib/plans";
import PlanCard from "./PlanCard";
import PlanComparison from "./PlanComparison";
import PlanPanel from "./PlanPanel";
import {
  ENTERPRISE_ACTION,
  ENTERPRISE_FEATURES,
  ENTERPRISE_MAILTO,
  ENTERPRISE_NOTE,
  ENTERPRISE_PRICE,
  PLAN_NAMES,
  PRO_ACTION,
  PRO_FEATURES,
  PRO_MAILTO,
  PRO_NOTE,
} from "./pricing-content";

/**
 * /pricing, the owner's "One plan at a time" design (Dec 2026). Free is the page itself: "Host for free.", the ticket
 * fee (always lib/fees.ts's, never typed here) and Start hosting. Beside it, the black card shows Pro or Enterprise,
 * one at a time (PlanCard). Under them, every plan against the other ticketing sites (PlanComparison).
 */
export default function PricingPage() {
  return (
    <div className="pricing-page">
      <div className="pricing-column mx-auto max-w-270 px-6 pb-16 md:pb-24">
        <div className="flex flex-wrap items-center gap-x-18 gap-y-10">
          <div className="flex grow basis-75 flex-col items-start gap-5.5">
            <h1 className="font-display pricing-title">Host for free.</h1>
            <p className="pricing-lede text-muted">
              {describeBookingFeeShort()} per paid ticket.
              <br />
              No fee on free tickets.
            </p>
            <OrganisersLink className={buttonClass("signal", "lg", "min-h-15 min-w-55 pricing-action text-lg squircle")}>
              Start hosting
            </OrganisersLink>
          </div>
          <PlanCard
            panels={{
              pro: (
                <PlanPanel
                  id="plan-pro"
                  name={PLAN_NAMES.pro}
                  figure={formatAud(PRO_PRICE_CENTS)}
                  note={PRO_NOTE}
                  features={PRO_FEATURES}
                  action={PRO_ACTION}
                  href={PRO_MAILTO}
                />
              ),
              enterprise: (
                <PlanPanel
                  id="plan-enterprise"
                  name={PLAN_NAMES.enterprise}
                  figure={ENTERPRISE_PRICE}
                  note={ENTERPRISE_NOTE}
                  features={ENTERPRISE_FEATURES}
                  action={ENTERPRISE_ACTION}
                  href={ENTERPRISE_MAILTO}
                />
              ),
            }}
          />
        </div>
        <PlanComparison />
      </div>
    </div>
  );
}
