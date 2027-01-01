"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { responsivePhoto } from "@/lib/responsive-image";
import type { EventPoster, ImageFocus } from "@/lib/types";

/**
 * Trig results differ in their last digits between the server's Math.cos/sin and
 * the browser's, which React flags as a hydration mismatch on server-rendered
 * pages. Rounding to 2 decimals makes both sides emit identical attributes.
 */
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Deterministic local poster art: pure CSS/SVG shapes per pattern, no remote
 * images. Purely decorative — event titles are always rendered as real text
 * elsewhere, so this can be hidden from assistive tech.
 */
function renderPattern(poster: EventPoster) {
  const { pattern, primary, secondary } = poster;

  switch (pattern) {
    case "burst": {
      const spokes = Array.from({ length: 12 }, (_, i) => {
        const angle = (i / 12) * 2 * Math.PI;
        const inner = 15;
        const outer = i % 2 === 0 ? 75 : 55;
        return (
          <line
            key={i}
            x1={round2(50 + Math.cos(angle) * inner)}
            y1={round2(50 + Math.sin(angle) * inner)}
            x2={round2(50 + Math.cos(angle) * outer)}
            y2={round2(50 + Math.sin(angle) * outer)}
            stroke={i % 2 === 0 ? primary : secondary}
            strokeWidth={i % 2 === 0 ? 3 : 1.5}
            opacity={0.85}
          />
        );
      });
      return (
        <>
          {spokes}
          <circle cx="50" cy="50" r="13" fill={secondary} />
          <circle cx="50" cy="50" r="13" fill="none" stroke={primary} strokeWidth="2" />
        </>
      );
    }

    case "rings":
      return (
        <>
          {[45, 34, 23].map((r, i) => (
            <circle
              key={r}
              cx="50"
              cy="50"
              r={r}
              fill="none"
              stroke={i % 2 === 0 ? primary : secondary}
              strokeWidth="5"
              opacity="0.9"
            />
          ))}
          <circle cx="50" cy="50" r="8" fill={secondary} />
        </>
      );

    case "grid": {
      const verticals = Array.from({ length: 6 }, (_, i) => (i + 1) * (100 / 7));
      const horizontals = Array.from({ length: 4 }, (_, i) => (i + 1) * (100 / 5));
      return (
        <>
          {verticals.map((x) => (
            <line key={`v${x}`} x1={x} y1="0" x2={x} y2="100" stroke={primary} strokeWidth="0.6" opacity="0.45" />
          ))}
          {horizontals.map((y) => (
            <line key={`h${y}`} x1="0" y1={y} x2="100" y2={y} stroke={primary} strokeWidth="0.6" opacity="0.45" />
          ))}
          <circle cx="50" cy="24" r="10" fill={secondary} opacity="0.9" />
          <ellipse cx="50" cy="62" rx="20" ry="28" fill={secondary} opacity="0.9" />
        </>
      );
    }

    case "stripes":
      return (
        <>
          {Array.from({ length: 6 }, (_, i) => (
            <line
              key={i}
              x1={-20 + i * 24}
              y1="120"
              x2={40 + i * 24}
              y2="-20"
              stroke={i % 2 === 0 ? primary : secondary}
              strokeWidth="9"
              opacity="0.75"
            />
          ))}
        </>
      );

    case "waves":
      return (
        <>
          <path d="M0,42 Q25,15 50,42 T100,42" stroke={primary} strokeWidth="2.5" fill="none" opacity="0.55" />
          <path d="M0,58 Q25,30 50,58 T100,58" stroke={secondary} strokeWidth="3.5" fill="none" opacity="0.9" />
          <path d="M0,74 Q25,50 50,74 T100,74" stroke={primary} strokeWidth="3" fill="none" opacity="0.75" />
        </>
      );

    case "confetti": {
      const shapes: { x: number; y: number; r: number; c: string }[] = [
        { x: 14, y: 18, r: 5, c: secondary },
        { x: 34, y: 12, r: 3, c: primary },
        { x: 62, y: 16, r: 6, c: primary },
        { x: 82, y: 24, r: 4, c: secondary },
        { x: 20, y: 48, r: 4, c: primary },
        { x: 48, y: 42, r: 7, c: secondary },
        { x: 74, y: 52, r: 3.5, c: primary },
        { x: 12, y: 78, r: 6, c: secondary },
        { x: 40, y: 80, r: 3, c: primary },
        { x: 66, y: 76, r: 5, c: secondary },
        { x: 88, y: 70, r: 4, c: primary },
      ];
      return (
        <>
          {shapes.map((s, i) => (
            <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={s.c} opacity="0.9" />
          ))}
        </>
      );
    }

    case "curtain":
      return (
        <>
          {Array.from({ length: 8 }, (_, i) => (
            <rect
              key={i}
              x={i * 12.5}
              y="0"
              width="12.5"
              height="100"
              fill={i % 2 === 0 ? primary : secondary}
              opacity={0.55 + (i % 3) * 0.15}
            />
          ))}
        </>
      );

    case "halftone": {
      const dots = [];
      for (let row = 0; row < 6; row += 1) {
        for (let col = 0; col < 6; col += 1) {
          const cx = col * 16 + 10;
          const cy = row * 16 + 10;
          const dist = Math.hypot(cx - 50, cy - 50);
          const r = round2(Math.max(1.2, 7 - dist / 10));
          dots.push(
            <circle key={`${row}-${col}`} cx={cx} cy={cy} r={r} fill={col % 2 === 0 ? primary : secondary} opacity="0.85" />,
          );
        }
      }
      return <>{dots}</>;
    }

    default:
      return null;
  }
}

/**
 * The scene word poster (docs/design/motion.md, "Poster fallback"; the owner's pick, 31 Dec 2026): the event's category
 * in Bootzy, repeated on three lines that are cropped by the frame, the brand's typographic repetition. In the poster's
 * own colourway (assignPoster: the brand's colours only). Decorative, like every pattern; never a number.
 */
function renderSceneWord(poster: EventPoster, scene: string) {
  const word = scene.toLocaleUpperCase("en-AU");
  // A scene of two words ("POP UPS") is kept whole between its repeats: "POP UPS · POP UPS", not "POP UPS POP UPS".
  const gap = word.includes(" ") ? " · " : " ";
  const line = `${word}${gap}`.repeat(5);
  return (
    <svg viewBox="0 0 200 100" preserveAspectRatio="xMidYMid slice" data-art-scene="" className="absolute inset-0 h-full w-full">
      {[0, 1, 2].map((i) => (
        <text
          key={i}
          x={-14 - i * 26}
          y={30 + i * 34}
          fontSize="38"
          fill={poster.primary}
          style={{ fontFamily: "var(--face-display)", letterSpacing: "var(--display-tracking)" }}
        >
          {line}
        </text>
      ))}
    </svg>
  );
}

/** `fit="auto"`: how many times wider than the image a box must be before the image is contained, not cropped. */
const FAR_STRIP = 1.3;
/** At least this many times as tall as it is wide, an image is a portrait poster (`auto` and `poster`). */
const PORTRAIT_POSTER = 1.2;

/** Set on the box by EARLY_FIT_SCRIPT when the photo is to be shown whole; app/globals.css draws it so. */
const EARLY_FIT_ATTRIBUTE = "data-art-early";

/**
 * `fit="auto"` on a server-rendered page's main photo (`priority`): the same decision as fitLoaded below, made
 * by a few lines of inline script as soon as the photo has loaded, without waiting for the page's script to
 * arrive and take over. Otherwise the photo is painted cropped first and changes to whole (on its blurred
 * backdrop) seconds later on a slow phone, and that late backdrop is what the browser times as the page's
 * largest paint. It marks the box (EARLY_FIT_ATTRIBUTE) and gives the backdrop the copy the browser chose
 * (`currentSrc`: no second download); app/globals.css does the rest. Once React has made the decision itself
 * the mark is removed (the layout effect below). The numbers are PORTRAIT_POSTER and FAR_STRIP. React doesn't
 * run a script it renders in the browser, so on a page opened from another page this does nothing and
 * fitLoaded decides, as it always has.
 */
const EARLY_FIT_SCRIPT = `(function(){var s=document.currentScript,g=s&&s.previousElementSibling;if(!g||g.tagName!=="IMG")return;function f(){var w=g.naturalWidth,h=g.naturalHeight,b=g.parentElement,r=b.getBoundingClientRect();if(!w||!h||!r.width||!r.height)return;if((h/w>=${PORTRAIT_POSTER}&&r.height<=r.width)||(w/h)/(r.width/r.height)<=1/${FAR_STRIP}){b.setAttribute("${EARLY_FIT_ATTRIBUTE}","contain");var d=b.querySelector("[data-art-backdrop]");if(d)d.style.backgroundImage="url("+JSON.stringify(g.currentSrc||g.src)+")"}}if(g.complete)f();else g.addEventListener("load",f,{once:true})})()`;

const neverChanges = () => () => {};
const notFromServer = () => false;
const isFromServer = () => true;

export default function EventArt({
  poster,
  title,
  imageUrl,
  imageFocus,
  className,
  imgClassName,
  children,
  priority = false,
  motion = false,
  fit = "cover",
  sizes,
  alt = "",
  scene,
}: {
  poster: EventPoster;
  title: string;
  /**
   * The photo's alt text: the event's title where the photo is the event's own (its page, its card, its banner
   * slide), for search engines' image results. The box stays `aria-hidden` (the title is real text beside it), so
   * a screen reader still never hears it twice. Empty (the default): decorative.
   */
  alt?: string;
  /** When set (and loading), the photo replaces the generated artwork. */
  imageUrl?: string;
  /**
   * Where the photo's subject is (percent from the left and top): a cropped photo keeps that point
   * in view (`object-position`) instead of centring. Absent: the middle. A contained (whole) photo
   * is unchanged; only its blurred backdrop follows the point.
   */
  imageFocus?: ImageFocus | null;
  className?: string;
  /**
   * Extra classes on the photo's `<img>` (not the poster art), e.g. per-breakpoint `object-[…]` focal
   * defaults for a photo with no `imageFocus` (the featured banner). An `imageFocus` still wins: it's inline.
   */
  imgClassName?: string;
  children?: ReactNode;
  /**
   * `true`: the page's largest above-the-fold image: load it eagerly at high
   * priority instead of lazily. `"when-shown"`: the same, for an image some
   * widths hide with `display: none`: it stays lazy (a hidden lazy image is
   * never fetched) with a high fetch priority (where it shows, it goes first).
   */
  priority?: boolean | "when-shown";
  /** Slowly pushes the photo in and back (reduced-motion safe). For hero and feature images only. */
  motion?: boolean;
  /**
   * `auto` (the event page, editor previews): a portrait poster (at least 1.2 times as tall as
   * it is wide) in a landscape or square box is shown whole on black rather
   * than cropped to a strip; anything else is cropped to fill (`cover`, the
   * default). The box never changes size, so nothing shifts. A client-side
   * guess from the image's own size, until events carry image metadata.
   *
   * `poster` (event cards and the featured banner, whose 2:1 and 5:2 boxes are much wider than an
   * ordinary photo): only a portrait poster in a box that isn't portrait is shown whole; every other
   * image (3:2, 4:3, 16:9 photos) is cropped to fill, so photos are never pillarboxed. The box is
   * watched (ResizeObserver), so a box that turns portrait or landscape at a breakpoint (the banner's
   * 4:5 below 640px) re-decides without a reload.
   *
   * `contain` (the featured banner when its organiser or an admin chose "Show the whole photo"): the
   * whole photo, always, centred on the blurred backdrop, whatever its shape or the box's. A focus
   * only moves the backdrop.
   */
  fit?: "cover" | "auto" | "poster" | "contain";
  /**
   * How wide the box is at each screen width (the `<img>` `sizes` attribute, e.g. "(min-width: 768px) 50vw,
   * 100vw"): with it, a stock photo (public/events) is served at the size the box needs, in a modern
   * format (lib/responsive-image.ts), not at its full size, and an organiser's own photo from its sized
   * WebP copies (lib/event-photo-sizes.ts; never the optimizer: next.config.ts). Must match the box's
   * layout. Without it the photo is used as it is.
   */
  sizes?: string;
  /**
   * The event's scene (its category's label, "Music"): with no photo, the poster is that word repeated in Bootzy
   * rather than a pattern. Left out (an organiser's cover, a host's own art), the pattern.
   */
  scene?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [containedUrl, setContainedUrl] = useState<string | null>(null);
  /** `auto`: the photo fitLoaded has decided for (whole or cropped), so EARLY_FIT_SCRIPT's mark can go. */
  const [decidedUrl, setDecidedUrl] = useState<string | null>(null);
  /**
   * The photo that has loaded, and the copy of it the browser chose (`currentSrc`, one of the srcset's): the
   * blurred backdrop (which `loading="lazy"` doesn't cover) waits for it, and reuses that copy, so it costs
   * no second download.
   */
  const [loaded, setLoaded] = useState<{ url: string; src: string } | null>(null);
  const loadedUrl = loaded?.url ?? null;
  /** `poster`: the loaded image that's a portrait poster, and whether the box is portrait now. */
  const [portraitUrl, setPortraitUrl] = useState<string | null>(null);
  const [boxPortrait, setBoxPortrait] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl;
  const contain =
    showImage &&
    (fit === "contain" ||
      (fit === "auto" && containedUrl === imageUrl) ||
      (fit === "poster" && portraitUrl === imageUrl && !boxPortrait));
  const position = imageFocus ? `${imageFocus.x}% ${imageFocus.y}%` : undefined;
  const photo = imageUrl ? responsivePhoto(imageUrl, sizes) : null;
  const backdropSrc = loaded && loaded.url === imageUrl ? loaded.src : photo?.src;
  /** The page's main photo with `auto`: the decision is made before the page's script runs (EARLY_FIT_SCRIPT). */
  const early = fit === "auto" && priority === true && showImage;
  // The script itself is only in the server's HTML (and the render that takes it over): rendered in the browser it
  // would never run, and React says so.
  const fromServer = useSyncExternalStore(neverChanges, notFromServer, isFromServer);
  /** A lazy photo may fade in as it lands; the page's main photo (and any `when-shown` one) and the push-in never do. */
  const fades = !priority && !motion;

  // The decision is React's from here on: in the same commit that draws it, so nothing flickers.
  useLayoutEffect(() => {
    if (decidedUrl !== null) boxRef.current?.removeAttribute(EARLY_FIT_ATTRIBUTE);
  }, [decidedUrl]);

  // `poster`: the box's shape can change with the viewport (the banner is 4:5 below 640px and 2:1 or
  // 5:2 from it), so it's observed rather than measured once on load. The first observation reports
  // the current size.
  useEffect(() => {
    const box = boxRef.current;
    if (fit !== "poster" || !box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setBoxPortrait(height > width);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [fit]);

  /**
   * `auto`: a loaded image is shown whole (contained) rather than cropped when either it's a
   * portrait poster in a box that isn't portrait, or the box is a much wider strip than the image
   * (1.3 times or more, e.g. a 3:2 photo in the event page's phone strip), where cropping to fill
   * would lose a third of it or more. A wide image in a squarer box still fills it. `poster`: only
   * whether it's a portrait poster is noted here; the box's shape is the observer's (above).
   */
  function fitLoaded(img: HTMLImageElement) {
    // Whatever the fit now: a photo loaded under another fit (the editor's preview, before "whole") is loaded still.
    if (img.naturalWidth && imageUrl) {
      const src = img.currentSrc || img.src;
      // Unchanged keeps the same object: the ref callback below runs on every render, so a new one would loop.
      setLoaded((was) => (was?.url === imageUrl && was.src === src ? was : { url: imageUrl, src }));
    }
    if (fit === "cover" || fit === "contain" || !img.naturalWidth || !img.naturalHeight) return;
    const portraitPoster = img.naturalHeight / img.naturalWidth >= PORTRAIT_POSTER;
    if (fit === "poster") {
      setPortraitUrl(portraitPoster ? (imageUrl ?? null) : null);
      return;
    }
    const box = img.parentElement?.getBoundingClientRect();
    const boxNotPortrait = !box || box.height <= box.width;
    const mismatch = box && box.width > 0 && box.height > 0 ? (img.naturalWidth / img.naturalHeight) / (box.width / box.height) : 1;
    const stripBox = mismatch <= 1 / FAR_STRIP;
    setContainedUrl((portraitPoster && boxNotPortrait) || stripBox ? (imageUrl ?? null) : null);
    setDecidedUrl(imageUrl ?? null);
  }

  return (
    <div
      ref={boxRef}
      aria-hidden="true"
      // EARLY_FIT_SCRIPT may have marked the box (EARLY_FIT_ATTRIBUTE) before React sees it.
      suppressHydrationWarning={early || undefined}
      className={`relative overflow-hidden ${className ?? ""}`}
      // Behind a photo that fills the box, a neutral surface, not the poster colour: phones anti-alias
      // the rounded clip's edge, and a bright poster colour showed through as a thin line under it.
      style={{ backgroundColor: contain ? "var(--ink)" : showImage ? "var(--surface)" : poster.background }}
    >
      {/* A poster shown whole (contain) sits on a blurred, enlarged copy of itself rather than flat
          black, so the letterboxing reads as the poster's own colours. Decorative (the box is aria-hidden).
          `contain` (always whole): only once the photo has loaded, so a lazy photo off screen (a later banner
          slide) isn't fetched early by its backdrop; the photo itself is contained from the first paint. */}
      {contain && backdropSrc && (fit !== "contain" || loadedUrl === imageUrl) ? (
        <div
          data-art-backdrop=""
          className="absolute inset-0 scale-125 bg-cover bg-center opacity-60 blur-2xl"
          style={{ backgroundImage: `url(${JSON.stringify(backdropSrc)})`, backgroundPosition: position }}
        />
      ) : early ? (
        // The backdrop's place, empty and not drawn until the photo is to be shown whole: EARLY_FIT_SCRIPT fills
        // it in before the page's script runs, and the branch above takes it over (the same element) after.
        <div
          data-art-backdrop=""
          className="absolute inset-0 hidden scale-125 bg-cover bg-center opacity-60 blur-2xl"
          style={{ backgroundPosition: position }}
          // EARLY_FIT_SCRIPT may have given it its picture before React sees it.
          suppressHydrationWarning
        />
      ) : null}
      {showImage && photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote/organiser-supplied URLs; sized by the parent
        <img
          src={photo.src}
          srcSet={photo.srcSet}
          sizes={photo.sizes}
          alt={alt}
          loading={priority === true ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          decoding="async"
          // On a server-rendered page the image can fail before React attaches
          // onError; catch that here so the poster art still shows. A width of 0
          // isn't proof: with a srcset it's divided by the copy's density, so a loaded
          // photo reads 0 while the page is about 1px wide (a full-page screenshot, a
          // view not yet sized). decode() rejects only for a photo that can't be shown.
          ref={(img) => {
            // A photo still on its way once the page is up fades in over the grey box when it lands (docs/design/
            // motion.md, "Late photo"; app/globals.css). Never the page's main photo (priority: the LCP, painted as
            // soon as it arrives), nor one with the push-in. Marked by script only, so without it nothing is hidden.
            if (img && fades && !img.complete && !img.hasAttribute("data-art-fade")) img.setAttribute("data-art-wait", "");
            if (!img || !img.complete || !img.currentSrc) return;
            if (img.naturalWidth > 0) {
              fitLoaded(img);
              return;
            }
            const src = img.currentSrc;
            img.decode().catch(() => {
              // Also rejects when the browser moves on to another copy: that one's own load or error decides.
              if (img.complete && img.currentSrc === src && img.naturalWidth === 0) setFailedUrl(imageUrl ?? null);
            });
          }}
          onError={() => setFailedUrl(imageUrl ?? null)}
          onLoad={(event) => {
            const img = event.currentTarget;
            if (img.hasAttribute("data-art-wait")) {
              img.removeAttribute("data-art-wait");
              img.setAttribute("data-art-fade", "");
            }
            fitLoaded(img);
          }}
          style={contain ? undefined : { objectPosition: position }}
          className={`absolute inset-0 h-full w-full ${contain ? "object-contain" : "object-cover"} ${motion ? "ken-burns" : ""} ${imgClassName ?? ""}`.replace(/\s+/g, " ").trim()}
        />
      ) : null}
      {showImage && photo && early && fromServer && <script dangerouslySetInnerHTML={{ __html: EARLY_FIT_SCRIPT }} />}
      {showImage && photo ? null : scene ? (
        renderSceneWord(poster, scene)
      ) : (
      <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full">
        <text
          x="50"
          y="78"
          textAnchor="middle"
          fontSize="95"
          fontFamily="var(--face-display)"
          letterSpacing="var(--display-tracking)"
          fill="#ffffff"
          opacity="0.08"
        >
          {title.charAt(0).toUpperCase()}
        </text>
        {renderPattern(poster)}
      </svg>
      )}
      {/* A paper-tone poster on the white page (Light), or a black one on the black page (Dark),
          would have no edge: a 1px inset foreground line gives it one, in that theme only. */}
      {!showImage && isPaperTone(poster.background) && (
        <span className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-foreground ring-inset dark:hidden" />
      )}
      {!showImage && isInkTone(poster.background) && (
        <span className="pointer-events-none absolute inset-0 hidden rounded-[inherit] ring-1 ring-foreground ring-inset dark:block" />
      )}
      {children && <div className="absolute inset-0 flex items-end p-3">{children}</div>}
    </div>
  );
}

/** Light page colours (the cream poster colourway, white, sunken paper), on which a poster needs an edge in Light. */
function isPaperTone(colour: string): boolean {
  return ["#fffae7", "#ffffff", "#f2ecd6", "#f3f2ee"].includes(colour.toLowerCase());
}

/** Black, the Dark page's own colour, on which a poster needs an edge in Dark. */
function isInkTone(colour: string): boolean {
  return ["#000000", "#000"].includes(colour.toLowerCase());
}
