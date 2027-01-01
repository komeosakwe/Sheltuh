import Link from "next/link";
import { ArrowRightIcon } from "@/components/home/icons";
import { buttonClass } from "@/components/ui/Button";
import InkBand from "@/components/home/InkBand";
import Strap from "@/components/ui/Strap";
import { PRICING_HREF } from "@/lib/plans";
import { OrganisersHeroPanel } from "../OrganisersHero";
import { ORGANISERS_TITLE_LINES, START_EYEBROW } from "../organisers-content";
import OrganiserCtaLink from "./OrganiserCtaLink";
import {
  FAQ_TITLE,
  LANDING_CTA,
  LANDING_HEADING,
  LANDING_INTRO,
  LANDING_TITLE_ID,
  landingFeatures,
  landingQuestions,
} from "./landing-content";

const FAQ_TITLE_ID = "organisers-faq-title";
const END_TITLE_ID = "organisers-end-title";

/**
 * /organisers, the For organisers page: the hero (the same panel as /organisers/apply's) with "Create your event",
 * the six things organisers get as cards (one column on phones, two from 640px, three from 1024px), the questions
 * (always open, so they're read without a click and are in the page's HTML), and a last "Create your event". Static,
 * the same for everyone: signed out, signed in, and approved organisers too (nothing here sends anyone on).
 */
export default function OrganisersLanding() {
  const features = landingFeatures(PRICING_HREF);
  const questions = landingQuestions();
  return (
    <>
      <OrganisersHeroPanel
        titleId={LANDING_TITLE_ID}
        titleClassName="display-m text-balance"
        title={LANDING_HEADING}
        lede={LANDING_INTRO}
        actions={
          <OrganiserCtaLink location="hero" className={buttonClass("signal", "md", "w-full sm:w-auto")}>
            {LANDING_CTA}
            <ArrowRightIcon className="size-4 shrink-0" />
          </OrganiserCtaLink>
        }
      />
      <div className="page-container">
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:mt-4 lg:grid-cols-3">
          {features.map((feature) => (
            <li key={feature.title} className="flex flex-col rounded-card border border-surface-border p-6 md:p-8">
              <h2 className="heading-h3 text-balance">{feature.title}</h2>
              <p className="mt-3 body-m text-muted">{feature.body}</p>
              {feature.link && (
                <Link
                  href={feature.link.href}
                  className="mt-2 flex min-h-11 w-fit items-center body-m text-foreground underline underline-offset-4"
                >
                  {feature.link.label}
                </Link>
              )}
            </li>
          ))}
        </ul>
      </div>

      {/* An ink band, between what organisers get and the questions (docs/design/motion.md, "Bands"). */}
      <InkBand className="mt-16 lg:mt-24" />

      <div className="page-container pb-16 md:pb-24">
        <section aria-labelledby={FAQ_TITLE_ID} className="mt-16 lg:mt-24 lg:grid lg:grid-cols-12 lg:gap-8">
          <h2 id={FAQ_TITLE_ID} className="heading-xl lg:col-span-4">
            {FAQ_TITLE}
          </h2>
          <div className="mt-8 border-b border-surface-border lg:col-span-8 lg:mt-0">
            {questions.map((item) => (
              <div key={item.question} className="border-t border-surface-border py-6">
                <h3 className="heading-h3 text-balance">{item.question}</h3>
                <p className="mt-2 body-m text-muted">{item.answer}</p>
              </div>
            ))}
          </div>
        </section>

        {/* --hover: cream on White, dark grey on Dark, as /organisers/apply's Start organising panel. */}
        <section aria-labelledby={END_TITLE_ID} className="mt-16 rounded-card bg-hover p-6 md:p-12 lg:mt-24">
          <Strap label={START_EYEBROW} rule={false} />
          <h2 id={END_TITLE_ID} className="mt-4 heading-xl text-balance">
            {ORGANISERS_TITLE_LINES.join(" ")}
          </h2>
          <OrganiserCtaLink location="end" className={buttonClass("signal", "md", "mt-8 w-full sm:w-auto")}>
            {LANDING_CTA}
            <ArrowRightIcon className="size-4 shrink-0" />
          </OrganiserCtaLink>
        </section>
      </div>
    </>
  );
}
