import type { SheltuhEvent } from "@/lib/types";
import BannerSlogan from "./BannerSlogan";
import FeaturedCarousel from "./FeaturedCarousel";

/**
 * The home's first screen under the header (Latte's final 1203 frames, "A · Slogan on banner · full bleed", and the
 * dev notes 953:7882 and 953:7908): the featured banner, full bleed (the window's whole width, no corner radius), 16px
 * under the header, at least 600 / 520 / 480 / 480 / 560px tall at 1440 / 1280 / 1024 / 768 / 390 (it grows only
 * when its words need more room: a long title at 320px, 200% text). The same in Light and Dark.
 *
 * Over the slides, at the banner's top-left padding, the slogan (BannerSlogan: the badge, the page's h1 and the lede),
 * the same on every slide; it lets pointer events through to the slide under it (all but the badge, its one
 * control), so the whole banner still opens the event. It comes first in the DOM, so the h1 is the page's first
 * heading and the badge the first stop.
 *
 * While the events load the banner is black under the slogan (`data-home-loading`; the page's status line says
 * "Loading events…"). With nothing featured (no events, or they failed to load) it shows the For organisers slide
 * alone.
 */
export default function HomeBanner({
  loading,
  featured,
  now,
}: {
  loading: boolean;
  /** The featured events and the carousel's name for them; null for none. */
  featured: { title: string; events: SheltuhEvent[] } | null;
  now: Date;
}) {
  return (
    <div
      data-home-banner=""
      className="relative grid min-h-140 grid-cols-1 bg-ink md:min-h-120 xl:min-h-130 min-[90rem]:min-h-150 lg:mt-4"
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 px-4 pt-6 md:px-8 md:pt-8 lg:pt-10 xl:px-16 xl:pt-12">
        <BannerSlogan />
      </div>
      {loading ? (
        <div aria-hidden="true" data-home-loading="" />
      ) : (
        <FeaturedCarousel
          id="home-featured"
          title={featured?.title ?? "For organisers"}
          events={featured?.events ?? []}
          now={now}
        />
      )}
    </div>
  );
}
