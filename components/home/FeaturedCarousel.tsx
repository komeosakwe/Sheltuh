"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import EventArt from "@/components/EventArt";
import { useClipViewer } from "@/components/events/ClipViewer";
import { ButtonLink } from "@/components/ui/Button";
import EventGoing from "@/components/ui/EventGoing";
import { useMotionOk } from "@/components/ui/useMotionOk";
import { cardCta, categoryLabel, slideFacts } from "@/lib/event-card";
import { cardTitle, datesLabel } from "@/lib/event-group";
import { FEATURED_MAX } from "@/lib/home-sections";
import { BANNER_COVER_PHOTO_SIZES, BANNER_PHOTO_SIZES } from "@/lib/responsive-image";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import type { SheltuhEvent } from "@/lib/types";
import BannerSlogan from "./BannerSlogan";
import { HOME_ORGANISERS_SLIDE } from "./home-content";
import { ArrowRightIcon, PauseIcon, PlayIcon } from "./icons";

/** How long each slide shows before the next, while it plays (WCAG 2.2.2: over 5s, so it has a Pause). */
export const CAROUSEL_INTERVAL_MS = 6000;
/**
 * At most this many event slides (the 1203 dev notes: slides 1–3 are featured events, then For organisers). Fewer than
 * lib/home-sections.ts picks (FEATURED_MAX), which also feeds the swipe feed: that keeps its five.
 */
export const CAROUSEL_MAX = Math.min(3, FEATURED_MAX);
/** A scroll that has had no event for this long has ended (engines without `scrollend`). */
const SCROLL_REST_MS = 150;
/** The carousel's own scroll has arrived within this much of its target (FeaturedCarousel ownScrollRef)… */
const OWN_SCROLL_SLACK_PX = 8;
/**
 * …or once it has made no headway towards it for this long, so a glide that stops short can't keep a swipe from
 * counting. Headway, not time from the start: a long glide (back from the last slide to the first, 3 slides wide on a
 * desktop) takes longer than this, and its tail mustn't read as a swipe that stops it.
 */
const OWN_SCROLL_MAX_MS = 1000;
/** The For organisers slide's key (event ids are UUIDs or sample slugs, never this). */
const ORGANISERS_KEY = "for-organisers";

/**
 * The banner's padding (the 1203 frames): 48 top and bottom, 64 at the sides from 1280px; 40 / 32 at 1024px; 32 at
 * 768px; 24 top, 56 bottom (room for the dots) and 16 at the sides below 768px. The slogan over the slides
 * (components/home/HomeBanner.tsx) takes the same top and sides.
 */
export const BANNER_PADDING = "px-4 pt-6 pb-14 md:p-8 lg:px-8 lg:py-10 xl:px-16 xl:py-12";

/**
 * Where the photo's subject sits when the event has no `imageFocus` (Round 2 §1.1): the middle on
 * phones, a little higher on wider crops, so subjects stay above the text at the bottom.
 */
const FOCUS_DEFAULTS = "object-[50%_50%] sm:object-[50%_40%] lg:object-[50%_35%]";

/** The whole photo (bannerFit "whole"): at the top of a phone's tall slide, clear of the words below it; centred from 640px. */
export const WHOLE_PHOTO_POSITION = "max-sm:object-top";

/** The ticket action and Get started: Buy tickets M (48, 16 Medium, an 18px arrow) below 1440px, L (56, 18, 20) from it. */
const CTA = "shrink-0 font-medium min-[90rem]:min-h-14 min-[90rem]:text-lg";
const CTA_ARROW = "size-4.5 shrink-0 min-[90rem]:size-5";

/** True once rendering in the browser (false on the server and while hydrating), so Pause/Play shows only once it can be right. */
const noSubscription = () => () => {};
const useInBrowser = () => useSyncExternalStore(noSubscription, () => true, () => false);

type Slide =
  | { kind: "event"; key: string; name: string; event: SheltuhEvent }
  | { kind: "organisers"; key: string; name: string };

/**
 * The home's featured banner (Latte's final 1203 frames, "A · Slogan on banner · full bleed", and their dev notes
 * 953:7882): full bleed, a fixed height (components/home/HomeBanner.tsx), one slide at a time. Slides 1–3 are featured
 * events (the page's Popular right now from real trending data, else Coming up: `title` names it for screen readers),
 * the last is For organisers. Each slide is its photo, cropped to cover (or, when the event's banner fit is "whole",
 * the whole photo on its blurred backdrop), under the frames' two black gradients over the whole slide (banner-shade;
 * no blur, no scrim box), with the slogan's space kept free at its top (BannerSlogan's spacer: the real slogan sits
 * over the slides, the same on each) and its words at the bottom, in one row: on the left the category (white: small
 * orange text fails over the shade on a bright photo, brand-supplement.md §1.1), the title (banner-title, as entered)
 * and "date · venue" (banner-meta), 8px apart; on the right the event's own ticket action (Buy tickets, Free tickets,
 * Choose seats or Join waitlist, as its card would say; none when there's nothing to buy yet), bottom-aligned with the
 * date line. Below 768px the words take the width beside it.
 *
 * The whole slide opens the event: the title's link is stretched over it (`::after`), and the ticket
 * action is a sibling raised above it (z-10), never nested in the link. Hovering the slide underlines
 * the title; keyboard focus on it does too, with the global ring (white in ink). The For organisers slide's one link
 * is Get started, stretched over it the same way.
 *
 * It advances by itself every CAROUSEL_INTERVAL_MS, looping, while it plays, the tab is visible, and nothing holds
 * it: a mouse over the slides (not over the controls; and not once the visitor has pressed Play, after which it plays
 * wherever the mouse rests), focus in it (other than on Pause/Play), or the page's clip viewer open. It starts playing
 * where motion is welcome and paused under reduced motion, where Play still starts it (each move then a jump, not a
 * glide). Play moves to the next slide at once, then carries on. Pause/Play stops and restarts it; a dot per
 * slide moves to it and stops it (the visitor has taken over). A swipe moves it too (native scroll snapping) and stops it.
 * Moving never takes focus anywhere. The WAI carousel pattern: a region with
 * `aria-roledescription="carousel"`, each slide a labelled group ("2 of 4"), the slides' live
 * region off while it plays (so it isn't announced every few seconds) and polite otherwise.
 * Slides out of view are inert: out of the tab order and hidden from assistive tech.
 *
 * The controls, bare on the photo as the frames draw them: the dots at the bottom centre (the current one a 28 × 8px
 * orange bar, the rest 8px white squares, radius 8), each in a 44px target 12px from the bottom edge below 1024px or
 * with a touch screen (brand-supplement.md §1.4; the dots 30px up, in the banner's 56px bottom padding) and a 24px one
 * 24px from it from 1024px with a fine pointer (WCAG 2.5.8, so they sit 16px apart rather than the frames' 8);
 * Pause/Play (WCAG 2.2.2), a small white icon in its own target (44px, or 24px as the dots') just left of the dots. Before the slides in the DOM (tab order: Pause, the dots, the title, the ticket action). A
 * touch on it (other than on Pause/Play), or a swipe or any scroll the carousel didn't make, stops it; new slides start
 * again from the first.
 */
export default function FeaturedCarousel({
  id,
  title,
  events,
  now,
  className = "",
}: {
  /** The section's heading id. */
  id: string;
  /** The section's name ("Popular right now", "Coming up", or with no events "For organisers"), a visually hidden h2. */
  title: string;
  /** The featured events (the first CAROUSEL_MAX are shown); none leaves the For organisers slide alone. */
  events: SheltuhEvent[];
  now: Date;
  className?: string;
}) {
  const slides: Slide[] = [
    ...events.slice(0, CAROUSEL_MAX).map((event): Slide => ({ kind: "event", key: event.id, name: cardTitle(event), event })),
    { kind: "organisers", key: ORGANISERS_KEY, name: HOME_ORGANISERS_SLIDE.title },
  ];
  const count = slides.length;
  const trackId = `${id}-slides`;
  const trackRef = useRef<HTMLDivElement>(null);
  const motionOk = useMotionOk();
  const clipViewer = useClipViewer();
  const [index, setIndex] = useState(0);
  const inBrowser = useInBrowser();
  /** The visitor's own say (Pause/Play, or taking over): null until they have one, when it plays only if motion is welcome. */
  const [chosen, setChosen] = useState<boolean | null>(null);
  const playing = chosen ?? motionOk;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const indexRef = useRef(0);
  /**
   * Where the carousel is scrolling the track itself (goTo, or back to the first slide), in px; how far off it still was
   * at its nearest yet, and when it got there (each scroll that brings it closer moves both on); null when it isn't
   * scrolling. Its scroll isn't the visitor's until it gets there: a smooth glide on a busy device can pause longer than
   * SCROLL_REST_MS, and the rest of it mustn't read as a swipe. Within OWN_SCROLL_SLACK_PX (slides can be fractional
   * pixels wide) or after OWN_SCROLL_MAX_MS without getting any closer, it counts as arrived either way. A swipe back the
   * other way doesn't bring it closer, so it still counts as the visitor's once that window ends.
   */
  const ownScrollRef = useRef<{ left: number; gap: number; since: number } | null>(null);
  // New slides (the saved suburb changed the order, or a reload): start again from the first.
  const idsKey = slides.map((slide) => slide.key).join("|");
  const [shownIds, setShownIds] = useState(idsKey);
  if (shownIds !== idsKey) {
    setShownIds(idsKey);
    setIndex(0);
  }
  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    const track = trackRef.current;
    if (track && typeof track.scrollTo === "function" && track.scrollLeft !== 0) {
      ownScrollRef.current = { left: 0, gap: track.scrollLeft, since: Date.now() };
      track.scrollTo({ left: 0, behavior: "auto" });
    }
  }, [idsKey]);

  const moving = playing && count > 1;
  // A mouse over the slides holds it only while it plays by itself: once the visitor has pressed Play, it plays where
  // the mouse rests (the banner is most of a desktop's screen, so the mouse is nearly always over it after the press).
  const holdOnHover = hovered && chosen !== true;
  const advancing = moving && !holdOnHover && !focused && !(clipViewer?.isOpen ?? false);

  function goTo(next: number) {
    const target = ((next % count) + count) % count;
    setIndex(target);
    indexRef.current = target;
    const track = trackRef.current;
    if (track && typeof track.scrollTo === "function") {
      ownScrollRef.current = { left: target * track.clientWidth, gap: Math.abs(track.scrollLeft - target * track.clientWidth), since: Date.now() };
      track.scrollTo({ left: target * track.clientWidth, behavior: motionOk ? "smooth" : "auto" });
    }
  }

  useVisibleInterval(() => goTo(indexRef.current + 1), CAROUSEL_INTERVAL_MS, { enabled: advancing });

  // A swipe (or any scroll the carousel didn't make) is the visitor taking over: it stops, and the
  // slide it settles on is the current one.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      const own = ownScrollRef.current;
      if (own && Math.abs(track.scrollLeft - own.left) > OWN_SCROLL_SLACK_PX) {
        const left = own.since + OWN_SCROLL_MAX_MS - Date.now();
        // Still on its way to the carousel's own target: not settled yet. Look again when its window ends,
        // in case nothing scrolls after this (a swipe that cut it short has already had its scrollend).
        if (left > 0) {
          if (timer !== undefined) clearTimeout(timer);
          timer = setTimeout(settle, left);
          return;
        }
        // Its window is over and it isn't where the carousel sent it: the visitor took over.
        setChosen(false);
      }
      ownScrollRef.current = null;
      if (track.clientWidth <= 0) return;
      const nearest = Math.min(count - 1, Math.max(0, Math.round(track.scrollLeft / track.clientWidth)));
      if (nearest !== indexRef.current) {
        indexRef.current = nearest;
        setIndex(nearest);
      }
    };
    const onScroll = () => {
      const own = ownScrollRef.current;
      if (own) {
        // Still getting closer to where the carousel sent it: still its own glide, however long that takes.
        const gap = Math.abs(track.scrollLeft - own.left);
        if (gap < own.gap) {
          own.gap = gap;
          own.since = Date.now();
        } else if (Date.now() - own.since >= OWN_SCROLL_MAX_MS) ownScrollRef.current = null;
      }
      if (ownScrollRef.current === null) setChosen(false);
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(settle, SCROLL_REST_MS);
    };
    track.addEventListener("scroll", onScroll, { passive: true });
    track.addEventListener("scrollend", settle);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      track.removeEventListener("scroll", onScroll);
      track.removeEventListener("scrollend", settle);
    };
  }, [count]);

  // Focus anywhere in it holds it, except on Pause/Play (Play pressed from the keyboard plays: the WAI
  // carousel pattern); leaving lets it carry on.
  function handleFocus(event: FocusEvent<HTMLElement>) {
    setFocused(!(event.target instanceof Element && event.target.closest("[data-carousel-rotation]")));
  }
  function handleBlur(event: FocusEvent<HTMLElement>) {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) setFocused(false);
  }
  // A mouse over the slides holds it (not over the controls, which sit over them but outside the track: a mouse
  // pressing Play is still on it); a touch on it (a tap, the start of a swipe) stops it: the visitor has taken over.
  // Not a touch on Pause/Play, though: that press is its own, and stopping it first would make a tap on Pause play.
  function handlePointer(event: PointerEvent<HTMLElement>, over: boolean) {
    if (event.pointerType === "mouse") setHovered(over);
  }
  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.closest("[data-carousel-rotation]")) return;
    if (event.pointerType === "touch" || event.pointerType === "pen") setChosen(false);
  }

  return (
    <section
      aria-labelledby={id}
      aria-roledescription="carousel"
      data-home-section=""
      data-featured-carousel=""
      // Try again's focus lands here (it's the first section): the whole carousel is outlined.
      data-home-focus=""
      tabIndex={-1}
      className={`relative flex min-w-0 flex-col ${className}`.trim()}
      onFocus={handleFocus}
      onPointerDown={handlePointerDown}
      onBlur={handleBlur}
    >
      <h2 id={id} tabIndex={-1} className="sr-only">
        {title}
      </h2>
      {/* Before the slides in the DOM (the WAI carousel pattern: the controls come first, Pause/Play first of them).
          White in both themes, with white focus rings (--foreground re-pointed at paper). */}
      {count > 1 && (
        <div
          data-carousel-controls=""
          className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center [--foreground:var(--paper)] lg-fine:bottom-6"
        >
          {inBrowser && (
            <button
              type="button"
              data-carousel-rotation=""
              aria-label={playing ? "Pause carousel" : "Play carousel"}
              aria-controls={trackId}
              onClick={() => {
                setChosen(!playing);
                // Play moves on at once, so the press is seen to work; then every CAROUSEL_INTERVAL_MS as usual.
                if (!playing && count > 1) goTo(indexRef.current + 1);
              }}
              className="absolute top-0 right-full flex size-11 items-center justify-center rounded-control text-paper lg-fine:mr-1 lg-fine:size-6"
            >
              {playing ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
            </button>
          )}
          <ul className="flex items-center" aria-label="Slides">
            {slides.map((slide, i) => (
              <li key={slide.key} className="flex">
                <button
                  type="button"
                  aria-label={`Slide ${i + 1}: ${slide.name}`}
                  aria-current={i === index ? "true" : undefined}
                  aria-controls={trackId}
                  onClick={() => {
                    setChosen(false);
                    goTo(i);
                  }}
                  className="flex h-11 min-w-11 items-center justify-center rounded-control px-2 lg-fine:h-6 lg-fine:min-w-0"
                >
                  <span
                    aria-hidden="true"
                    className={`block h-2 rounded-dot motion-safe:transition-all motion-safe:duration-200 ${i === index ? "w-7 bg-signal" : "w-2 bg-paper"}`}
                  />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div
        ref={trackRef}
        id={trackId}
        aria-live={advancing ? "off" : "polite"}
        onPointerEnter={(event) => handlePointer(event, true)}
        onPointerLeave={(event) => handlePointer(event, false)}
        className="no-scrollbar flex flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain"
      >
        {slides.map((slide, i) => (
          <div
            key={slide.key}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${count}`}
            data-slide=""
            data-current={i === index ? "" : undefined}
            inert={i !== index}
            // The ink scope paints black under the photo (its loading backdrop too) and turns the words white.
            data-surface="ink"
            // As tall as the banner, or taller when its words need more room (a long title at 320px, 200% text).
            className={`group/slide relative isolate flex w-full shrink-0 snap-start flex-col ${BANNER_PADDING}`}
          >
            {slide.kind === "event" ? <EventSlide event={slide.event} now={now} priority={i === 0} /> : <OrganisersSlide priority={i === 0} />}
          </div>
        ))}
      </div>
    </section>
  );
}

/** The photo and the frames' gradients over the whole slide (banner-shade), under its words. */
function SlideArt({ children }: { children: ReactNode }) {
  return (
    <>
      <div data-slide-art="" className="absolute inset-0 -z-10 overflow-hidden">
        {children}
      </div>
      <div aria-hidden="true" data-slide-shade="" className="banner-shade absolute inset-0 -z-10" />
      {/* The slogan's room: the real one sits over the slides (HomeBanner). */}
      <BannerSlogan spacer />
    </>
  );
}

/** A featured event's slide: its photo, then its words and ticket action along the bottom. */
function EventSlide({ event, now, priority }: { event: SheltuhEvent; now: Date; priority: boolean }) {
  const cta = cardCta(event, now);
  return (
    <>
      <SlideArt>
        {/* "Show the whole photo" (bannerFit "whole"): the photo contained on its blurred backdrop, so no focal
            defaults, and at the top on a phone's tall slide (not centred under the words); otherwise cropped to
            fill, a portrait poster aside. */}
        <EventArt
          poster={event.poster}
          imageUrl={event.imageUrl}
          imageFocus={event.imageFocus}
          imgClassName={event.bannerFit === "whole" ? WHOLE_PHOTO_POSITION : event.imageFocus ? undefined : FOCUS_DEFAULTS}
          title={event.title}
          fit={event.bannerFit === "whole" ? "contain" : "poster"}
          priority={priority}
          sizes={event.bannerFit === "whole" ? BANNER_PHOTO_SIZES : BANNER_COVER_PHOTO_SIZES}
          className="size-full"
        />
      </SlideArt>
      {/* Not positioned (nor is anything between it and the slide), so the title's stretched link covers the slide. */}
      <div data-slide-content="" className="mt-auto flex items-end justify-between gap-4 pt-6 md:gap-8">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p data-slide-category="" className="banner-meta text-foreground">
            {[categoryLabel(event), datesLabel(event, now)].filter(Boolean).join(" · ")}
          </p>
          {/* The clamp is on the link, not the h3: its overflow would clip the link's focus ring. The link stays
              unpositioned, so its ::after still stretches over the slide; w-fit, so the ring hugs the words. */}
          {/* The event's name in Bootzy, as the home's cards (owner, 19 Dec 2026): app/globals.css banner-title-display. */}
          <h3 className="banner-title-display">
            <Link
              href={`/events/${event.slug}`}
              data-banner-link=""
              className="line-clamp-2 w-fit break-words underline decoration-transparent underline-offset-4 group-hover/slide:decoration-current focus-visible:decoration-current after:absolute after:inset-0 after:z-0 after:content-[''] motion-safe:transition-colors motion-safe:duration-200"
            >
              {cardTitle(event)}
            </Link>
          </h3>
          <p data-slide-facts="" className="banner-meta text-foreground">
            {slideFacts(event, now)}
          </p>
          <EventGoing event={event} now={now} onPhoto />
        </div>
        {cta && (
          // A sibling of the title's link, raised above its stretch. Named with the event (each slide has one), its
          // visible words first (WCAG 2.5.3).
          <ButtonLink
            href={cta.href}
            variant={cta.tone === "signal" ? "signal" : "outline"}
            size="md"
            aria-label={`${cta.label}: ${cardTitle(event)}`}
            className={`relative z-10 ${CTA}`}
          >
            {cta.label}
            <ArrowRightIcon className={CTA_ARROW} />
          </ButtonLink>
        )}
      </div>
    </>
  );
}

/**
 * The For organisers slide (the 1203 dev notes, 953:7901): the tag, the title, one line, and Get started to the For
 * organisers page, laid out as an event's slide. Get started is its one link, stretched over the slide (unpositioned,
 * so its ::after reaches it), as an event's title is. Its photo loads first when it's the only slide (nothing featured).
 */
function OrganisersSlide({ priority }: { priority: boolean }) {
  const { tag, title, line, cta, art } = HOME_ORGANISERS_SLIDE;
  return (
    <>
      <SlideArt>
        <EventArt
          poster={art.poster}
          imageUrl={art.imageUrl}
          imgClassName={FOCUS_DEFAULTS}
          title=""
          priority={priority}
          sizes={BANNER_COVER_PHOTO_SIZES}
          className="size-full"
        />
      </SlideArt>
      <div data-slide-content="" className="mt-auto flex items-end justify-between gap-4 pt-6 md:gap-8">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p data-slide-category="" className="banner-meta text-foreground">
            {tag}
          </p>
          <h3 className="banner-title break-words">{title}</h3>
          <p data-slide-facts="" className="banner-meta text-foreground">
            {line}
          </p>
        </div>
        <ButtonLink href={cta.href} variant="signal" size="md" data-organisers-cta="" className={`${CTA} after:absolute after:inset-0 after:content-['']`}>
          {cta.label}
          <ArrowRightIcon className={CTA_ARROW} />
        </ButtonLink>
      </div>
    </>
  );
}
