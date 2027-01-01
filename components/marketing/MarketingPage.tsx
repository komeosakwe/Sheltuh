import { ArrowRightIcon } from "@/components/home/icons";
import { OrganisersHeroPanel } from "@/components/organisers/OrganisersHero";
import PlanTick from "@/components/pricing/PlanTick";
import { buttonClass } from "@/components/ui/Button";
import Strap from "@/components/ui/Strap";
import { formatAud } from "@/lib/format";
import MarketingEnquiryForm from "./MarketingEnquiryForm";
import {
  ENQUIRY_EYEBROW,
  ENQUIRY_ID,
  ENQUIRY_INTRO,
  ENQUIRY_TITLE,
  MARKETING_CTA,
  MARKETING_HEADING,
  MARKETING_INTRO,
  MARKETING_SERVICES,
  MARKETING_STEPS,
  MARKETING_TITLE_ID,
  PRICE_ON_REQUEST,
  SERVICES_EYEBROW,
  SERVICES_TITLE,
  STEPS_EYEBROW,
  STEPS_TITLE,
  type MarketingService,
} from "./marketing-content";

const SERVICES_TITLE_ID = "marketing-services-title";
const STEPS_TITLE_ID = "marketing-steps-title";
const ENQUIRY_TITLE_ID = "marketing-enquiry-title";

/**
 * Small orange text is only for black (orange text fails on white, 3.4:1): the step numbers are muted on the White
 * theme and orange on Dark, as /organisers/apply's (OrganisersSections).
 */
const ACCENT_TEXT = "text-muted dark:text-signal";

/** "From A$…" once the owner sets a price, "Price on request" until then (always lib/format.ts's money). */
export function servicePrice(service: Pick<MarketingService, "priceFromCents">): string {
  return service.priceFromCents === null ? PRICE_ON_REQUEST : `From ${formatAud(service.priceFromCents)}`;
}

/**
 * /marketing, "Marketing for your event" (a preview behind NEXT_PUBLIC_MARKETING_PAGE: lib/marketing-flag.ts). In
 * /organisers' style: the same black hero panel (eyebrow, h1, one line, "Enquire now" to the form), the four services
 * as cards (one column on phones, two from 640px, four from 1280px), the three steps, and the enquiry form in the
 * cream panel. Static; the form is the only client part. All copy: marketing-content.ts.
 */
export default function MarketingPage() {
  return (
    <>
      <OrganisersHeroPanel
        titleId={MARKETING_TITLE_ID}
        titleClassName="display-m text-balance"
        title={MARKETING_HEADING}
        lede={MARKETING_INTRO}
        actions={
          <a href={`#${ENQUIRY_ID}`} className={buttonClass("signal", "md", "w-full sm:w-auto")}>
            {MARKETING_CTA}
            <ArrowRightIcon className="size-4 shrink-0" />
          </a>
        }
      />
      <div className="page-container pb-16 md:pb-24">
        <section aria-labelledby={SERVICES_TITLE_ID} className="mt-16 lg:mt-24">
          <Strap label={SERVICES_EYEBROW} rule={false} />
          <h2 id={SERVICES_TITLE_ID} className="mt-4 heading-xl text-balance">
            {SERVICES_TITLE}
          </h2>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:mt-12 xl:grid-cols-4">
            {MARKETING_SERVICES.map((service) => (
              <li key={service.title} data-marketing-service="" className="flex flex-col rounded-card border border-surface-border p-6 md:p-8">
                <h3 className="heading-h3 text-balance">{service.title}</h3>
                <p className="mt-3 body-m text-muted">{service.body}</p>
                <ul className="mt-6 mb-8 flex flex-col gap-3.5 body-m">
                  {service.points.map((point) => (
                    <li key={point} className="flex items-start gap-3">
                      {/* The tick sits on the first line's middle (24px lines, 18px tick). */}
                      <span className="mt-0.75 flex">
                        <PlanTick />
                      </span>
                      <span className="min-w-0">{point}</span>
                    </li>
                  ))}
                </ul>
                <p data-service-price="" className="mt-auto border-t border-surface-border pt-4 body-s font-medium">
                  {servicePrice(service)}
                </p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby={STEPS_TITLE_ID} className="mt-16 lg:mt-24">
          <Strap label={STEPS_EYEBROW} rule={false} />
          <h2 id={STEPS_TITLE_ID} className="mt-4 heading-xl text-balance">
            {STEPS_TITLE}
          </h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3 md:gap-x-6 lg:mt-12">
            {MARKETING_STEPS.map((step, i) => (
              <li key={step.title} className="border-t-2 border-foreground pt-6">
                <span aria-hidden="true" className={`mono-s ${ACCENT_TEXT}`}>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="mt-4 heading-h3">{step.title}</h3>
                <p className="mt-2 body-m text-muted">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* --hover: cream on White, dark grey on Dark, as /organisers/apply's Start organising panel. */}
        <section
          id={ENQUIRY_ID}
          aria-labelledby={ENQUIRY_TITLE_ID}
          className="mt-16 rounded-card bg-hover p-6 md:p-12 lg:mt-24 lg:grid lg:grid-cols-12 lg:gap-8"
        >
          <div className="lg:col-span-5">
            <Strap label={ENQUIRY_EYEBROW} rule={false} />
            <h2 id={ENQUIRY_TITLE_ID} className="mt-4 heading-xl text-balance">
              {ENQUIRY_TITLE}
            </h2>
            <p className="mt-4 body-m text-muted">{ENQUIRY_INTRO}</p>
          </div>
          <div className="mt-8 lg:col-span-7 lg:mt-0">
            <MarketingEnquiryForm />
          </div>
        </section>
      </div>
    </>
  );
}
