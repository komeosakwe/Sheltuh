"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";
import EventArt from "@/components/EventArt";
import { useClipViewer } from "@/components/events/ClipViewer";
import { ButtonLink } from "@/components/ui/Button";
import { useMotionOk } from "@/components/ui/useMotionOk";
import { cardCta, categoryLabel, slideFacts } from "@/lib/event-card";
import { FEATURED_MAX } from "@/lib/home-sections";
import { BANNER_COVER_PHOTO_SIZES, BANNER_PHOTO_SIZES } from "@/lib/responsive-image";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import type { SheltuhEvent } from "@/lib/types";
import { ArrowRightIcon, PauseIcon, PlayIcon } from "./icons";

/** How long each slide shows before the next, while it plays (WCAG 2.2.2: over 5s, so it has a Pause). */
export const CAROUSEL_INTERVAL_MS = 6000;
/** At most this many slides (lib/home-sections.ts picks no more for it). */
export const CAROUSEL_MAX = FEATURED_MAX;
/** A scroll that has had no event for this long has ended (engines without `scrollend`). */
const SCROLL_REST_MS = 150;
/** The carousel's own scroll has arrived within this much of its target (FeaturedCarousel ownScrollRef)… */
const OWN_SCROLL_SLACK_PX = 8;
/** …or once it has been going this long, so a glide that stops short can't keep a swipe from counting. */
const OWN_SCROLL_MAX_MS = 1000;

/**
 * Pause/Play over the photo: white with a black edge in both themes, 48px below 768px and 40px from it.
 * The cream hover (and its focus twin) is Light's; in Dark --hover is near-black, which would hide the
 * black icon, so the button stays white there and the white focus ring carries the state.
 */
const ROTATION =
  "flex size-12 shrink-0 items-center justify-center rounded-control border-control border-ink bg-paper text-ink hover:bg-hover focus-visible:bg-hover dark:hover:bg-paper dark:focus-visible:bg-paper md:size-10 motion-safe:transition-colors motion-safe:duration-200";

/**
 * Where the photo's subject sits when the event has no `imageFocus` (Round 2 §1.1): the middle on
 * phones, a little higher on wider crops, so subjects stay above the text at the bottom.
 */
const FOCUS_DEFAULTS = "object-[50%_50%] sm:object-[50%_40%] lg:object-[50%_35%]";

/** The whole photo (bannerFit "whole"): at the top of a phone's tall 4:5 slide, clear of the words below it; centred from 640px. */
export const WHOLE_PHOTO_POSITION = "max-sm:object-top";

/**
 * The home's featured banner (the proposal's full-width banner, redesign PR 3; Round 2 §1.1): one
 * event at a time, its photo full bleed (4:5 below 640px, 2:1 to 1023px, 5:2 from 1024px; or, when the
 * event's banner fit is "whole", the whole photo centred on its blurred backdrop), with no
 * box: a soft shade from 35% of the way down, and a black scrim around the words (banner-scrim: clear
 * at its top, 60% ink 6rem down, where the words start, 80% at the bottom), so every line of them is
 * on at least 60% ink whatever the photo, the title's length or the text size, and the photo above
 * them stays light (Round 2: §1.1's one gradient, clear to 35%, failed WCAG 1.4.3 on bright photos;
 * the owner's "60% opacity" note). The words: the category (no "Featured"
 * until promoted listings exist, owner decision), the title in title-banner (Bootzy, as entered),
 * "date · venue" and the event's own ticket action (Buy tickets, Free tickets, Choose seats or Join
 * waitlist, as its card would say; none when there's nothing to buy yet), M below 1440px and L from
 * it. The events are the page's Popular right now (real trending), else Coming up: `title` names it
 * for screen readers.
 *
 * The whole slide opens the event: the title's link is stretched over it (`::after`), and the ticket
 * action is a sibling raised above it (z-10), never nested in the link. Hovering the slide underlines
 * the title; keyboard focus on it does too, with the global ring (white in ink).
 *
 * It advances by itself every CAROUSEL_INTERVAL_MS, looping, only while motion is welcome
 * (never under reduced motion, where the Pause button isn't shown either), the tab is visible,
 * and nothing holds it: the pointer over it, focus in it (other than on Pause/Play), or the
 * page's clip viewer open. Pause/Play stops and restarts it; a dot per slide moves to it and stops
 * it (the visitor has taken over). A swipe moves it too (native scroll snapping) and stops it.
 * Moving never takes focus anywhere. The WAI carousel pattern: a region with
 * `aria-roledescription="carousel"`, each slide a labelled group ("2 of 5"), the slides' live
 * region off while it plays (so it isn't announced every few seconds) and polite otherwise.
 * Slides out of view are inert: out of the tab order and hidden from assistive tech.
 *
 * The controls (Pause/Play, then the dots on a white pill) sit over the photo's bottom-right at every
 * width, white in both themes so they stand out on any photo, before the slides in the DOM (tab order:
 * Pause, the dots, the title, the ticket action). Below 640px the words leave room under them; from 640px
 * the ticket action's bottom lines up with theirs. A touch
 * on it, or a swipe or any scroll the carousel didn't make, stops it; new slides start again from the first.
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
  /** The section's name ("Popular right now" or "Coming up"), a visually hidden h2. */
  title: string;
  events: SheltuhEvent[];
  now: Date;
  className?: string;
}) {
  const slides = events.slice(0, CAROUSEL_MAX);
  const count = slides.length;
  const trackId = `${id}-slides`;
  const trackRef = useRef<HTMLDivElement>(null);
  const motionOk = useMotionOk();
  const clipViewer = useClipViewer();
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const indexRef = useRef(0);
  /**
   * Where the carousel is scrolling the track itself (goTo, or back to the first slide), in px, and since when; null when
   * it isn't. Its scroll isn't the visitor's until it gets there: a smooth glide on a busy device can
   * pause longer than SCROLL_REST_MS, and the rest of it mustn't read as a swipe. Within OWN_SCROLL_SLACK_PX
   * (slides can be fractional pixels wide) or after OWN_SCROLL_MAX_MS it counts as arrived either way.
   */
  const ownScrollRef = useRef<{ left: number; since: number } | null>(null);
  // New slides (the saved suburb changed the order, or a reload): start again from the first.
  const idsKey = slides.map((event) => event.id).join("|");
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
      ownScrollRef.current = { left: 0, since: Date.now() };
      track.scrollTo({ left: 0, behavior: "auto" });
    }
  }, [idsKey]);

  const moving = motionOk && playing && count > 1;
  const advancing = moving && !hovered && !focused && !(clipViewer?.isOpen ?? false);

  function goTo(next: number) {
    const target = ((next % count) + count) % count;
    setIndex(target);
    indexRef.current = target;
    const track = trackRef.current;
    if (track && typeof track.scrollTo === "function") {
      ownScrollRef.current = { left: target * track.clientWidth, since: Date.now() };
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
        setPlaying(false);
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
      if (own && Date.now() - own.since >= OWN_SCROLL_MAX_MS) ownScrollRef.current = null;
      if (ownScrollRef.current === null) setPlaying(false);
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
  // A mouse over it holds it; a touch on it (a tap, the start of a swipe) stops it: the visitor has taken over.
  function handlePointer(event: PointerEvent<HTMLElement>, over: boolean) {
    if (event.pointerType === "mouse") setHovered(over);
  }
  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "touch" || event.pointerType === "pen") setPlaying(false);
  }

  if (count === 0) return null;

  return (
    <section
      aria-labelledby={id}
      aria-roledescription="carousel"
      data-home-section=""
      data-featured-carousel=""
      // Try again's focus lands here (it's the first section): the whole carousel is outlined.
      data-home-focus=""
      tabIndex={-1}
      className={`relative flex flex-col ${className}`.trim()}
      onFocus={handleFocus}
      onPointerDown={handlePointerDown}
      onBlur={handleBlur}
      onPointerEnter={(event) => handlePointer(event, true)}
      onPointerLeave={(event) => handlePointer(event, false)}
    >
      <h2 id={id} tabIndex={-1} className="sr-only">
        {title}
      </h2>
      {/* Before the slides in the DOM (the WAI carousel pattern: the controls come first, Pause/Play
          first of them), drawn over the photo's bottom-right at every width. Focus rings are white over
          the dark gradient (--foreground re-pointed at paper); on the white pill they're black. */}
      {count > 1 && (
        <div
          data-carousel-controls=""
          className="absolute right-6 bottom-6 z-10 flex items-center gap-2 [--foreground:var(--paper)] md:right-8 md:bottom-8 lg:right-12 lg:bottom-12"
        >
          {motionOk && (
            <button
              type="button"
              data-carousel-rotation=""
              aria-label={playing ? "Pause carousel" : "Play carousel"}
              aria-controls={trackId}
              onClick={() => setPlaying((p) => !p)}
              className={ROTATION}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
          )}
          {/* The dots on a white pill, so they read on any photo. 24px targets. */}
          <ul className="flex h-10 items-center rounded-control bg-paper px-2 [--foreground:var(--ink)]" aria-label="Slides">
            {slides.map((event, i) => (
              <li key={event.id} className="flex">
                <button
                  type="button"
                  aria-label={`Slide ${i + 1}: ${event.title}`}
                  aria-current={i === index ? "true" : undefined}
                  aria-controls={trackId}
                  onClick={() => {
                    setPlaying(false);
                    goTo(i);
                  }}
                  className="group/dot flex size-6 items-center justify-center"
                >
                  <span
                    aria-hidden="true"
                    className={`block h-2 rounded-xs motion-safe:transition-all motion-safe:duration-200 ${
                      i === index ? "w-6 bg-signal" : "w-2 bg-ink/60 group-hover/dot:bg-ink group-focus-visible/dot:bg-ink"
                    }`}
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
        className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-card"
      >
        {slides.map((event, i) => {
          const cta = cardCta(event, now);
          const href = `/events/${event.slug}`;
          return (
            <div
              key={event.id}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}`}
              data-slide=""
              data-current={i === index ? "" : undefined}
              inert={i !== index}
              // The ink scope paints black under the photo (its loading backdrop too) and turns the words white.
              data-surface="ink"
              // 4:5 below 640px, 2:1 to 1023px, 5:2 from 1024px. The words are in the flow, so a slide whose
              // words need more room (a long title at 320px, or 200% text) grows rather than cutting them off.
              className="group/slide relative isolate flex aspect-[4/5] w-full shrink-0 snap-start flex-col justify-end sm:aspect-[2/1] lg:aspect-[5/2]"
            >
              <div className="absolute inset-0 -z-10 overflow-hidden rounded-card">
                {/* "Show the whole photo" (bannerFit "whole"): the photo contained on its blurred backdrop, so
                    no focal defaults, and at the top on a phone's 4:5 slide (not centred under the words);
                    otherwise cropped to fill, a portrait poster aside. */}
                <EventArt
                  poster={event.poster}
                  imageUrl={event.imageUrl}
                  imageFocus={event.imageFocus}
                  imgClassName={event.bannerFit === "whole" ? WHOLE_PHOTO_POSITION : event.imageFocus ? undefined : FOCUS_DEFAULTS}
                  title={event.title}
                  fit={event.bannerFit === "whole" ? "contain" : "poster"}
                  priority={i === 0}
                  sizes={event.bannerFit === "whole" ? BANNER_PHOTO_SIZES : BANNER_COVER_PHOTO_SIZES}
                  className="size-full"
                />
              </div>
              {/* A soft base shade only: clear for the top 35%, 30% ink at the bottom. The words' contrast is the
                  scrim's (below), so the photo above them stays light. */}
              <div
                aria-hidden="true"
                data-slide-shade=""
                className="absolute inset-0 -z-10 rounded-card bg-linear-to-b from-transparent from-35% to-ink/30"
              />
              {/* The scrim around the words (WCAG 1.4.3: 4.5:1 for the category and facts, 3:1 for the title,
                  checked by e2e/banner-contrast.demo.spec.ts against the brightest pixel behind each line on
                  every demo slide, one- and two-line titles, 320 to 1440px). Full width, in the flow, so it
                  grows with the words (a long title, 200% text); its 6rem top padding is the fade, so the
                  words start where it reaches 60% ink. Like the words, not positioned, so the title's
                  stretched link covers the whole slide. */}
              <div data-slide-scrim="" className="banner-scrim grid grid-cols-1 rounded-b-card pt-24">
                {/* The photo blurred behind the words, so a poster's own lettering can't show through the
                    scrim as a dark outline round the title. It shares the words' grid cell, so it grows with
                    them and stays unpositioned like them (the title's stretched link needs that). grid-cols-1
                    (minmax(0, 1fr)) holds the cell to the slide's width, so a long word still wraps. A grid item
                    takes z-index unpositioned: -z-10 puts it over the photo but under the scrim's shade and
                    the words. -mt-24 reaches up through the scrim's padding, where it fades in as the scrim
                    does. */}
                <div
                  aria-hidden="true"
                  data-slide-blur=""
                  className="banner-scrim-blur col-start-1 row-start-1 -z-10 -mt-24 rounded-b-card"
                />
                {/* Below 640px the bottom padding clears the controls (24 + 48 + 16), which would overlap the
                    ticket action; from 640px the slide is wide enough for the action to sit beside them,
                    bottoms aligned. No top padding: the scrim's is above. */}
                <div data-slide-content="" className="col-start-1 row-start-1 flex flex-col px-6 pb-22 sm:pb-6 md:max-w-md md:px-8 md:pb-8 lg:max-w-xl lg:px-12 lg:pb-12 xl:max-w-2xl">
                  <p className="mono-s text-foreground">{categoryLabel(event)}</p>
                  {/* The clamp is on the link, not the h3: its overflow would clip the link's focus ring. The
                      link stays unpositioned, so its ::after still stretches over the slide (unclipped: the
                      slide, not the link, is its containing block); w-fit, so the ring hugs the words. */}
                  <h3 className="title-banner mt-2">
                    <Link
                      href={href}
                      data-banner-link=""
                      className="line-clamp-2 w-fit break-words underline decoration-transparent underline-offset-4 group-hover/slide:decoration-current focus-visible:decoration-current after:absolute after:inset-0 after:z-0 after:rounded-card after:content-[''] motion-safe:transition-colors motion-safe:duration-200"
                    >
                      {event.title}
                    </Link>
                  </h3>
                  <p data-slide-facts="" className="body-m mt-3 font-normal tabular-nums">
                    {slideFacts(event, now)}
                  </p>
                  {cta && (
                    // A sibling of the title's link, raised above its stretch. Named with the event (each slide
                    // has one), its visible words first (WCAG 2.5.3). M (48) below 1440px, L (56) from it.
                    <ButtonLink
                      href={cta.href}
                      variant={cta.tone === "signal" ? "signal" : "outline"}
                      size="md"
                      aria-label={`${cta.label}: ${event.title}`}
                      className="relative z-10 mt-4 self-start min-[90rem]:min-h-14 min-[90rem]:px-8"
                    >
                      {cta.label}
                      <ArrowRightIcon className="size-4 shrink-0" />
                    </ButtonLink>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
