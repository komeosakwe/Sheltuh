import type { ReactNode } from "react";
import OrganisersLink from "@/components/nav/OrganisersLink";
import { buttonClass } from "@/components/ui/Button";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { describeBookingFeeShort } from "@/lib/fees";
import {
  ENTERPRISE_FEATURES,
  ENTERPRISE_MAILTO,
  ENTERPRISE_PRICE,
  ENTERPRISE_STATUS,
  FREE_HIGHLIGHTS,
  FREE_PRICE,
  FREE_STATUS,
  PRO_FEATURES,
  PRO_MAILTO,
  PRO_PRICE,
  PRO_STATUS,
  type PlannedFeature,
} from "./pricing-content";

const BAND = "rounded-card p-6 md:p-10 lg:grid lg:grid-cols-12 lg:gap-8 lg:p-12";
const STATUS = "inline-block rounded-badge px-3 py-1.5 font-mono text-sm leading-5";
const ACTION = "w-full sm:w-auto";

/** The three plans, one band each, stepping down in size: what's live first and largest, then what's planned. */
export default function PlanBands({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-col gap-4 ${className}`.trim()}>
      <section aria-labelledby="plan-free" data-surface="signal" className={BAND}>
        <div className="flex flex-col items-start lg:col-span-5">
          <p className={`${STATUS} bg-foreground text-background`}>{FREE_STATUS}</p>
          <h2 id="plan-free" className="mt-6 display-xl">
            Free
          </h2>
          <p className="mt-2 heading-h1">{FREE_PRICE}</p>
          <p className="mt-4 max-w-sm body-m font-medium">
            {describeBookingFeeShort()} per paid ticket. No fee on free tickets.
          </p>
          <OrganisersLink className={buttonClass("solid", "lg", `mt-8 ${ACTION}`)}>Start hosting</OrganisersLink>
        </div>
        <div className="mt-10 lg:col-span-7 lg:mt-0">
          <ul className="border-b border-foreground">
            {FREE_HIGHLIGHTS.map((feature) => (
              <li key={feature} className="border-t border-foreground py-3 heading-h4 md:py-4">
                {feature}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <PlannedBand
        id="plan-pro"
        name={<span className="display-l">Pro</span>}
        status={<p className={`${STATUS} bg-signal text-signal-foreground`}>{PRO_STATUS}</p>}
        price={PRO_PRICE}
        note="Planned price. Prices may change before launch."
        action="Tell me when it’s ready"
        href={PRO_MAILTO}
        intro="We’re planning reports for hosts who run events regularly. You can’t buy or use Pro yet. Everything in Free stays free."
        features={PRO_FEATURES}
        ink
      />
      <PlannedBand
        id="plan-enterprise"
        name={<span className="display-m">Enterprise</span>}
        status={<p className={`${STATUS} border-control border-foreground`}>{ENTERPRISE_STATUS}</p>}
        price={ENTERPRISE_PRICE}
        action="Talk to us"
        href={ENTERPRISE_MAILTO}
        intro="For venues and hosts with many events. You can’t buy or use Enterprise yet, so tell us what you’d need."
        features={ENTERPRISE_FEATURES}
      />
    </div>
  );
}

/** A plan that isn't available yet: its status, what's planned, and an email to support as its only action. */
function PlannedBand({
  id,
  name,
  status,
  price,
  note,
  action,
  href,
  intro,
  features,
  ink = false,
}: {
  id: string;
  name: ReactNode;
  status: ReactNode;
  price: string;
  note?: string;
  action: string;
  href: string;
  intro: string;
  features: readonly PlannedFeature[];
  ink?: boolean;
}) {
  return (
    <section
      aria-labelledby={id}
      data-surface={ink ? "ink" : undefined}
      data-ink-lift={ink ? "" : undefined}
      className={`${BAND} ${ink ? "" : "border-control border-foreground"}`.trim()}
    >
      <div className="flex flex-col items-start lg:col-span-5">
        {status}
        <h2 id={id} className="mt-6">
          {name}
        </h2>
        <p className="mt-2 heading-h2">{price}</p>
        {note && <p className="mt-2 body-m text-muted">{note}</p>}
        <a href={href} className={buttonClass("outline", "lg", `mt-8 ${ACTION}`)}>
          {action}
        </a>
        <p className="mt-3 body-s wrap-anywhere text-muted">Opens an email to {SUPPORT_EMAIL}</p>
      </div>
      <div className="mt-10 lg:col-span-7 lg:mt-0">
        <p className="max-w-xl body-l font-medium">{intro}</p>
        <h3 className="mt-8 font-mono text-sm leading-5">Planned</h3>
        <ul className={`mt-3 grid gap-x-8 ${features.length > 3 ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
          {features.map((feature) => (
            <li key={feature.title} className="border-t border-surface-border py-4">
              <p className="heading-h4">{feature.title}</p>
              <p className="mt-1 body-m text-muted">{feature.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
