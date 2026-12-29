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
 * `sizes` clauses that keep a phone from downloading more than the `copy` px wide copy of a photo (one of
 * EVENT_PHOTO_WIDTHS), for screens up to `below` wide (every width when null). `sizes` is in CSS pixels and the
 * browser multiplies it by the screen's density, so an honest "100vw" on a 3x phone asks for a 1,290 px image and
 * gets the 1920 copy for a box 430 px wide: two to five times the bytes, on the connection that can least afford
 * them, for sharpness nobody can see at arm's length. Each clause names a density band (`min-resolution`) and a
 * width that lands on `copy` anywhere in the band (copy ÷ the band's top density). Callers choose `copy` so the
 * photo is still drawn at 1.5x density or better where it's widest. A browser that doesn't know `min-resolution`
 * here skips the clauses and reads the honest ones after them, as before.
 */
/** The widest screen treated as a phone's (480px): past it a full-width photo needs more than the 640 copy. */
const PHONE_MAX_WIDTH = "30rem";

function phoneCap(copy: 640 | 1280, below: string | null): string {
  const narrow = below ? `(max-width: ${below}) and ` : "";
  return [
    [3.25, 4],
    [2.5, 3.25],
    [2, 2.5],
    [1.5, 2],
  ]
    .map(([from, to]) => `${narrow}(min-resolution: ${from}dppx) ${Math.floor(copy / to)}px`)
    .join(", ");
}

/**
 * An event card's photo box at each width (EventCard): the home grid's one, two, three and four columns
 * (components/ui/grids.ts HOME_GRID); narrower rows and lists stay within it. Below 768px a card is at most the
 * screen's width. On a phone (up to 30rem wide, where that's 450px at most) it gets the 640 copy at most
 * (phoneCap): 1.4x density or better, 1.7x on a 380px card. Wider than a phone but still one column (a small
 * tablet upright, a narrow window, a zoomed page: up to 735px of card) the 640 copy would be soft, so there the
 * cap is the 1280 copy.
 */
export const CARD_PHOTO_SIZES = `${phoneCap(640, PHONE_MAX_WIDTH)}, ${phoneCap(1280, "47.99rem")}, (min-width: 1280px) 25vw, (min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw`;

/**
 * The home banner's slide: full bleed, the window's whole width at every size (Latte's 1203 frames). A phone gets
 * the 1280 copy at most (phoneCap), as BANNER_COVER_PHOTO_SIZES.
 */
export const BANNER_PHOTO_SIZES = `${phoneCap(1280, "47.99rem")}, 100vw`;

/**
 * The home banner's slide when its photo fills it (fit "poster", cropped to cover). The banner is a fixed height
 * (600 / 520 / 480 / 480 / 560 at 1440 / 1280 / 1024 / 768 / 390, components/home/HomeBanner.tsx): from 768px a 3:2
 * photo (a camera's shape, and the stock photos') spans the window's width, but below 768px the 560px banner is
 * taller than wide, so the photo is cropped to its height and drawn 840px wide (560 × 3/2). A portrait poster drawn
 * whole asks for more than it needs, which costs bytes, not sharpness. Below 768px a phone gets the 1280 copy at
 * most (phoneCap; 1.5x density across those 840px, under the banner's shade): it's the page's largest paint, and
 * the 1920 copy is about twice the bytes.
 */
export const BANNER_COVER_PHOTO_SIZES = `(min-width: 768px) 100vw, ${phoneCap(1280, null)}, 840px`;

/**
 * A swipe screen's photo, cropped to cover the whole screen: on a screen taller than 3:2 (any phone held upright) a
 * 3:2 photo is cropped to the screen's height and drawn 1.5 times that wide; on a wider screen it spans its width.
 */
export const SWIPE_PHOTO_SIZES = "(max-aspect-ratio: 3/2) 150vh, 100vw";

/**
 * The event page's photo: the page column below 1024px, then 7 of 12 columns, 8 of 12 from 1280px. Below 640px it's
 * a strip no taller than 22% of the screen (components/EventDetailsView.tsx), where a photo is drawn at most the
 * screen's width and usually whole, about 280px wide: a phone (up to 30rem wide) gets the 640 copy at most
 * (phoneCap), 1.4x density or better, a third of the 1280 copy's bytes for the page's largest paint. From there to
 * 640px (a narrow window, a zoomed page) the strip can be 600px wide, and the cap is the 1280 copy.
 */
export const EVENT_PAGE_PHOTO_SIZES = `${phoneCap(640, PHONE_MAX_WIDTH)}, ${phoneCap(1280, "39.99rem")}, (min-width: 1280px) 66vw, (min-width: 1024px) 58vw, 100vw`;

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
 * imageUrl), its own WebP copies (`&w=`, lib/event-photo-sizes.ts), each cached for a day in the browser.
 * With no `sizes`, or any other URL, it's the photo unchanged.
 */
export function responsivePhoto(src: string, sizes: string | undefined): ResponsivePhoto {
  if (!sizes) return { src };
  if (isEventPhotoUrl(src)) return { src: eventPhotoUrl(src, EVENT_PHOTO_DEFAULT_WIDTH), srcSet: eventPhotoSrcSet(src), sizes };
  if (!isOptimizablePhoto(src)) return { src };
  const { props } = getImageProps({ src, alt: "", fill: true, sizes });
  return { src: props.src, srcSet: props.srcSet, sizes: props.sizes };
}
