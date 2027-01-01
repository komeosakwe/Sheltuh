// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import EventArt from "@/components/EventArt";
import type { EventPoster } from "@/lib/types";

afterEach(cleanup);

const poster: EventPoster = { pattern: "burst", background: "#000", primary: "#f00", secondary: "#fff" };

describe("EventArt", () => {
  it("shows the generated poster art when there is no photo", () => {
    const { container } = render(<EventArt poster={poster} title="Neon Static" />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  // docs/design/motion.md, "Poster fallback": the scene word repeated in Bootzy, in the poster's colour.
  it("repeats the scene word in place of the pattern when it's given one and there's no photo", () => {
    const { container, rerender } = render(<EventArt poster={poster} title="Neon Static" scene="Music" />);
    const scene = container.querySelector("[data-art-scene]");
    expect(scene).not.toBeNull();
    expect(scene?.textContent).toMatch(/MUSIC MUSIC/);
    expect(scene?.querySelector("text")).toHaveAttribute("fill", "#f00");
    rerender(<EventArt poster={poster} title="Neon Static" scene="Pop Ups" />);
    expect(container.querySelector("[data-art-scene]")?.textContent).toMatch(/POP UPS · POP UPS/);
    rerender(<EventArt poster={poster} title="Neon Static" scene="Music" imageUrl="/events/x.jpg" />);
    expect(container.querySelector("[data-art-scene]")).toBeNull();
  });

  // docs/design/motion.md, "Late photo": waits over the grey and fades in on load; never the priority image.
  it("fades a late photo in once it loads, and never holds a priority one", () => {
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/x.jpg" />);
    const img = () => container.querySelector("img") as HTMLImageElement;
    expect(img()).toHaveAttribute("data-art-wait");
    fireEvent.load(img());
    expect(img()).not.toHaveAttribute("data-art-wait");
    expect(img()).toHaveAttribute("data-art-fade");
    cleanup();
    const lead = render(<EventArt poster={poster} title="x" imageUrl="/events/y.jpg" priority />);
    expect(lead.container.querySelector("img")).not.toHaveAttribute("data-art-wait");
  });

  it("shows the photo when there is one, and falls back to the poster art if it fails to load", () => {
    const { container } = render(<EventArt poster={poster} title="Neon Static" imageUrl="/events/x.jpg" />);
    const img = container.querySelector("img");
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute("src", "/events/x.jpg");

    fireEvent.error(img as HTMLImageElement);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("puts a neutral surface, not the poster colour, behind a photo that fills the box (no coloured edge on phones)", () => {
    const { container, rerender } = render(<EventArt poster={poster} title="Neon Static" imageUrl="/events/x.jpg" />);
    expect((container.firstElementChild as HTMLElement).style.backgroundColor).toBe("var(--surface)");
    rerender(<EventArt poster={poster} title="Neon Static" />);
    expect((container.firstElementChild as HTMLElement).style.backgroundColor).not.toBe("var(--surface)");
  });

  it("is decorative: the title is always real text elsewhere, so the art is hidden from assistive tech", () => {
    const { container } = render(<EventArt poster={poster} title="Neon Static" imageUrl="/events/x.jpg" />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("img")).toHaveAttribute("alt", "");
  });

  it("an alt text for search engines' image results, the box still hidden from assistive tech", () => {
    const { container } = render(<EventArt poster={poster} title="Neon Static" imageUrl="/events/x.jpg" alt="Neon Static" />);
    expect(container.querySelector("img")).toHaveAttribute("alt", "Neon Static");
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("emits short, stable numbers for trig-based patterns, so server and browser render identical HTML (no hydration mismatch)", () => {
    for (const pattern of ["burst", "halftone"] as const) {
      const { container } = render(<EventArt poster={{ ...poster, pattern }} title="x" />);
      const numbers = Array.from(container.querySelectorAll("line, circle"))
        .flatMap((el) => ["x1", "y1", "x2", "y2", "cx", "cy", "r"].map((a) => el.getAttribute(a)))
        .filter((v): v is string => v !== null);
      expect(numbers.length).toBeGreaterThan(0);
      for (const value of numbers) expect(value).toMatch(/^-?\d+(\.\d{1,2})?$/);
      cleanup();
    }
  });

  it("loads photos lazily by default, and eagerly at high priority when it's the page's lead image", () => {
    const { container, rerender } = render(<EventArt poster={poster} title="x" imageUrl="/home/hero.jpg" />);
    let img = container.querySelector("img");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img).not.toHaveAttribute("fetchpriority");
    expect(img).toHaveAttribute("decoding", "async");

    rerender(<EventArt poster={poster} title="x" imageUrl="/home/hero.jpg" priority />);
    img = container.querySelector("img");
    expect(img).toHaveAttribute("loading", "eager");
    expect(img).toHaveAttribute("fetchpriority", "high");
  });

  it("only animates the photo when asked to (hero and feature images)", () => {
    const { container, rerender } = render(<EventArt poster={poster} title="x" imageUrl="/home/hero.jpg" />);
    expect(container.querySelector("img")?.className).not.toMatch(/ken-burns/);
    rerender(<EventArt poster={poster} title="x" imageUrl="/home/hero.jpg" motion />);
    expect(container.querySelector("img")?.className).toMatch(/ken-burns/);
  });

  // docs/design/theme-white-dark.md §4: a poster in the page's own colour gets a 1px inset edge,
  // in the theme where it would otherwise dissolve into the page.
  describe("edges in Light and Dark", () => {
    const edges = (container: HTMLElement) => [...container.querySelectorAll("span.ring-inset")];

    it("gives a black poster a white edge in Dark only", () => {
      const { container } = render(<EventArt poster={{ ...poster, background: "#000000" }} title="x" />);
      const [edge, ...rest] = edges(container);
      expect(rest).toHaveLength(0);
      expect(edge).toHaveClass("ring-1", "ring-foreground", "hidden", "dark:block");
      expect(edge).not.toHaveClass("dark:hidden");
    });

    it.each(["#fffae7", "#ffffff", "#f3f2ee", "#F2ECD6"])("gives a paper-tone poster (%s) its edge in Light only", (background) => {
      const { container } = render(<EventArt poster={{ ...poster, background }} title="x" />);
      const [edge, ...rest] = edges(container);
      expect(rest).toHaveLength(0);
      expect(edge).toHaveClass("ring-1", "ring-foreground", "dark:hidden");
      expect(edge).not.toHaveClass("hidden");
    });

    it("draws no edge on an orange poster, or over a photo", () => {
      const orange = render(<EventArt poster={{ ...poster, background: "#ff4800" }} title="x" />);
      expect(edges(orange.container)).toHaveLength(0);
      orange.unmount();
      const photo = render(<EventArt poster={{ ...poster, background: "#000000" }} title="x" imageUrl="/events/x.jpg" />);
      expect(edges(photo.container)).toHaveLength(0);
    });
  });
});

// A photo that was `complete` before React attached its handlers, read as 0 px wide: jsdom loads no images, so the
// browser's answers are stubbed (the real ones: e2e/event-art.spec.ts).
describe("EventArt with a photo that already reads 0 px wide", () => {
  const stubs: [string, unknown][] = [
    ["complete", true],
    ["currentSrc", "http://localhost/_next/image?url=%2Fevents%2Fx.jpg&w=3840&q=75"],
    ["naturalWidth", 0],
  ];
  const originals = stubs.map(([name]) => [name, Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, name)] as const);

  function stubImage(decode: () => Promise<void>) {
    for (const [name, value] of stubs) Object.defineProperty(HTMLImageElement.prototype, name, { configurable: true, get: () => value });
    Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: decode });
  }

  afterEach(() => {
    for (const [name, descriptor] of [...originals, ["decode", undefined] as const]) {
      if (descriptor) Object.defineProperty(HTMLImageElement.prototype, name, descriptor);
      else Reflect.deleteProperty(HTMLImageElement.prototype, name);
    }
  });

  it("keeps a loaded photo (decode() resolves): a srcset photo reads 0 while the page is about 1px wide", async () => {
    stubImage(() => Promise.resolve());
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/x.jpg" sizes="100vw" />);
    await act(async () => {});
    expect(container.querySelector("img")).not.toBeNull();
    expect(container.querySelector("svg")).toBeNull();
  });

  it("falls back to the poster art for a photo that had failed (decode() rejects)", async () => {
    stubImage(() => Promise.reject(new DOMException("The source image cannot be decoded.", "EncodingError")));
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/x.jpg" sizes="100vw" />);
    await act(async () => {});
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });
});

describe("EventArt photo focus", () => {
  it("centres the crop on the focus point, and leaves a photo without one alone", () => {
    const { container, rerender } = render(<EventArt poster={poster} title="x" imageUrl="/events/x.jpg" />);
    expect((container.querySelector("img") as HTMLImageElement).style.objectPosition).toBe("");
    rerender(<EventArt poster={poster} title="x" imageUrl="/events/x.jpg" imageFocus={{ x: 20, y: 70 }} />);
    expect((container.querySelector("img") as HTMLImageElement).style.objectPosition).toBe("20% 70%");
    rerender(<EventArt poster={poster} title="x" imageUrl="/events/x.jpg" imageFocus={null} />);
    expect((container.querySelector("img") as HTMLImageElement).style.objectPosition).toBe("");
  });

  it("keeps a contained photo whole (no position on it) and moves only its blurred backdrop", () => {
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/tall.jpg" fit="auto" imageFocus={{ x: 10, y: 90 }} />);
    const img = container.querySelector("img") as HTMLImageElement;
    // A portrait poster in a (jsdom: zero-sized, so not-portrait) box is contained.
    Object.defineProperty(img, "naturalWidth", { value: 400 });
    Object.defineProperty(img, "naturalHeight", { value: 800 });
    fireEvent.load(img);
    expect(img.className).toContain("object-contain");
    expect(img.style.objectPosition).toBe("");
    const backdrop = container.querySelector("[data-art-backdrop]") as HTMLElement;
    expect(backdrop.style.backgroundPosition).toBe("10% 90%");
  });
});

// Round 2 review: at the cards' 2:1 and the banner's 5:2, `auto` pillarboxed every ordinary photo.
// `poster` contains only a portrait poster in a box that isn't portrait, and re-decides when the box
// changes shape (the banner is 4:5 below 640px).
describe("EventArt fit=poster", () => {
  type Size = { width: number; height: number };
  let report: ((size: Size) => void) | undefined;

  function stubObserver(initial: Size) {
    class FakeResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        report = (size) =>
          act(() => {
            this.callback([{ target, contentRect: size } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
          });
        report(initial);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  }

  function load(img: HTMLImageElement, width: number, height: number) {
    Object.defineProperty(img, "naturalWidth", { value: width });
    Object.defineProperty(img, "naturalHeight", { value: height });
    fireEvent.load(img);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    report = undefined;
  });

  it.each<[string, number, number]>([
    ["3:2", 1500, 1000],
    ["4:3", 1200, 900],
    ["16:9", 1600, 900],
    ["square", 1000, 1000],
  ])("covers a %s photo in a 5:2 box (no pillarbox, no backdrop)", (_, width, height) => {
    stubObserver({ width: 1000, height: 400 });
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/photo.jpg" fit="poster" />);
    const img = container.querySelector("img") as HTMLImageElement;
    load(img, width, height);
    expect(img).toHaveClass("object-cover");
    expect(container.querySelector("[data-art-backdrop]")).toBeNull();
  });

  it("shows a portrait poster whole in a landscape box, and crops it when the box turns portrait, and back", () => {
    stubObserver({ width: 1000, height: 400 });
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/tall.jpg" fit="poster" />);
    const img = container.querySelector("img") as HTMLImageElement;
    load(img, 800, 1131);
    expect(img).toHaveClass("object-contain");
    expect(container.querySelector("[data-art-backdrop]")).not.toBeNull();
    report?.({ width: 390, height: 488 });
    expect(img).toHaveClass("object-cover");
    expect(container.querySelector("[data-art-backdrop]")).toBeNull();
    report?.({ width: 700, height: 350 });
    expect(img).toHaveClass("object-contain");
  });

  it("keeps per-breakpoint focal classes on a cropped photo (no inline position to override them)", () => {
    stubObserver({ width: 1000, height: 400 });
    const { container } = render(
      <EventArt poster={poster} title="x" imageUrl="/events/photo.jpg" fit="poster" imgClassName="object-[50%_50%] sm:object-[50%_40%]" />,
    );
    const img = container.querySelector("img") as HTMLImageElement;
    load(img, 1500, 1000);
    expect(img).toHaveClass("object-cover", "object-[50%_50%]", "sm:object-[50%_40%]");
    expect(img.style.objectPosition).toBe("");
  });
});

// Round 2 Part 2: "Show the whole photo in the home banner" (event_images.banner_fit = 'whole').
describe("EventArt fit=contain", () => {
  it("always shows the whole photo, contained before it has even loaded, its blurred backdrop once it has", () => {
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/wide.jpg" fit="contain" />);
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img).toHaveClass("object-contain");
    expect(img).not.toHaveClass("object-cover");
    expect(img.style.objectPosition).toBe("");
    // CodeRabbit (PR #61): the backdrop is a CSS background, which `loading="lazy"` doesn't defer, so it waits for
    // the photo: an off-screen slide's photo isn't fetched early.
    expect(img).toHaveAttribute("loading", "lazy");
    expect(container.querySelector("[data-art-backdrop]")).toBeNull();
    Object.defineProperty(img, "naturalWidth", { value: 1600 });
    Object.defineProperty(img, "naturalHeight", { value: 900 });
    fireEvent.load(img);
    expect(container.querySelector("[data-art-backdrop]")).not.toBeNull();
  });

  it.each<[string, number, number]>([
    ["landscape", 1600, 900],
    ["portrait", 800, 1200],
    ["square", 1000, 1000],
  ])("keeps a %s photo whole once loaded", (_, width, height) => {
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/p.jpg" fit="contain" />);
    const img = container.querySelector("img") as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { value: width });
    Object.defineProperty(img, "naturalHeight", { value: height });
    fireEvent.load(img);
    // The photo mounted now (never a node the load replaced), whole and never cropped.
    const shown = container.querySelectorAll("img");
    expect(shown).toHaveLength(1);
    expect(shown[0]).toBe(img);
    expect(shown[0]).toHaveClass("object-contain");
    expect(shown[0]).not.toHaveClass("object-cover");
  });

  it("with `sizes`, serves the photo at its box's size from the optimizer; the backdrop reuses the copy the browser chose (no second download)", () => {
    const { container } = render(
      <EventArt poster={poster} title="x" imageUrl="/events/wide.jpg" fit="contain" sizes="(min-width: 768px) 50vw, 100vw" />,
    );
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img).toHaveAttribute("sizes", "(min-width: 768px) 50vw, 100vw");
    expect(img.getAttribute("srcset")).toContain("/_next/image?url=%2Fevents%2Fwide.jpg&w=640&q=75 640w");
    const chosen = "http://localhost/_next/image?url=%2Fevents%2Fwide.jpg&w=828&q=75";
    Object.defineProperty(img, "currentSrc", { value: chosen });
    Object.defineProperty(img, "naturalWidth", { value: 828 });
    Object.defineProperty(img, "naturalHeight", { value: 466 });
    fireEvent.load(img);
    expect((container.querySelector("[data-art-backdrop]") as HTMLElement).style.backgroundImage).toBe(`url("${chosen}")`);
  });

  it("settles on a photo that had already loaded when it mounted (a cached copy) without re-rendering forever", () => {
    const complete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "complete");
    const currentSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "currentSrc");
    const naturalWidth = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "naturalWidth");
    Object.defineProperty(HTMLImageElement.prototype, "complete", { configurable: true, get: () => true });
    Object.defineProperty(HTMLImageElement.prototype, "currentSrc", { configurable: true, get: () => "http://localhost/_next/image?url=%2Fevents%2Fwide.jpg&w=640&q=75" });
    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => 640 });
    try {
      const { container, rerender } = render(<EventArt poster={poster} title="x" imageUrl="/events/wide.jpg" fit="contain" sizes="100vw" />);
      rerender(<EventArt poster={poster} title="x" imageUrl="/events/wide.jpg" fit="contain" sizes="100vw" />);
      expect(container.querySelector("[data-art-backdrop]")).not.toBeNull();
    } finally {
      for (const [name, descriptor] of [["complete", complete], ["currentSrc", currentSrc], ["naturalWidth", naturalWidth]] as const) {
        if (descriptor) Object.defineProperty(HTMLImageElement.prototype, name, descriptor);
        else Reflect.deleteProperty(HTMLImageElement.prototype, name);
      }
    }
  });

  it("an organiser's event photo with `sizes` uses its own sized copies, never the optimizer (its copy would outlive a takedown)", () => {
    const src = "/api/events/5b0e1c8a-3f7d-4e2b-9a61-0c8d7e6f5a4b/image?v=1730000000";
    const { container } = render(<EventArt poster={poster} title="x" imageUrl={src} fit="contain" sizes="100vw" />);
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img).toHaveAttribute("src", `${src}&w=1280`);
    expect(img).toHaveAttribute("srcset", [320, 640, 1280, 1920].map((w) => `${src}&w=${w} ${w}w`).join(", "));
    expect(img).toHaveAttribute("sizes", "100vw");
    expect(img.getAttribute("srcset")).not.toContain("/_next/image");
    // Without `sizes` (an editor's preview): the photo as stored.
    const plain = render(<EventArt poster={poster} title="x" imageUrl={src} />).container.querySelector("img") as HTMLImageElement;
    expect(plain).toHaveAttribute("src", src);
    expect(plain).not.toHaveAttribute("srcset");
  });

  it("without `sizes` (an editor preview, a small mark), uses the photo as it is", () => {
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/wide.jpg" />);
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img).toHaveAttribute("src", "/events/wide.jpg");
    expect(img).not.toHaveAttribute("srcset");
  });

  it("puts the photo's focus on the backdrop only", () => {
    const { container } = render(
      <EventArt poster={poster} title="x" imageUrl="/events/p.jpg" fit="contain" imageFocus={{ x: 30, y: 60 }} />,
    );
    const img = container.querySelector("img") as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { value: 1600 });
    Object.defineProperty(img, "naturalHeight", { value: 900 });
    fireEvent.load(img);
    expect((container.querySelector("img") as HTMLImageElement).style.objectPosition).toBe("");
    expect((container.querySelector("[data-art-backdrop]") as HTMLElement).style.backgroundPosition).toBe("30% 60%");
  });

  it("still falls back to the poster art when the photo fails", () => {
    const { container } = render(<EventArt poster={poster} title="x" imageUrl="/events/p.jpg" fit="contain" />);
    fireEvent.error(container.querySelector("img") as HTMLImageElement);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-art-backdrop]")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });
});

describe("EventArt fit=auto on a server-rendered page's main photo: decided before the page's script runs", () => {
  /** The server's HTML in a document, its inline script not yet run; `run` runs it as the browser would. */
  function serverHtml(element: React.ReactElement, image: { width: number; height: number; complete: boolean }, box: { width: number; height: number }) {
    const container = document.createElement("div");
    container.innerHTML = renderToString(element);
    document.body.appendChild(container);
    const boxEl = container.querySelector("div") as HTMLElement;
    const img = container.querySelector("img") as HTMLImageElement;
    const script = container.querySelector("script");
    Object.defineProperty(img, "naturalWidth", { value: image.width, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: image.height, configurable: true });
    Object.defineProperty(img, "complete", { value: image.complete, configurable: true });
    Object.defineProperty(img, "currentSrc", { value: "http://localhost/api/events/x/image?v=1&w=640", configurable: true });
    boxEl.getBoundingClientRect = () => ({ width: box.width, height: box.height }) as DOMRect;
    const run = () => new Function("document", script?.textContent ?? "")({ currentScript: script });
    return { container, boxEl, img, script, run };
  }
  const hero = <EventArt poster={poster} title="Neon Static" imageUrl="/events/x.jpg" fit="auto" priority />;

  it("a photo much narrower than a phone's strip is marked whole as soon as it has loaded, its backdrop the copy already downloaded", () => {
    const { boxEl, img, script, run, container } = serverHtml(hero, { width: 1500, height: 1000, complete: false }, { width: 380, height: 180 });
    expect(script).not.toBeNull();
    expect(script?.previousElementSibling).toBe(img);
    const backdrop = boxEl.querySelector<HTMLElement>("[data-art-backdrop]");
    expect(backdrop).toHaveClass("hidden");
    run();
    // Not loaded yet: nothing is decided.
    expect(boxEl).not.toHaveAttribute("data-art-early");
    fireEvent.load(img);
    expect(boxEl).toHaveAttribute("data-art-early", "contain");
    expect(backdrop?.style.backgroundImage).toContain("w=640");
    container.remove();
  });

  it("a portrait poster in a landscape box is marked whole; a photo that fills its box isn't marked", () => {
    const portrait = serverHtml(hero, { width: 800, height: 1200, complete: true }, { width: 600, height: 400 });
    portrait.run();
    expect(portrait.boxEl).toHaveAttribute("data-art-early", "contain");
    portrait.container.remove();
    const fills = serverHtml(hero, { width: 1500, height: 1000, complete: true }, { width: 600, height: 400 });
    fills.run();
    expect(fills.boxEl).not.toHaveAttribute("data-art-early");
    expect(fills.boxEl.querySelector<HTMLElement>("[data-art-backdrop]")?.style.backgroundImage).toBe("");
    fills.container.remove();
  });

  it("only that photo carries the script: not a card's, a lazy photo's, or anything rendered in the browser", () => {
    expect(renderToString(<EventArt poster={poster} title="t" imageUrl="/events/x.jpg" fit="poster" priority />)).not.toContain("<script");
    expect(renderToString(<EventArt poster={poster} title="t" imageUrl="/events/x.jpg" fit="auto" />)).not.toContain("<script");
    expect(renderToString(<EventArt poster={poster} title="t" fit="auto" priority />)).not.toContain("<script");
    const { container } = render(hero);
    expect(container.querySelector("script")).toBeNull();
  });

  it("once React has decided, the mark is gone and the photo is drawn the same way by React itself", () => {
    const { container } = render(hero);
    const box = container.firstElementChild as HTMLElement;
    const img = container.querySelector("img") as HTMLImageElement;
    box.setAttribute("data-art-early", "contain");
    Object.defineProperty(img, "naturalWidth", { value: 1500, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 1000, configurable: true });
    box.getBoundingClientRect = () => ({ width: 380, height: 180 }) as DOMRect;
    fireEvent.load(img);
    expect(box).not.toHaveAttribute("data-art-early");
    expect(img).toHaveClass("object-contain");
    expect(container.querySelector("[data-art-backdrop]")).not.toHaveClass("hidden");
  });
});
