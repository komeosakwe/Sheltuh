import Image from "next/image";
import type { ReactNode } from "react";
import Strap from "@/components/ui/Strap";
import { buttonClass } from "@/components/ui/Button";
import { ArrowRightIcon } from "@/components/home/icons";
import {
  HOW_IT_WORKS_ID,
  ORGANISERS_EYEBROW,
  ORGANISERS_HERO_PHOTO,
  ORGANISERS_LEDE,
  ORGANISERS_TITLE_LINES,
  START_ID,
} from "./organisers-content";

/**
 * The For organisers hero panel, shared by /organisers and /organisers/apply: a black panel with the eyebrow, the
 * h1 (Display: Bootzy, in capitals), the lede, the page's actions and a licensed photo, inset 16px from the panel's
 * right edge. Full width under the header on phones and tablets, a rounded panel inside the page margins from 1024px.
 * In Dark the panel lifts off the black page (data-ink-lift, globals.css: the --hover fill).
 */
export function OrganisersHeroPanel({
  titleId,
  title,
  titleClassName,
  lede,
  actions,
}: {
  titleId: string;
  title: ReactNode;
  /** The h1's type style and any nudges (display-l on /organisers/apply's two short lines). */
  titleClassName: string;
  lede: string;
  actions: ReactNode;
}) {
  return (
    <div className="lg:page-container lg:pt-8">
      <section aria-labelledby={titleId} data-surface="ink" data-ink-lift="" className="overflow-hidden lg:rounded-card">
        <div className="px-4 py-12 md:px-8 md:py-16 lg:grid lg:grid-cols-2 lg:items-center lg:gap-12 lg:py-16 lg:pr-4 lg:pl-16">
          <div className="min-w-0">
            <Strap label={ORGANISERS_EYEBROW} rule={false} className="text-signal" />
            <h1 id={titleId} className={`mt-6 break-words ${titleClassName}`}>
              {title}
            </h1>
            <p className="mt-6 body-l font-medium">{lede}</p>
            <div className="mt-8 flex flex-col gap-4 sm:flex-row">{actions}</div>
          </div>
          <div className="relative mt-12 aspect-4/3 overflow-hidden rounded-card bg-surface lg:mt-0">
            <Image
              src={ORGANISERS_HERO_PHOTO}
              alt=""
              fill
              preload
              sizes="(min-width: 1440px) 600px, (min-width: 1024px) 42vw, 100vw"
              className="object-cover"
            />
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * /organisers/apply's hero (the owner's mock, redesign PR 6): the h1 "Your event. Your community." in display-l (as
 * Community's h1), "Get started" (the page's one orange action, to the Start organising panel) and "See how it works"
 * (to the four steps). Plain in-page links, so the browser moves focus with the scroll.
 */
export default function OrganisersHero() {
  const [first, second] = ORGANISERS_TITLE_LINES;
  return (
    <OrganisersHeroPanel
      titleId="organisers-title"
      // On phones the h1 runs 12px into the panel's right padding, so "Your community." (368px) stays on one line at 390.
      titleClassName="display-l max-md:-mr-3"
      title={
        <>
          <span className="block">{first}</span> <span className="block">{second}</span>
        </>
      }
      lede={ORGANISERS_LEDE}
      actions={
        <>
          <a href={`#${START_ID}`} className={buttonClass("signal", "md", "w-full sm:w-auto")}>
            Get started
            <ArrowRightIcon className="size-4 shrink-0" />
          </a>
          <a href={`#${HOW_IT_WORKS_ID}`} className={buttonClass("outline", "md", "w-full sm:w-auto")}>
            See how it works
          </a>
        </>
      }
    />
  );
}
