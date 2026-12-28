import BrandU from "@/components/brand/BrandU";
import Strap from "@/components/ui/Strap";
import FreeFeatures from "./FreeFeatures";
import PlanBands from "./PlanBands";
import PlanComparison from "./PlanComparison";
import PricingQuestions from "./PricingQuestions";
import TicketFee from "./TicketFee";
import { PRICING_LEDE } from "./pricing-content";

/**
 * /pricing, the host plans: the question in Display, the three plans as full-width bands (Free in Signal Orange, the
 * page's one orange section; Pro in ink; Enterprise outlined), the ticket fee, everything in Free, what Pro and Enterprise
 * would add, and four questions.
 */
export default function PricingPage() {
  return (
    <div className="page-container pt-10 pb-16 md:pt-16 md:pb-24">
      <header className="lg:grid lg:grid-cols-12 lg:items-end lg:gap-8">
        <div className="lg:col-span-8">
          <Strap label="Pricing for hosts" rule={false} />
          <h1 className="mt-6 display-xl">
            <BrandU spoken="What does it cost you?">
              What does it{" "}
              <span className="relative inline-block whitespace-nowrap">
                cost Ü?
                <Scribble />
              </span>
            </BrandU>
          </h1>
        </div>
        <p className="mt-10 max-w-xl body-l font-medium lg:col-span-4 lg:mt-0">{PRICING_LEDE}</p>
      </header>
      <PlanBands className="mt-12 md:mt-16" />
      <TicketFee className="mt-16 lg:mt-24" />
      <FreeFeatures className="mt-16 lg:mt-24" />
      <PlanComparison className="mt-16 lg:mt-24" />
      <PricingQuestions className="mt-16 lg:mt-24" />
    </div>
  );
}

/** A loose hand-drawn underline in Signal Orange (docs/design/brand-guidelines.md, "Graphic language"). Decorative. */
function Scribble() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 320 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="absolute top-full left-0 -mt-1 h-auto w-full text-signal md:-mt-2"
    >
      <path d="M4 13C70 5 178 3 314 7c-88 1-176 4-238 13 58-4 118-5 172-3" />
    </svg>
  );
}
