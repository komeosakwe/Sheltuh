import { hasLocalMatch } from "next/dist/shared/lib/match-local-pattern";
import { describe, expect, it } from "vitest";
import { nextConfig } from "@/next.config";
import {
  BANNER_COVER_PHOTO_SIZES,
  BANNER_PHOTO_SIZES,
  CARD_PHOTO_SIZES,
  EVENT_PAGE_PHOTO_SIZES,
  isOptimizablePhoto,
  responsivePhoto,
} from "@/lib/responsive-image";

/**
 * Stock photos at the size their box needs (lib/responsive-image.ts), through the image optimizer; an
 * organiser's event photo never goes through it (an optimized copy outlives its takedown: next.config.ts),
 * and uses its own sized copies instead (lib/event-photo-sizes.ts).
 */

const EVENT_PHOTO = "/api/events/5b0e1c8a-3f7d-4e2b-9a61-0c8d7e6f5a4b/image?v=1730000000";

describe("responsivePhoto", () => {
  it("serves the stock photos from the optimizer, as a srcset for the box's sizes", () => {
    const src = "/events/street-market.jpg";
    const photo = responsivePhoto(src, CARD_PHOTO_SIZES);
    expect(photo.sizes).toBe(CARD_PHOTO_SIZES);
    const candidates = (photo.srcSet ?? "").split(", ");
    expect(candidates.length).toBeGreaterThan(3);
    for (const candidate of candidates) {
      expect(candidate).toMatch(new RegExp(`^/_next/image\\?url=${encodeURIComponent(src).replace(/[.?]/g, "\\$&")}&w=\\d+&q=75 \\d+w$`));
    }
    // A small phone's copy is there (not only full-screen desktop widths).
    expect(candidates.some((c) => / 640w$/.test(c))).toBe(true);
    expect(photo.src).toMatch(/^\/_next\/image\?url=/);
  });

  it("serves an organiser's photo from its own sized copies (&w=), never the optimizer", () => {
    const photo = responsivePhoto(EVENT_PHOTO, CARD_PHOTO_SIZES);
    expect(photo).toEqual({
      src: `${EVENT_PHOTO}&w=1280`,
      srcSet: [320, 640, 1280, 1920].map((w) => `${EVENT_PHOTO}&w=${w} ${w}w`).join(", "),
      sizes: CARD_PHOTO_SIZES,
    });
    // Without sizes (the editor's preview, the focus control): the photo as stored.
    expect(responsivePhoto(EVENT_PHOTO, undefined)).toEqual({ src: EVENT_PHOTO });
  });

  it("leaves anything else as it is: no sizes, an upload's object URL, another site's photo, an unversioned URL", () => {
    expect(responsivePhoto("/events/street-market.jpg", undefined)).toEqual({ src: "/events/street-market.jpg" });
    for (const src of [
      "/api/events/5b0e1c8a-3f7d-4e2b-9a61-0c8d7e6f5a4b/image",
      `${EVENT_PHOTO}&w=640`,
      `https://example.com${EVENT_PHOTO}`,
      "blob:http://localhost/1234",
      "https://example.com/photo.jpg",
      "/events/../secret.jpg",
      "/events/photo.svg",
      "/events/here-and-now/story-card",
      "/events/Photo.JPG",
      "/events/photo.Webp",
    ]) {
      expect(isOptimizablePhoto(src)).toBe(false);
      expect(responsivePhoto(src, BANNER_PHOTO_SIZES)).toEqual({ src });
    }
  });
});

describe("the image optimizer's paths (next.config.ts images.localPatterns)", () => {
  const patterns = nextConfig.images?.localPatterns;

  it("takes the photo files in public/events, public/home and public/brand", () => {
    for (const src of [
      "/events/street-market.jpg",
      "/events/jazz-drummer.webp",
      "/events/photo.jpeg",
      "/events/photo.png",
      "/home/people/person-1.webp",
      "/brand/auth-smileys-street.jpg",
    ]) {
      expect(hasLocalMatch(patterns, src), src).toBe(true);
    }
  });

  it("refuses an event's photo route, an app route, a query string and anything that isn't an image file", () => {
    for (const src of [
      "/api/events/x/image?v=1",
      EVENT_PHOTO,
      "/api/events/5b0e1c8a-3f7d-4e2b-9a61-0c8d7e6f5a4b/image",
      "/events/x/story-card",
      "/events/here-and-now",
      "/events/x/photo.jpg",
      "/events/street-market.jpg?v=1",
      "/home/people/person-1.webp?x=1",
      "/events/photo.svg",
      "/home",
      "/home/people",
      "/brand/sheltuh-u.svg",
      "/brand/x/photo.jpg",
      "/brand/auth-smileys-street.jpg?v=1",
      "/api/organisers/x/cover?size=small",
    ]) {
      expect(hasLocalMatch(patterns, src), src).toBe(false);
    }
  });

  it("every photo responsivePhoto sends to the optimizer is one it takes (an upper-case extension is neither)", () => {
    for (const src of [
      "/events/street-market.jpg",
      "/events/Street-Market.jpg",
      "/events/photo.jpeg",
      "/events/photo.png",
      "/events/jazz-drummer.webp",
      "/events/Photo.JPG",
      "/events/photo.JPEG",
      "/events/photo.PNG",
      "/events/photo.Webp",
    ]) {
      expect(isOptimizablePhoto(src), src).toBe(hasLocalMatch(patterns, src));
    }
    expect(hasLocalMatch(patterns, "/events/Photo.JPG")).toBe(false);
    expect(responsivePhoto("/events/Photo.JPG", CARD_PHOTO_SIZES)).toEqual({ src: "/events/Photo.JPG" });
  });

  it("serves AVIF or WebP, and keeps each copy at least an hour", () => {
    expect(nextConfig.images?.minimumCacheTTL).toBe(3600);
    expect(nextConfig.images?.formats).toEqual(["image/avif", "image/webp"]);
  });
});

/**
 * What a browser makes of a `sizes` attribute: the first clause whose media condition holds on this screen gives the
 * box's width in CSS pixels; that times the screen's density is the width wanted, and the smallest copy at least
 * that wide is the one downloaded. Only the conditions these constants use.
 */
function copyChosen(sizes: string, screen: { width: number; dpr: number }, copies: readonly number[] = [320, 640, 1280, 1920]): number {
  const holds = (condition: string) =>
    condition.split(" and ").every((part) => {
      const [, feature, value, unit] = /^\((min-width|max-width|min-resolution): ([\d.]+)(px|rem|dppx)\)$/.exec(part.trim()) ?? [];
      if (!feature) throw new Error(`unknown condition: ${part}`);
      const n = Number(value) * (unit === "rem" ? 16 : 1);
      return feature === "min-width" ? screen.width >= n : feature === "max-width" ? screen.width <= n : screen.dpr >= n;
    });
  for (const clause of sizes.split(", ")) {
    const [, condition, length, unit] = /^(?:(.+) )?([\d.]+)(px|vw)$/.exec(clause) ?? [];
    if (!length) throw new Error(`unknown clause: ${clause}`);
    if (condition && !holds(condition)) continue;
    const wanted = (unit === "vw" ? (Number(length) / 100) * screen.width : Number(length)) * screen.dpr;
    return copies.find((copy) => copy >= wanted) ?? copies[copies.length - 1];
  }
  throw new Error("no clause applied");
}

describe("a phone never downloads more of a photo than its screen can show", () => {
  const PHONES = [
    { width: 320, dpr: 2 },
    { width: 360, dpr: 3 },
    { width: 375, dpr: 2 },
    { width: 390, dpr: 3 },
    { width: 412, dpr: 2.625 },
    { width: 412, dpr: 3.5 },
    { width: 430, dpr: 3 },
    { width: 360, dpr: 4 },
    { width: 480, dpr: 2 },
  ];
  /** Wider than a phone, still one column: a small tablet upright, a narrow window, a zoomed page. */
  const BETWEEN = [
    { width: 481, dpr: 2 },
    { width: 600, dpr: 1.5 },
    { width: 600, dpr: 2 },
    { width: 700, dpr: 2 },
    { width: 744, dpr: 2 },
    { width: 767, dpr: 2 },
    { width: 600, dpr: 3 },
  ];

  it("the event page's photo and a card's: the 640 copy on every phone, at any density", () => {
    for (const phone of PHONES) {
      expect([phone, copyChosen(EVENT_PAGE_PHOTO_SIZES, phone)]).toEqual([phone, 640]);
      expect([phone, copyChosen(CARD_PHOTO_SIZES, phone)]).toEqual([phone, 640]);
    }
    // A plain 1x screen that narrow asks for what it needs, as before.
    expect(copyChosen(EVENT_PAGE_PHOTO_SIZES, { width: 390, dpr: 1 })).toBe(640);
    expect(copyChosen(CARD_PHOTO_SIZES, { width: 320, dpr: 1 })).toBe(320);
  });

  it("between a phone and a tablet (481 to 767px at 2x) a near-full-width photo gets the 1280 copy, not a soft 640", async () => {
    for (const screen of BETWEEN) {
      expect([screen, copyChosen(CARD_PHOTO_SIZES, screen)]).toEqual([screen, 1280]);
      expect([screen, copyChosen(BANNER_COVER_PHOTO_SIZES, screen)]).toEqual([screen, 1280]);
    }
    // The event page's strip, to 640px; from there its photo is as on a tablet (what its box needs).
    for (const screen of BETWEEN.filter((s) => s.width < 640)) {
      expect([screen, copyChosen(EVENT_PAGE_PHOTO_SIZES, screen)]).toEqual([screen, 1280]);
    }
    expect(copyChosen(EVENT_PAGE_PHOTO_SIZES, { width: 700, dpr: 2 })).toBe(1920);
    expect(copyChosen(EVENT_PAGE_PHOTO_SIZES, { width: 700, dpr: 1 })).toBe(1280);
  });

  it("the home banner: the 1280 copy on every phone (it's drawn 840px wide there), never the 1920", () => {
    for (const phone of PHONES) {
      expect([phone, copyChosen(BANNER_COVER_PHOTO_SIZES, phone)]).toEqual([phone, 1280]);
      expect([phone, copyChosen(BANNER_PHOTO_SIZES, phone)]).toEqual([phone, 1280]);
    }
    expect(copyChosen(BANNER_COVER_PHOTO_SIZES, { width: 390, dpr: 1 })).toBe(1280);
  });

  it("wider screens are untouched: tablets and desktops get the copy their box needs", () => {
    // The event page: a full-width strip on a tablet, 58% and 66% of a desktop.
    expect(copyChosen(EVENT_PAGE_PHOTO_SIZES, { width: 768, dpr: 2 })).toBe(1920);
    expect(copyChosen(EVENT_PAGE_PHOTO_SIZES, { width: 1024, dpr: 1 })).toBe(640);
    expect(copyChosen(EVENT_PAGE_PHOTO_SIZES, { width: 1280, dpr: 1 })).toBe(1280);
    expect(copyChosen(EVENT_PAGE_PHOTO_SIZES, { width: 1440, dpr: 2 })).toBe(1920);
    // A card: two, three and four columns.
    expect(copyChosen(CARD_PHOTO_SIZES, { width: 768, dpr: 2 })).toBe(1280);
    expect(copyChosen(CARD_PHOTO_SIZES, { width: 1280, dpr: 1 })).toBe(320);
    expect(copyChosen(CARD_PHOTO_SIZES, { width: 1440, dpr: 2 })).toBe(1280);
    // The banner: the window's width.
    expect(copyChosen(BANNER_COVER_PHOTO_SIZES, { width: 1280, dpr: 1 })).toBe(1280);
    expect(copyChosen(BANNER_COVER_PHOTO_SIZES, { width: 1440, dpr: 2 })).toBe(1920);
    expect(copyChosen(BANNER_PHOTO_SIZES, { width: 1024, dpr: 2 })).toBe(1920);
  });
});
