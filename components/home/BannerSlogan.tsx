import BrandU from "@/components/brand/BrandU";
import HeroBadge from "./HeroBadge";
import { HOME_LEDE, HOME_TITLE, HOME_TITLE_LINES } from "./home-content";

/** The badge: 64 / 88 / 96 / 112 / 120px at 390 / 768 / 1024 / 1280 / 1440 (the 1203 frames and dev notes). */
export const BANNER_BADGE_SIZE = "size-16 md:size-22 lg:size-24 xl:size-28 min-[90rem]:size-30";

/** "Find yoür": the ü in the display face at every width, so it's the brand's Ü (with its square dots) beside Instrument Sans too. */
function FirstLine() {
  const [first] = HOME_TITLE_LINES;
  const at = first.indexOf("ü");
  if (at < 0) return <>{first}</>;
  return (
    <>
      {first.slice(0, at)}
      <span className="font-display">{first.charAt(at)}</span>
      {first.slice(at + 1)}
    </>
  );
}

/**
 * The slogan on the home's banner (Latte's 1203 frames, "Slogan row"): the spinning badge, then the h1 FIND YOÜR /
 * NEXT THING. on two lines (banner-slogan; the Ü through BrandU, read "Find your next thing.") over the lede
 * (banner-lede). White, the same on every slide. 16px between badge and words on phones, 24px from 768px and 32px from
 * 1280px; 16px between the slogan and the lede.
 *
 * `spacer`: the same words, invisible and hidden from assistive tech, with no h1 or control. Each slide holds one
 * where the real slogan sits over it (components/home/FeaturedCarousel.tsx), so a slide's own words start below the
 * slogan at any text size and the slide grows rather than letting them overlap.
 */
export default function BannerSlogan({ spacer = false }: { spacer?: boolean }) {
  const [, second] = HOME_TITLE_LINES;
  const lines = (
    <>
      <span className="block">
        <FirstLine />
      </span>{" "}
      <span className="block">{second}</span>
    </>
  );
  return (
    <div
      aria-hidden={spacer || undefined}
      data-banner-slogan={spacer ? undefined : ""}
      data-banner-slogan-spacer={spacer ? "" : undefined}
      className={`flex items-center gap-4 md:gap-6 xl:gap-8 ${spacer ? "invisible" : ""}`.trim()}
    >
      {spacer ? (
        <span className={`shrink-0 ${BANNER_BADGE_SIZE}`} />
      ) : (
        // The badge is the one control in the slogan: it takes pointer events where the rest lets them through.
        <HeroBadge className={`pointer-events-auto shrink-0 ${BANNER_BADGE_SIZE}`} />
      )}
      <div className="flex min-w-0 flex-col gap-4 text-paper">
        {spacer ? (
          <p className="banner-slogan break-words">{lines}</p>
        ) : (
          <h1 id="home-title" className="banner-slogan break-words">
            <BrandU spoken={HOME_TITLE}>{lines}</BrandU>
          </h1>
        )}
        <p data-home-lede={spacer ? undefined : ""} className="banner-lede">
          {HOME_LEDE}
        </p>
      </div>
    </div>
  );
}
