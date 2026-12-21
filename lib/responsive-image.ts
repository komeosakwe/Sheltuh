import { getImageProps } from "next/image";
import { EVENT_PHOTO_DEFAULT_WIDTH, eventPhotoSrcSet, eventPhotoUrl, isEventPhotoUrl } from "./event-photo-sizes";

/**
 * Event photos the image optimizer may resize (`/_next/image`, next.config.ts `images.localPatterns`): only
 * the sample photos in public/events (the demo's, and the site's own stock photos). A published event's
 * photo (`/api/events/{id}/image?v=…`) never goes through it: an optimized copy outlives the photo's
 * takedown (next.config.ts says why). It has its own sized copies instead, made when it's uploaded
 * (lib/event-photo-sizes.ts). Anything else (an object URL for a photo being uploaded, another site's URL)
 * is used as it is. Lower-case extensions only, as the optimizer's own patterns match them
 * (case-sensitively): a photo it would refuse is never sent to it.
 */
const OPTIMIZABLE_PHOTO = /^\/events\/[\w-]+\.(?:jpe?g|png|webp)$/;

/** Whether `src` is a photo the optimizer may resize (OPTIMIZABLE_PHOTO). */
export function isOptimizablePhoto(src: string): boolean {
  return OPTIMIZABLE_PHOTO.test(src);
}

/**
 * An event card's photo box at each width (EventCard): the home grid's one, two, three and four columns
 * (components/ui/grids.ts HOME_GRID); narrower rows and lists stay within it.
 */
export const CARD_PHOTO_SIZES = "(min-width: 1280px) 25vw, (min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw";

/** The home banner's slide: full bleed, the window's whole width at every size (Latte's 1203 frames). */
export const BANNER_PHOTO_SIZES = "100vw";

/**
 * The home banner's slide when its photo fills it (fit "poster", cropped to cover). The banner is a fixed height
 * (600 / 520 / 480 / 480 / 560 at 1440 / 1280 / 1024 / 768 / 390, components/home/HomeBanner.tsx): from 768px a 3:2
 * photo (a camera's shape, and the stock photos') spans the window's width, but below 768px the 560px banner is
 * taller than wide, so the photo is cropped to its height and drawn 840px wide (560 × 3/2). A portrait poster drawn
 * whole asks for more than it needs, which costs bytes, not sharpness.
 */
export const BANNER_COVER_PHOTO_SIZES = "(min-width: 768px) 100vw, 840px";

/**
 * A swipe screen's photo, cropped to cover the whole screen: on a screen taller than 3:2 (any phone held upright) a
 * 3:2 photo is cropped to the screen's height and drawn 1.5 times that wide; on a wider screen it spans its width.
 */
export const SWIPE_PHOTO_SIZES = "(max-aspect-ratio: 3/2) 150vh, 100vw";

/** The event page's photo: the page column below 1024px, then 7 of 12 columns, 8 of 12 from 1280px. */
export const EVENT_PAGE_PHOTO_SIZES = "(min-width: 1280px) 66vw, (min-width: 1024px) 58vw, 100vw";

/** A ticket's photo row: the ticket is 360px at most, and the full width of a phone when it's shown full screen. */
export const TICKET_PHOTO_SIZES = "(min-width: 768px) 360px, 100vw";

export interface ResponsivePhoto {
  src: string;
  srcSet?: string;
  sizes?: string;
}

/**
 * An event photo's `src`, `srcSet` and `sizes` for a plain `<img>` that fills its box: the browser picks the
 * smallest copy that is sharp at the box's width (`sizes`, which must describe the layout) on its screen,
 * rather than the full-size file. For a stock photo (isOptimizablePhoto), the optimizer's copies, in WebP or
 * AVIF where the browser can show them; for an organiser's photo (`/api/events/{id}/image?v=…`, the API's
 * imageUrl), its own WebP copies (`&w=`, lib/event-photo-sizes.ts), each cached for a year in the browser.
 * With no `sizes`, or any other URL, it's the photo unchanged.
 */
export function responsivePhoto(src: string, sizes: string | undefined): ResponsivePhoto {
  if (!sizes) return { src };
  if (isEventPhotoUrl(src)) return { src: eventPhotoUrl(src, EVENT_PHOTO_DEFAULT_WIDTH), srcSet: eventPhotoSrcSet(src), sizes };
  if (!isOptimizablePhoto(src)) return { src };
  const { props } = getImageProps({ src, alt: "", fill: true, sizes });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
}
