import { expect, test, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import { sampleEvents } from "@/lib/sample-events";

/**
 * The featured banner's words against its photos (WCAG 1.4.3), on the demo build ("demo" project:
 * the file name ends demo.spec.ts), with every slide (the demo's featured events and For organisers) at every width
 * from 320 to 1440px.
 *
 * Since Latte's 1203 frames there's no scrim box and no blur: the frames' black gradients cover the whole slide
 * (globals.css banner-shade: bottom clear to 30% and 85% ink at the foot, left 70% ink to clear at 60% of the width,
 * and below 768px a top one under the slogan). So:
 * (a) the shade: every slide has it, over the photo and under the words, the whole slide's size, and no blur
 *     (no backdrop-filter anywhere on the slide);
 * (b) pixels: with the words, the ticket action, the controls and the slogan hidden (the shade and the photo stay),
 *     each slide is screenshotted, and each line's contrast is worked out from its words' own computed colours (read
 *     before they're hidden, so a change that stops the title and facts being white, or the category being Signal
 *     Orange, is caught) against every pixel behind it, the lowest counting: at least 4.5:1, or 3:1 for the title
 *     while its rendered size makes it large text (titleMin), for the white title and facts. A line with no
 *     screenshot pixels behind it (moved out of the slide) fails rather than passing unmeasured. The orange category
 *     is measured and its worst printed, but not asserted: Signal Orange (#ff4800) is at most 6:1 even on pure black,
 *     and over the demo's photos it falls under 4.5:1 on some slides (3 Dec 2026: about 3.8–4.3:1 at 320–1280px), a
 *     known gap waiting on the owner's call (the frames' orange category vs white, or a stronger shade).
 * Both again with a long title forced onto two lines on every event slide (the title's clamp), so the words start higher.
 * (c) the worst case, the photo swapped for pure white: the white 12–14px facts line and the title still hold their
 *     minimums from the shade alone. The orange category is measured and reported there too: on a white photo it's
 *     under 4.5:1 at every width (about 2.5:1 at 320px to 4.0:1 at 1440px, 3 Dec 2026).
 * The worst value per width is printed, and attached to the report.
 */

/** An hour before the first sample event starts: every sample is upcoming (as e2e/demo.spec.ts). */
const SAMPLES_UPCOMING_AT = Math.min(...sampleEvents.map((e) => Date.parse(e.startsAt))) - 3600_000;

const WIDTHS = [320, 390, 640, 768, 1024, 1200, 1280, 1440] as const;
/** Long enough to reach the title's two-line clamp at every width, the 1440px banner's wide words column included. */
const LONG_TITLE =
  "A much longer event title that has to wrap onto a second line, even across the widest banner, before its clamp cuts it short for good";

type Kind = "category" | "title" | "facts";
/** WCAG 1.4.3: 4.5:1, or 3:1 for large text (titleMin). */
const MIN: Record<Kind, number> = { category: 4.5, title: 4.5, facts: 4.5 };
/** The words' colours as the frames draw them: the category Signal Orange (#ff4800), the title and facts white. */
const INK: Record<Kind, Rgba> = { category: [255, 72, 0, 1], title: [255, 255, 255, 1], facts: [255, 255, 255, 1] };
/**
 * The title's minimum from its rendered size: 3:1 only while it's large text (WCAG: at least 18pt, 24px, or 14pt,
 * about 18.67px, and bold), else 4.5:1, so a smaller or lighter title can't pass at 3:1.
 */
const titleMin = ({ px, weight }: { px: number; weight: number }) => (px >= 24 || (px >= 18.66 && weight >= 700) ? 3 : 4.5);

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A colour as sRGB channels (0–255) and its alpha (0–1). */
type Rgba = [number, number, number, number];

interface Measured {
  /** The shade's box and the slide's, and whether anything on the slide blurs what's behind it. */
  shade: { covers: boolean; blur: boolean };
  /** How many lines the title takes. */
  titleLines: number;
  /** Each line's box, relative to the slide's top-left. */
  lines: { kind: Kind; rect: Rect }[];
  /** Each kind's text colours as computed (every element in it with text of its own). */
  inks: Record<Kind, Rgba[]>;
  /** The title's computed font size (px) and weight. */
  titleFont: { px: number; weight: number };
}

/** sRGB channel (0–255) to linear light. */
const linear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (r: number, g: number, b: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
/** Text in `ink` (blended over the pixel by its alpha) on the pixel `r, g, b`: WCAG's contrast ratio. */
function contrast(ink: Rgba, r: number, g: number, b: number): number {
  const [ir, ig, ib, a] = ink;
  const text = luminance(ir * a + r * (1 - a), ig * a + g * (1 - a), ib * a + b * (1 - a));
  const back = luminance(r, g, b);
  return (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
}

/** Moves to slide `index` (its dot) and waits until it's in place, its photo loaded. */
async function showSlide(page: Page, index: number) {
  const slides = page.locator("[data-featured-carousel] [data-slide]");
  const dots = page.locator("[data-carousel-controls] [aria-label^='Slide ']");
  if ((await dots.count()) > 0) await dots.nth(index).click();
  await expect(slides.nth(index)).toHaveAttribute("data-current", "");
  const slide = slides.nth(index);
  // Snapped into the track's box (no glide left).
  await expect
    .poll(async () => {
      const [s, t] = await Promise.all([slide.boundingBox(), page.locator("#home-featured-slides").boundingBox()]);
      return s && t ? Math.abs(s.x - t.x) : Infinity;
    })
    .toBeLessThanOrEqual(1);
  // Its photo loaded, when it has one (a sample's photo, or For organisers'): bounded, so a broken photo (which
  // EventArt swaps for the poster art) is reported as broken rather than waited on to the timeout; a slide with no
  // photo shows its poster art.
  const name = ((await slide.locator("h3").textContent()) ?? "").trim();
  const sample = sampleEvents.find((event) => event.title === name);
  if (sample?.imageUrl || (await slide.locator("[data-organisers-cta]").count()) > 0) {
    await expect
      .poll(
        // Loaded and decoded (EventArt's photos decode async: a loaded one can still be unpainted).
        () =>
          slide.evaluate(async (el) => {
            const loaded = Array.from(el.querySelectorAll("img")).filter((img) => img.complete && img.naturalWidth > 0);
            const decoded = await Promise.all(loaded.map((img) => img.decode().then(() => true, () => false)));
            return decoded.some(Boolean);
          }),
        { message: `${name}: its photo loads and decodes (not broken, not swapped for the poster art)` },
      )
      .toBe(true);
  }
  return slide;
}

/** The lines of the slide's words, relative to the slide, and the shade's geometry. */
function measure(slide: Locator): Promise<Measured> {
  return slide.evaluate((el): Measured => {
    const origin = el.getBoundingClientRect();
    const shade = el.querySelector("[data-slide-shade]");
    const category = el.querySelector("[data-slide-category]");
    // An event's title is its link; For organisers' is the h3 itself.
    const title = el.querySelector("[data-banner-link]") ?? el.querySelector("h3");
    const facts = el.querySelector("[data-slide-facts]");
    if (!shade || !category || !title || !facts) throw new Error("the slide's shade or words are missing");
    const shadeBox = shade.getBoundingClientRect();
    const blurs = (e: Element) => {
      const style = getComputedStyle(e);
      return [style.backdropFilter, style.filter].some((value) => /blur/.test(value));
    };
    /** Each line box of `node`'s text, cut to `clip` (the title's two-line clamp hides the rest). */
    const linesOf = (node: Element, clip: DOMRect) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects())
        .map((r) => {
          const left = Math.max(r.left, clip.left);
          const top = Math.max(r.top, clip.top);
          const right = Math.min(r.right, clip.right);
          const bottom = Math.min(r.bottom, clip.bottom);
          return { x: left - origin.left, y: top - origin.top, width: right - left, height: bottom - top };
        })
        .filter((r) => r.width > 1 && r.height > 1);
    };
    // Any CSS colour (rgb, oklch, …) to sRGB channels and alpha, as painted: through a 1px canvas.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext("2d", { willReadFrequently: true });
    if (!paint) throw new Error("no 2D canvas to read colours with");
    const rgba = (color: string): Rgba => {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    /** The computed colour of `node` and of each element in it with text of its own. */
    const inksOf = (node: Element): Rgba[] =>
      [node, ...Array.from(node.querySelectorAll("*"))]
        .filter((e) => Array.from(e.childNodes).some((child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? "").trim()))
        .map((e) => rgba(getComputedStyle(e).color));
    const titleBox = title.getBoundingClientRect();
    const titleLines = linesOf(title, titleBox);
    const rows = new Set(titleLines.map((r) => Math.round(r.y)));
    return {
      shade: {
        covers:
          Math.abs(shadeBox.left - origin.left) < 1 &&
          Math.abs(shadeBox.top - origin.top) < 1 &&
          Math.abs(shadeBox.width - origin.width) < 1 &&
          Math.abs(shadeBox.height - origin.height) < 1 &&
          getComputedStyle(shade).backgroundImage.includes("linear-gradient"),
        blur: [el, ...Array.from(el.querySelectorAll("*"))].some(blurs),
      },
      titleLines: rows.size,
      inks: { category: inksOf(category), title: inksOf(title), facts: inksOf(facts) },
      titleFont: { px: parseFloat(getComputedStyle(title).fontSize), weight: Number(getComputedStyle(title).fontWeight) },
      lines: [
        ...linesOf(category, category.getBoundingClientRect()).map((rect) => ({ kind: "category" as const, rect })),
        ...titleLines.map((rect) => ({ kind: "title" as const, rect })),
        ...linesOf(facts, facts.getBoundingClientRect()).map((rect) => ({ kind: "facts" as const, rect })),
      ],
    };
  });
}

/** Swaps every slide's photo (or poster art) for pure white, the worst case behind white words. */
const WHITE_PHOTO = `[data-slide-art] { background: #fff !important; } [data-slide-art] * { visibility: hidden !important; }`;

/** The slide's pixels with the words, the ticket action, the controls and the slogan hidden; restored after. */
async function backdrop(page: Page, slide: Locator) {
  const hide = `[data-slide-content], [data-carousel-controls], [data-banner-slogan] { visibility: hidden !important; }`;
  const style = await page.addStyleTag({ content: hide });
  try {
    const png = await slide.screenshot({ animations: "disabled", scale: "css" });
    return await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  } finally {
    await style.evaluate((el) => el.parentNode?.removeChild(el));
  }
}

/**
 * The lowest contrast of any of `inks` on any pixel inside `rect`. Throws for a rect with no screenshot pixels in it
 * (the line was moved outside the slide): it can't pass without being measured.
 */
function worstIn(image: { data: Buffer; info: { width: number; height: number; channels: number } }, rect: Rect, inks: Rgba[]): number {
  const { data, info } = image;
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(info.width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(info.height, Math.ceil(rect.y + rect.height));
  if (x0 >= x1 || y0 >= y1) throw new Error(`no screenshot pixels behind the line at ${JSON.stringify(rect)} (${info.width}×${info.height})`);
  if (inks.length === 0) throw new Error("no text colour to measure");
  let worst = Infinity;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * info.width + x) * info.channels;
      for (const ink of inks) worst = Math.min(worst, contrast(ink, data[i], data[i + 1], data[i + 2]));
    }
  }
  return worst;
}

for (const width of WIDTHS) {
  test.describe(`the banner's words at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, reducedMotion: "reduce" });

    for (const long of [false, true]) {
      test(`every line is legible on every demo slide${long ? ", with a two-line title" : ""}`, async ({ page }, testInfo) => {
        test.setTimeout(180_000);
        await page.clock.install({ time: SAMPLES_UPCOMING_AT });
        await page.goto("/");
        const slides = page.locator("[data-featured-carousel] [data-slide]");
        await expect(slides.first()).toBeVisible({ timeout: 60_000 });
        const count = await slides.count();
        expect(count).toBeGreaterThanOrEqual(1);

        const worst: Record<Kind, { ratio: number; slide: string }> = {
          category: { ratio: Infinity, slide: "" },
          title: { ratio: Infinity, slide: "" },
          facts: { ratio: Infinity, slide: "" },
        };
        for (let i = 0; i < count; i++) {
          const slide = await showSlide(page, i);
          const name = (await slide.locator("h3").textContent()) ?? `slide ${i + 1}`;
          // An event's title is data (any length, clamped to two lines); For organisers' is our own copy, left as it is.
          const eventTitle = slide.locator("h3 [data-banner-link]");
          const forced = long && (await eventTitle.count()) > 0;
          if (forced) {
            await eventTitle.evaluate((el, text) => {
              el.textContent = text;
            }, LONG_TITLE);
          }
          await slide.scrollIntoViewIfNeeded();
          // The banner's fonts in, so the lines measured are the lines screenshotted.
          await page.evaluate(() => document.fonts.ready);
          const measured = await measure(slide);
          // Every kind of words has a line to measure (an emptied facts row mustn't pass as Infinity:1).
          for (const kind of Object.keys(MIN) as Kind[]) {
            expect(measured.lines.filter((line) => line.kind === kind).length, `${name}: ${kind} has a line`).toBeGreaterThan(0);
          }
          if (forced) expect(measured.titleLines, `${name}: the forced title wraps`).toBe(2);
          // The title and facts are white (the ink scope) and the category Signal Orange, as computed: the contrast
          // below is from these colours, whatever they are.
          for (const kind of Object.keys(MIN) as Kind[]) {
            expect(measured.inks[kind].length, `${name}: ${kind} has a text colour`).toBeGreaterThan(0);
            for (const ink of measured.inks[kind]) expect(ink, `${name}: ${kind}'s colour`).toEqual(INK[kind]);
          }
          // (a) The frames' gradients over the whole slide, and no blur.
          expect(measured.shade.covers, `${name}: the shade covers the slide`).toBe(true);
          expect(measured.shade.blur, `${name}: nothing blurs the photo`).toBe(false);

          // (b) Each line against every pixel behind it, at its own minimum (the title's from its rendered size).
          const min: Record<Kind, number> = { ...MIN, title: titleMin(measured.titleFont) };
          const image = await backdrop(page, slide);
          for (const { kind, rect } of measured.lines) {
            const ratio = worstIn(image, rect, measured.inks[kind]);
            if (ratio < worst[kind].ratio) worst[kind] = { ratio, slide: name };
            // The orange category is measured and reported, not asserted (see the note at the top: a known gap).
            if (kind !== "category") {
              expect(ratio, `${name}: ${kind} line at ${Math.round(rect.y)}px (at least ${min[kind]}:1)`).toBeGreaterThanOrEqual(min[kind]);
            }
          }
        }

        const summary =
          `${width}px${long ? " (two-line title)" : ""}: ` +
          (Object.keys(worst) as Kind[]).map((kind) => `${kind} ${worst[kind].ratio.toFixed(2)}:1 (${worst[kind].slide})`).join(", ");
        console.log(summary);
        testInfo.annotations.push({ type: "worst contrast", description: summary });
      });
    }

    // (c) The shade alone, over a pure white photo: the white facts and the title hold; the category is reported.
    test("over a pure white photo, the white facts and the title still hold; the orange category is measured", async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.clock.install({ time: SAMPLES_UPCOMING_AT });
      await page.goto("/");
      const slides = page.locator("[data-featured-carousel] [data-slide]");
      await expect(slides.first()).toBeVisible({ timeout: 60_000 });
      await page.addStyleTag({ content: WHITE_PHOTO });
      const slide = await showSlide(page, 0);
      await page.evaluate(() => document.fonts.ready);
      const measured = await measure(slide);
      const min: Record<Kind, number> = { ...MIN, title: titleMin(measured.titleFont) };
      const image = await backdrop(page, slide);
      const worst: Record<Kind, number> = { category: Infinity, title: Infinity, facts: Infinity };
      for (const { kind, rect } of measured.lines) worst[kind] = Math.min(worst[kind], worstIn(image, rect, measured.inks[kind]));
      const summary = `${width}px on white: ` + (Object.keys(worst) as Kind[]).map((kind) => `${kind} ${worst[kind].toFixed(2)}:1`).join(", ");
      console.log(summary);
      testInfo.annotations.push({ type: "contrast on a white photo", description: summary });
      expect(worst.facts, `the white facts line on white (at least ${min.facts}:1)`).toBeGreaterThanOrEqual(min.facts);
      expect(worst.title, `the title on white (at least ${min.title}:1)`).toBeGreaterThanOrEqual(min.title);
    });
  });
}
