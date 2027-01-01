import Link from "next/link";
import EventArt from "@/components/EventArt";
import { HOME_MARKETING_BUTTON, HOME_PRICING_LINK } from "@/components/marketing/marketing-content";
import { ButtonLink } from "@/components/ui/Button";
import { MARKETING_HREF, marketingPageEnabled } from "@/lib/marketing-flag";
import { ORGANISERS_HREF } from "@/lib/organiser-nav";
import { PRICING_HREF } from "@/lib/plans";
import { CREATORS_PHOTO } from "./home-content";
import { ArrowRightIcon } from "./icons";

/** The banner's line (the proposal's, word for word; true: an admin approves every organiser, §7). */
export const CREATORS_LINE = "Every organiser checked by a person · Only the good stuff";

/**
 * "Bring your event to life" (the proposal, redesign PR 3): the home's last section, a black
 * banner (an ink section, so its text and outline button invert) in both themes. The eyebrow,
 * the h2, the proposal's one line, the owner's photo of a singer on stage (CREATORS_PHOTO; decorative) and "List your event" to the
 * For organisers page. Stacked on phones (the words, the photo at 2:1, then the button: DOM order is
 * visual order, Round 2 §0); from 1024px one row, the photo (400px, 3:1) between the words and the button. In Dark a 1px inset white edge keeps the black banner
 * off the black page.
 *
 * With the marketing page on (NEXT_PUBLIC_MARKETING_PAGE, lib/marketing-flag.ts) the button's place holds two, "List
 * your event" and "Enquire now" (to /marketing), side by side where they fit and wrapping where they don't,
 * stacked at the same width from 1024px, with a small "See pricing" link under them. The order and rows are unchanged.
 */
export default function CreatorsCard({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="home-creators" className={className}>
      <div
        data-surface="ink"
        className="flex flex-col gap-6 overflow-hidden rounded-card p-6 md:p-8 lg:flex-row lg:items-center lg:gap-8 lg:px-12 dark:outline dark:-outline-offset-1 dark:outline-foreground"
      >
        <div className="flex flex-col gap-2 lg:flex-1">
          <p className="eyebrow text-muted">For organisers</p>
          <h2 id="home-creators" className="heading-section-l text-balance">
            Bring your event to life
          </h2>
          <p className="body-s font-medium text-muted">{CREATORS_LINE}</p>
        </div>
        <div aria-hidden="true" className="overflow-hidden rounded-card lg:w-100 lg:shrink-0">
          <EventArt
            poster={CREATORS_PHOTO.poster}
            imageUrl={CREATORS_PHOTO.imageUrl}
            imageFocus={CREATORS_PHOTO.imageFocus}
            title=""
            sizes="(min-width: 1024px) 400px, 100vw"
            className="aspect-[2/1] w-full lg:aspect-[3/1]"
          />
        </div>
        {marketingPageEnabled() ? (
          <div data-creators-actions="" className="flex flex-col items-start gap-3 lg:shrink-0 lg:items-stretch">
            <div className="flex flex-wrap gap-3 lg:flex-col">
              <ButtonLink href={ORGANISERS_HREF} variant="outline">
                List your event
                <ArrowRightIcon className="size-4 shrink-0" />
              </ButtonLink>
              <ButtonLink href={MARKETING_HREF} variant="outline">
                {HOME_MARKETING_BUTTON}
              </ButtonLink>
            </div>
            <Link
              href={PRICING_HREF}
              className="flex min-h-6 w-fit items-center body-s font-medium text-muted underline underline-offset-4 hover:text-foreground pointer-coarse:min-h-11"
            >
              {HOME_PRICING_LINK}
            </Link>
          </div>
        ) : (
          <ButtonLink href={ORGANISERS_HREF} variant="outline" className="self-start lg:self-auto">
            List your event
            <ArrowRightIcon className="size-4 shrink-0" />
          </ButtonLink>
        )}
      </div>
    </section>
  );
}
