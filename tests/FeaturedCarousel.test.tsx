// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FeaturedCarousel, { BANNER_PADDING, CAROUSEL_INTERVAL_MS, CAROUSEL_MAX } from "@/components/home/FeaturedCarousel";
import { HOME_ORGANISERS_SLIDE } from "@/components/home/home-content";
import { slideFacts } from "@/lib/event-card";
import { formatCardPriceLabel } from "@/lib/pricing";
import { BANNER_COVER_PHOTO_SIZES, BANNER_PHOTO_SIZES } from "@/lib/responsive-image";
import type { SheltuhEvent } from "@/lib/types";

/**
 * The featured banner (Latte's final 1203 frames and dev notes; the WAI carousel pattern): up to three event slides,
 * then the For organisers slide, full bleed under the frames' gradients (no blur, no scrim box).
 */

const NOW = new Date("2026-10-21T01:00:00.000Z");

function event(id: string, overrides: Partial<SheltuhEvent> = {}): SheltuhEvent {
  return {
    id,
    slug: id,
    title: `Event ${id}`,
    description: "d",
    category: "live-music",
    suburb: "Northcote",
    venueName: "Northcote Theatre",
    venueAddress: "1 St",
    startsAt: "2026-11-15T08:00:00.000Z",
    endsAt: "2026-11-15T11:00:00.000Z",
    organiserName: "Org",
    poster: { pattern: "rings", background: "#000000", primary: "#ffffff", secondary: "#ff4800" },
    ticketTypes: [{ id: `${id}-t`, name: "GA", priceCents: 6000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
    ...overrides,
  };
}

const PAID = event("paid");
const FREE = event("free", { category: "art", ticketTypes: [{ id: "f-t", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }] });
const SOLD = event("sold", { category: "theatre", soldOut: true });
const EVENTS = [PAID, FREE, SOLD];

function stubMotion(ok: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("no-preference") ? ok : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  );
}

const scrollTo = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  scrollTo.mockReset();
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, writable: true, value: scrollTo });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

function renderCarousel(events: SheltuhEvent[] = EVENTS) {
  return render(<FeaturedCarousel id="home-featured" title="Popular right now" events={events} now={NOW} />);
}

const slides = () => Array.from(document.querySelectorAll<HTMLElement>("[data-slide]"));
const current = () => slides().findIndex((slide) => slide.hasAttribute("data-current"));
const track = () => document.getElementById("home-featured-slides") as HTMLElement;
const dots = () => within(screen.getByRole("list", { name: "Slides" })).getAllByRole("button");

describe("FeaturedCarousel", () => {
  it("is a named carousel region of labelled slides; only the current slide is reachable, the rest are inert", () => {
    renderCarousel();
    const region = screen.getByRole("region", { name: "Popular right now" });
    expect(region).toHaveAttribute("aria-roledescription", "carousel");
    expect(screen.getByRole("heading", { level: 2, name: "Popular right now" })).toHaveClass("sr-only");
    expect(slides().map((slide) => [slide.getAttribute("role"), slide.getAttribute("aria-roledescription"), slide.getAttribute("aria-label")])).toEqual([
      ["group", "slide", "1 of 4"],
      ["group", "slide", "2 of 4"],
      ["group", "slide", "3 of 4"],
      ["group", "slide", "4 of 4"],
    ]);
    expect(slides().map((slide) => slide.hasAttribute("inert"))).toEqual([false, true, true, true]);
  });

  // The 1203 frames: category (IBM Plex Mono 14, orange) · title · date · venue (Plex Mono 14, 12 on phones) · the ticket
  // action. No time, no price, no Details.
  it("each slide: the category alone (never 'Featured'), the title, 'date · venue', and the event's own ticket action; no time, price or Details", () => {
    const { container } = renderCarousel();
    const [paid, free, sold] = slides();
    expect(container).not.toHaveTextContent(/Featured/i);
    // White like the facts, not orange: small orange text over the shade fails (brand-supplement.md §1.1).
    expect(within(paid).getByText("Live music")).toHaveClass("banner-meta", "text-foreground");
    expect(within(paid).getByText("Live music")).not.toHaveClass("text-signal");
    expect(within(paid).getByText("Live music").className).not.toMatch(/uppercase/);
    expect(within(paid).getByRole("heading", { level: 3, name: "Event paid" })).toBeInTheDocument();
    // "Sun 15 Nov · Northcote Theatre", as written.
    const facts = paid.querySelector("[data-slide-facts]") as HTMLElement;
    expect(facts).toHaveTextContent(/^Sun 15 Nov · Northcote Theatre$/);
    expect(facts).toHaveClass("banner-meta", "text-foreground");
    expect(facts.className).not.toMatch(/uppercase|text-signal/);
    // Category, title and facts 8px apart, in one column beside the ticket action.
    expect(facts.parentElement).toHaveClass("flex", "flex-col", "gap-2", "min-w-0", "flex-1");
    const price = formatCardPriceLabel(PAID) ?? "";
    expect(price).toMatch(/^From A\$|^A\$/);
    expect(paid).not.toHaveTextContent(price);
    expect(paid).not.toHaveTextContent(/7pm|7:00/);
    // The ticket action says what the card would ("Buy tickets", "Free tickets", "Join waitlist"), named with the event.
    expect(within(paid).getByRole("link", { name: "Buy tickets: Event paid" })).toHaveAttribute("href", "/events/paid#tickets");
    expect(within(paid).getByRole("link", { name: "Buy tickets: Event paid" })).toHaveClass("btn-signal");
    expect(within(free).getByRole("link", { name: "Free tickets: Event free" })).toBeInTheDocument();
    // A waitlist isn't a purchase: outlined, never orange.
    expect(within(sold).getByRole("link", { name: "Join waitlist: Event sold" })).toHaveClass("btn-outline");
    expect(within(sold).queryByText(/Sold out/)).toBeNull();
    expect(screen.queryByRole("link", { name: /^Details/ })).toBeNull();
  });

  it("dates an event already on as running, and falls back to the place when there's no venue", () => {
    const running = event("on", { startsAt: "2026-10-20T00:00:00.000Z", endsAt: "2026-10-25T08:00:00.000Z" });
    expect(slideFacts(running, NOW)).toBe("Now on · until Sun 25 Oct · Northcote Theatre");
    expect(slideFacts(event("nv", { venueName: "  " }), NOW)).toBe("Sun 15 Nov · Northcote, VIC");
    expect(slideFacts(event("none", { venueName: "", suburb: "" }), NOW)).toBe("Sun 15 Nov");
  });

  // Owner rule: the whole banner opens the event through one stretched title link; the ticket action is a
  // sibling above it, never nested in a link.
  it("stretches the title's link over the slide; the ticket action is a raised sibling, and nothing interactive is nested", () => {
    renderCarousel();
    const [paid] = slides();
    const link = within(paid).getByRole("link", { name: "Event paid" });
    expect(link).toHaveAttribute("href", "/events/paid");
    expect(link).toHaveAttribute("data-banner-link");
    expect(link).toHaveClass("after:absolute", "after:inset-0", "after:z-0", "after:content-['']");
    // Full bleed: no rounded corners on the stretch.
    expect(link.className).not.toMatch(/after:rounded/);
    // The stretch reaches the slide: nothing between the link and the slide is positioned.
    for (let el = link.parentElement; el && el !== paid; el = el.parentElement) {
      expect(el.className).not.toMatch(/(?:^|\s)(relative|absolute|fixed|sticky)(?:\s|$)/);
    }
    expect(paid).toHaveClass("relative", "isolate");
    const buy = within(paid).getByRole("link", { name: "Buy tickets: Event paid" });
    expect(link.contains(buy)).toBe(false);
    expect(buy.contains(link)).toBe(false);
    expect(buy).toHaveClass("relative", "z-10", "shrink-0");
    for (const a of document.querySelectorAll("a")) expect(a.querySelector("a, button")).toBeNull();
    // Only the title and the ticket action are links on a slide.
    expect(within(paid).getAllByRole("link")).toEqual([link, buy]);
  });

  it("underlines the title when the slide is hovered or the link has keyboard focus; the title is in Bootzy (banner-title-display), as entered", () => {
    renderCarousel([event("mixed", { title: "Baby Keem at the Forum" }), PAID]);
    const [slide] = slides();
    expect(slide).toHaveClass("group/slide");
    const link = within(slide).getByRole("link", { name: "Baby Keem at the Forum" });
    expect(link).toHaveClass("underline", "decoration-transparent", "group-hover/slide:decoration-current", "focus-visible:decoration-current");
    const h3 = within(slide).getByRole("heading", { level: 3 });
    // The home's event names are in Bootzy (owner, 19 Dec 2026); the For organisers slide keeps banner-title.
    expect(h3).toHaveClass("banner-title-display");
    // Clamped on the link, so the h3's overflow never clips the link's focus ring; the link isn't positioned.
    expect(h3.className).not.toMatch(/line-clamp|overflow/);
    expect(link).toHaveClass("line-clamp-2", "break-words");
    expect(link.className).not.toMatch(/(?:^|\s)(relative|absolute)(?:\s|$)/);
    // Round 2 §1.7: never upper-cased by CSS.
    for (const el of [h3, link]) expect(el.className).not.toMatch(/uppercase/);
    expect(h3).toHaveTextContent("Baby Keem at the Forum");
  });

  it("is Buy tickets M (48, Medium 16, an 18px arrow) below 1440px and L (56, Medium 18, a 20px arrow) from it, bottom-aligned with the words", () => {
    renderCarousel();
    const buy = within(slides()[0]).getByRole("link", { name: "Buy tickets: Event paid" });
    // .btn is 48px tall with 24px sides; L only raises the height and the type.
    expect(buy).toHaveClass("btn", "btn-signal", "font-medium", "min-[90rem]:min-h-14", "min-[90rem]:text-lg");
    expect(buy).not.toHaveClass("btn-lg");
    expect(buy.querySelector("svg")).toHaveClass("size-4.5", "min-[90rem]:size-5");
    const content = slides()[0].querySelector("[data-slide-content]") as HTMLElement;
    expect(content).toHaveClass("flex", "items-end", "justify-between");
    expect(buy.parentElement).toBe(content);
  });

  it("tabs Pause, the dots, then the current slide's title and its ticket action", () => {
    stubMotion(true);
    renderCarousel();
    const focusable = Array.from(document.querySelectorAll<HTMLElement>("a[href], button")).filter((el) => !el.closest("[inert]"));
    expect(focusable.map((el) => el.getAttribute("aria-label") ?? el.textContent)).toEqual([
      "Pause carousel",
      "Slide 1: Event paid",
      "Slide 2: Event free",
      "Slide 3: Event sold",
      "Slide 4: Your event. The right crowd.",
      "Event paid",
      "Buy tickets: Event paid",
    ]);
  });

  it(`shows at most ${CAROUSEL_MAX} event slides, then For organisers; with no events, For organisers alone and no controls`, () => {
    stubMotion(true);
    renderCarousel(Array.from({ length: 8 }, (_, i) => event(`e${i}`)));
    expect(CAROUSEL_MAX).toBe(3);
    expect(slides()).toHaveLength(CAROUSEL_MAX + 1);
    expect(slides().at(-1)).toHaveTextContent(HOME_ORGANISERS_SLIDE.title);
    cleanup();
    renderCarousel([]);
    expect(slides()).toHaveLength(1);
    expect(slides()[0]).not.toHaveAttribute("inert");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link", { name: "Get started" })).toHaveAttribute("href", "/organisers/apply");
  });

  // The 1203 dev notes, slide 4/4: the tag, the title, one line and Get started to the organisers page, laid out as an
  // event's slide; Get started is its one link and opens from anywhere on the slide.
  it("the For organisers slide: tag, title, one line and Get started (orange, stretched over the slide)", () => {
    renderCarousel([PAID]);
    const slide = slides()[1];
    expect(slide).toHaveAttribute("aria-label", "2 of 2");
    expect(within(slide).getByText("For organisers")).toHaveClass("banner-meta", "text-foreground");
    expect(within(slide).getByRole("heading", { level: 3, name: "Your event. The right crowd." })).toHaveClass("banner-title");
    const line = slide.querySelector("[data-slide-facts]") as HTMLElement;
    expect(line).toHaveTextContent(HOME_ORGANISERS_SLIDE.line);
    expect(line).toHaveClass("banner-meta");
    const links = within(slide).getAllByRole("link", { hidden: true });
    expect(links).toHaveLength(1);
    const [cta] = links;
    expect(cta).toHaveTextContent(/^Get started$/);
    expect(cta).toHaveAttribute("href", "/organisers/apply");
    expect(cta).toHaveClass("btn-signal", "after:absolute", "after:inset-0", "after:content-['']");
    // Unpositioned, so its stretch reaches the slide.
    expect(cta.className).not.toMatch(/(?:^|\s)(relative|absolute|fixed|sticky)(?:\s|$)/);
    // A stock photo, never a temporary design-tool URL.
    const img = slide.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toContain(encodeURIComponent("/events/street-market.jpg"));
    expect(slide.innerHTML).not.toMatch(/figma/i);
  });

  it("has no Previous or Next (Round 2: dots and Pause only); the dots go straight to a slide, stop it, and say which is current", () => {
    stubMotion(true);
    renderCarousel();
    expect(screen.queryByRole("button", { name: /Previous slide|Next slide/ })).toBeNull();
    // jsdom lays nothing out: give the track a width, so a scroll that always went to 0 would fail.
    Object.defineProperty(track(), "clientWidth", { configurable: true, value: 640 });
    expect(dots().map((dot) => dot.getAttribute("aria-label"))).toEqual([
      "Slide 1: Event paid",
      "Slide 2: Event free",
      "Slide 3: Event sold",
      "Slide 4: Your event. The right crowd.",
    ]);
    expect(dots().map((dot) => dot.getAttribute("aria-current"))).toEqual(["true", null, null, null]);
    fireEvent.click(dots()[1]);
    expect(current()).toBe(1);
    expect(slides().map((slide) => slide.hasAttribute("inert"))).toEqual([true, false, true, true]);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 640, behavior: "smooth" });
    // The visitor took over: it no longer plays.
    expect(screen.getByRole("button", { name: "Play carousel" })).toBeInTheDocument();
    fireEvent.click(dots()[2]);
    expect(current()).toBe(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 2 * 640, behavior: "smooth" });
    expect(dots().map((dot) => dot.getAttribute("aria-current"))).toEqual([null, null, "true", null]);
    for (const control of [...dots(), screen.getByRole("button", { name: "Play carousel" })]) expect(control).toHaveAttribute("aria-controls", "home-featured-slides");
  });

  it("where motion is welcome: advances every few seconds, looping, with its live region off; Pause stops it and makes it polite", async () => {
    stubMotion(true);
    renderCarousel();
    expect(track()).toHaveAttribute("aria-live", "off");
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(3 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(0);
    // It never takes focus anywhere as it moves.
    expect(document.activeElement).toBe(document.body);

    fireEvent.click(screen.getByRole("button", { name: "Pause carousel" }));
    expect(screen.getByRole("button", { name: "Play carousel" })).toBeInTheDocument();
    expect(track()).toHaveAttribute("aria-live", "polite");
    await act(() => vi.advanceTimersByTimeAsync(3 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(0);
    // Play moves on at once (so the press is seen to work), then every few seconds again.
    fireEvent.click(screen.getByRole("button", { name: "Play carousel" }));
    expect(current()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(2);
  });

  it("holds still while the mouse is over the slides or keyboard focus is in it, and carries on after", async () => {
    stubMotion(true);
    renderCarousel();
    fireEvent.pointerEnter(track(), { pointerType: "mouse" });
    expect(track()).toHaveAttribute("aria-live", "polite");
    await act(() => vi.advanceTimersByTimeAsync(2 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(0);
    fireEvent.pointerLeave(track(), { pointerType: "mouse" });
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(1);

    // Keyboard focus on the title's link (or the ticket action, or a dot) holds it too.
    const title = within(slides()[1]).getByRole("link", { name: "Event free" });
    act(() => title.focus());
    await act(() => vi.advanceTimersByTimeAsync(2 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(1);
    expect(title).toHaveFocus();
    act(() => title.blur());
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(2);
  });

  it("Play pressed from the keyboard plays: focus on Pause/Play doesn't hold it", async () => {
    stubMotion(true);
    renderCarousel();
    const pause = screen.getByRole("button", { name: "Pause carousel" });
    act(() => pause.focus());
    fireEvent.click(pause);
    const play = screen.getByRole("button", { name: "Play carousel" });
    expect(play).toHaveFocus();
    fireEvent.click(play);
    expect(current()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(2);
    expect(screen.getByRole("button", { name: "Pause carousel" })).toHaveFocus();
  });

  // The designer's report (4 Dec): Play pressed with the mouse changed the icon but the slides never moved, because the
  // pointer pressing it was over the carousel, and a mouse over the carousel held it.
  it("Play pressed with the mouse plays: a mouse over the controls doesn't hold it", async () => {
    stubMotion(true);
    renderCarousel();
    const pause = screen.getByRole("button", { name: "Pause carousel" });
    fireEvent.pointerEnter(pause, { pointerType: "mouse" });
    fireEvent.pointerDown(pause, { pointerType: "mouse" });
    fireEvent.click(pause);
    await act(() => vi.advanceTimersByTimeAsync(2 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(0);
    const play = screen.getByRole("button", { name: "Play carousel" });
    fireEvent.pointerDown(play, { pointerType: "mouse" });
    fireEvent.click(play);
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
    expect(track()).toHaveAttribute("aria-live", "off");
    expect(current()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(2);
  });

  // The owner's report (5 Dec): after Pause, Play didn't move it on. The mouse, having pressed Play, came to rest on the
  // banner (most of a desktop's screen), and a mouse over the slides held it.
  it("once Play is pressed, a mouse resting on the slides doesn't hold it; until then it does", async () => {
    stubMotion(true);
    renderCarousel();
    fireEvent.click(screen.getByRole("button", { name: "Pause carousel" }));
    fireEvent.click(screen.getByRole("button", { name: "Play carousel" }));
    expect(current()).toBe(1);
    fireEvent.pointerEnter(track(), { pointerType: "mouse" });
    expect(track()).toHaveAttribute("aria-live", "off");
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(2);
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(3);
  });

  it("a tap on Pause/Play is its own press: a touch there neither stops it first nor undoes the tap", async () => {
    stubMotion(true);
    renderCarousel();
    const pause = screen.getByRole("button", { name: "Pause carousel" });
    fireEvent.pointerDown(pause, { pointerType: "touch" });
    fireEvent.click(pause);
    const play = screen.getByRole("button", { name: "Play carousel" });
    await act(() => vi.advanceTimersByTimeAsync(2 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(0);
    fireEvent.pointerDown(play, { pointerType: "touch" });
    fireEvent.click(play);
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
    expect(current()).toBe(1);
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(2);
  });

  it("under reduced motion: starts paused (Play, polite) and never moves by itself; Play starts it, jumping rather than gliding", async () => {
    stubMotion(false);
    renderCarousel();
    // Jsdom lays nothing out: give the track a width, so a jump to slide 2 isn't a scroll to 0.
    Object.defineProperty(track(), "clientWidth", { configurable: true, value: 640 });
    const play = screen.getByRole("button", { name: "Play carousel" });
    expect(play).toHaveAttribute("aria-controls", "home-featured-slides");
    expect(track()).toHaveAttribute("aria-live", "polite");
    await act(() => vi.advanceTimersByTimeAsync(5 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(0);
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.click(play);
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
    expect(track()).toHaveAttribute("aria-live", "off");
    expect(current()).toBe(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 640, behavior: "auto" });
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 2 * 640, behavior: "auto" });
    fireEvent.click(screen.getByRole("button", { name: "Pause carousel" }));
    expect(screen.getByRole("button", { name: "Play carousel" })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(2);
    // A dot jumps without a smooth glide.
    fireEvent.click(dots()[1]);
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 640, behavior: "auto" });
  });

  it("with one event: its slide and For organisers, with the controls", () => {
    stubMotion(true);
    renderCarousel([PAID]);
    expect(slides()).toHaveLength(2);
    expect(dots()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
  });

  // The 1203 frames: the dots bare on the photo at the bottom centre, 24px up (the current one a 28 × 8px orange bar, the
  // rest 8px white squares, radius 8, no pill), with a small white Pause/Play beside them.
  it("puts its controls first in the DOM, Pause then the dots, at the banner's bottom centre, white in both themes, with no pill", () => {
    stubMotion(true);
    const { container } = renderCarousel();
    const controls = container.querySelector("[data-carousel-controls]") as HTMLElement;
    // 24px up as the frames draw it from 1024px with a fine pointer; with the 44px targets (below) the row sits 12px up,
    // so it ends where the phone slide's 56px bottom padding starts (the dots 2px lower than they were).
    expect(controls).toHaveClass("absolute", "bottom-3", "lg-fine:bottom-6", "left-1/2", "-translate-x-1/2", "z-10", "[--foreground:var(--paper)]");
    // Before the slides in reading and Tab order (the WAI carousel pattern), Pause first.
    expect((controls.compareDocumentPosition(track()) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const pause = screen.getByRole("button", { name: "Pause carousel" });
    expect(controls.firstElementChild).toBe(pause);
    // A small white icon in a 44px target (24px from 1024px with a fine pointer: brand-supplement.md §1.4), just left of
    // the dots (so the dots stay centred).
    expect(pause).toHaveClass("size-11", "lg-fine:size-6", "text-paper", "absolute", "right-full");
    expect(pause.className).not.toMatch(/(?:^|\s)bg-/);
    const list = screen.getByRole("list", { name: "Slides" });
    expect(list.className).not.toMatch(/(?:^|\s)(bg-|rounded|border)/);
    // Each dot's target is 44px (brand-supplement.md §1.4), and 24px tall from 1024px with a fine pointer (WCAG 2.5.8);
    // the mark inside it is 8px.
    for (const dot of dots()) expect(dot).toHaveClass("h-11", "min-w-11", "lg-fine:h-6", "lg-fine:min-w-0", "px-2");
    expect(dots()[0].firstElementChild).toHaveClass("h-2", "w-7", "rounded-dot", "bg-signal");
    for (const dot of dots().slice(1)) expect(dot.firstElementChild).toHaveClass("h-2", "w-2", "rounded-dot", "bg-paper");
  });

  it("fills the banner: a full-bleed slide in the banner's padding, its words in the flow at the bottom under the slogan's room (so long words grow it rather than being cut off)", () => {
    renderCarousel();
    const slide = slides()[0];
    expect(slide).toHaveClass("w-full", "flex", "flex-col", ...BANNER_PADDING.split(" "));
    expect(BANNER_PADDING).toBe("px-4 pt-6 pb-14 md:p-8 lg:px-8 lg:py-10 xl:px-16 xl:py-12");
    // No fixed aspect ratio, no rounded corners and nothing clips the slide itself: only the photo's own box does.
    expect(slide.className).not.toMatch(/aspect-|rounded|overflow-hidden/);
    const content = slide.querySelector("[data-slide-content]") as HTMLElement;
    expect(content).toHaveClass("mt-auto");
    expect(content).not.toHaveClass("absolute");
    // The slogan's room (an invisible copy, hidden from assistive tech) comes before the words.
    const spacer = slide.querySelector("[data-banner-slogan-spacer]") as HTMLElement;
    expect(spacer).toHaveAttribute("aria-hidden", "true");
    expect(spacer.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(slide.querySelector("[data-slide-art].absolute.inset-0.overflow-hidden :is(img, svg)")).not.toBeNull();
  });

  // The 1203 frames' overlay, with the bottom stop strengthened (the brief): the photo, then banner-shade over the
  // whole slide, then the words straight on it. No blur, no scrim box, no text box. The gradient itself, and that it
  // carries no blur, is pinned in tests/brand-tokens.test.ts; e2e/banner-contrast.demo.spec.ts measures the words on it.
  it("has no blur, scrim or text box: the slide is the ink scope, its photo, then the frames' gradients over all of it", () => {
    renderCarousel();
    for (const slide of slides()) {
      expect(slide).toHaveAttribute("data-surface", "ink");
      expect(slide.querySelector("[data-slide-blur], [data-slide-scrim], [data-slide-panel], .banner-scrim, .banner-scrim-blur")).toBeNull();
      expect(slide.innerHTML).not.toMatch(/backdrop-blur|blur-/);
      const content = slide.querySelector("[data-slide-content]") as HTMLElement;
      expect(content).not.toHaveAttribute("data-surface");
      expect(content.className).not.toMatch(/(?:^|\s)bg-/);
      const art = slide.querySelector("[data-slide-art]") as HTMLElement;
      const shade = slide.querySelector("[data-slide-shade]") as HTMLElement;
      expect(art).toHaveClass("absolute", "inset-0", "-z-10", "overflow-hidden");
      expect(shade).toHaveAttribute("aria-hidden", "true");
      expect(shade).toHaveClass("banner-shade", "absolute", "inset-0", "-z-10");
      // The photo, then the shade over it.
      expect(art.nextElementSibling).toBe(shade);
    }
  });

  it("biases the photo's crop upward on wider slides when the event has no focal point; an imageFocus still wins", () => {
    renderCarousel([event("photo", { imageUrl: "/photo.jpg" }), event("focus", { imageUrl: "/focus.jpg", imageFocus: { x: 20, y: 70 } })]);
    const [plain, focused] = slides().map((slide) => slide.querySelector("img") as HTMLImageElement);
    expect(plain).toHaveClass("object-[50%_50%]", "sm:object-[50%_40%]", "lg:object-[50%_35%]");
    expect(focused.className).not.toMatch(/object-\[/);
    expect(focused.style.objectPosition).toBe("20% 70%");
  });

  it("shows the whole photo (contained on its backdrop, no focal defaults) when the event's banner fit is whole", () => {
    renderCarousel([
      event("whole", { imageUrl: "/whole.jpg", bannerFit: "whole" }),
      event("whole-focus", { imageUrl: "/whole-focus.jpg", bannerFit: "whole", imageFocus: { x: 20, y: 70 } }),
      event("crop", { imageUrl: "/crop.jpg" }),
    ]);
    const [whole, wholeFocus, crop] = slides();
    // The backdrop waits for its photo to load (EventArt: a lazy slide's photo isn't fetched early by it).
    expect(whole.querySelector("[data-art-backdrop]")).toBeNull();
    for (const slide of [whole, wholeFocus, crop]) {
      const img = slide.querySelector("img") as HTMLImageElement;
      Object.defineProperty(img, "naturalWidth", { value: 1600 });
      Object.defineProperty(img, "naturalHeight", { value: 900 });
      fireEvent.load(img);
    }
    const wholeImg = whole.querySelector("img") as HTMLImageElement;
    expect(wholeImg).toHaveClass("object-contain");
    expect(wholeImg.className).not.toMatch(/object-\[/);
    // On a phone's 4:5 slide the whole photo sits at the top, clear of the words; centred from 640px.
    expect(wholeImg).toHaveClass("max-sm:object-top");
    expect(whole.querySelector("[data-art-backdrop]")).not.toBeNull();
    const focusImg = wholeFocus.querySelector("img") as HTMLImageElement;
    expect(focusImg).toHaveClass("object-contain");
    expect(focusImg.style.objectPosition).toBe("");
    expect((wholeFocus.querySelector("[data-art-backdrop]") as HTMLElement).style.backgroundPosition).toBe("20% 70%");
    const cropImg = crop.querySelector("img") as HTMLImageElement;
    expect(cropImg).toHaveClass("object-cover", "object-[50%_50%]");
    expect(crop.querySelector("[data-art-backdrop]")).toBeNull();
  });

  it("asks for a stock photo at its drawn width: wider than a phone's tall slide when it's cropped to fill, the window's width when it's whole", () => {
    renderCarousel([event("crop", { imageUrl: "/events/street-market.jpg" }), event("whole", { imageUrl: "/events/street-market.jpg", bannerFit: "whole" })]);
    const [crop, whole] = slides().map((slide) => slide.querySelector("img") as HTMLImageElement);
    expect(crop).toHaveAttribute("sizes", BANNER_COVER_PHOTO_SIZES);
    expect(BANNER_COVER_PHOTO_SIZES).toMatch(/^\(min-width: 768px\) 100vw, .*, 840px$/);
    expect(whole).toHaveAttribute("sizes", BANNER_PHOTO_SIZES);
    expect(BANNER_PHOTO_SIZES).toMatch(/, 100vw$/);
  });

  it("a touch on it stops it (the visitor has taken over); a mouse press doesn't", async () => {
    stubMotion(true);
    renderCarousel();
    const region = screen.getByRole("region", { name: "Popular right now" });
    fireEvent.pointerDown(region, { pointerType: "mouse" });
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
    fireEvent.pointerDown(region, { pointerType: "touch" });
    expect(screen.getByRole("button", { name: "Play carousel" })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2 * CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(0);
  });

  it("a scroll it didn't make (a swipe, a trackpad) stops it; its own scrolls don't", async () => {
    stubMotion(true);
    renderCarousel();
    // Its own move: the scroll that follows doesn't stop it.
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    fireEvent.scroll(track());
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
    // Settled (the rest timer), then a scroll the visitor made.
    await act(() => vi.advanceTimersByTimeAsync(200));
    fireEvent.scroll(track());
    expect(screen.getByRole("button", { name: "Play carousel" })).toBeInTheDocument();
  });

  // PR 54 CI: a smooth glide on a busy runner paused past the rest timer, and the rest of it read as a swipe.
  it("its own glide stays its own through a pause mid-way; only a scroll after it arrives stops it", async () => {
    stubMotion(true);
    renderCarousel();
    const el = track();
    Object.defineProperty(el, "clientWidth", { configurable: true, value: 640 });
    let left = 0;
    Object.defineProperty(el, "scrollLeft", { configurable: true, get: () => left });
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 640, behavior: "smooth" });
    left = 300;
    fireEvent.scroll(el);
    // The glide stalls longer than the rest timer, then carries on.
    await act(() => vi.advanceTimersByTimeAsync(200));
    left = 500;
    fireEvent.scroll(el);
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
    left = 640;
    fireEvent.scroll(el);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
    expect(current()).toBe(1);
    // Arrived: now a scroll is the visitor's.
    left = 700;
    fireEvent.scroll(el);
    expect(screen.getByRole("button", { name: "Play carousel" })).toBeInTheDocument();
  });

  // The owner's report (4 Dec): on a desktop it stopped itself after one round. The glide back from the last slide to
  // the first (3 slides wide) took over a second, and its tail read as a swipe.
  it("a long glide that keeps getting closer stays its own, however long it takes: it plays on round to the first slide", async () => {
    stubMotion(true);
    renderCarousel();
    const el = track();
    Object.defineProperty(el, "clientWidth", { configurable: true, value: 1440 });
    let left = 0;
    Object.defineProperty(el, "scrollLeft", { configurable: true, get: () => left });
    // Round to the last slide, each glide arriving.
    for (let i = 1; i < slides().length; i++) {
      await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
      left = i * 1440;
      fireEvent.scroll(el);
      await act(() => vi.advanceTimersByTimeAsync(200));
    }
    const last = slides().length - 1;
    expect(current()).toBe(last);
    // Back to the first: a glide that takes 1.5s, getting closer every 100ms.
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: "smooth" });
    for (let step = 1; step <= 15; step++) {
      left = Math.round(last * 1440 * (1 - step / 15));
      fireEvent.scroll(el);
      await act(() => vi.advanceTimersByTimeAsync(100));
    }
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(current()).toBe(0);
    expect(screen.getByRole("button", { name: "Pause carousel" })).toBeInTheDocument();
    // And it carries on.
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(current()).toBe(1);
  });

  it("a swipe that cuts its own glide short is the visitor's: once the glide's window ends it stops on the slide swiped to", async () => {
    stubMotion(true);
    renderCarousel();
    const el = track();
    Object.defineProperty(el, "clientWidth", { configurable: true, value: 640 });
    let left = 0;
    Object.defineProperty(el, "scrollLeft", { configurable: true, get: () => left });
    await act(() => vi.advanceTimersByTimeAsync(CAROUSEL_INTERVAL_MS));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 640, behavior: "smooth" });
    // The visitor drags it back to the first slide mid-glide; the scroll ends there and nothing else scrolls.
    left = 200;
    fireEvent.scroll(el);
    left = 0;
    fireEvent.scroll(el);
    fireEvent(el, new Event("scrollend"));
    await act(() => vi.advanceTimersByTimeAsync(1100));
    expect(screen.getByRole("button", { name: "Play carousel" })).toBeInTheDocument();
    expect(current()).toBe(0);
  });

  it("new slides start again from the first", () => {
    stubMotion(false);
    const { rerender } = renderCarousel();
    fireEvent.click(dots()[2]);
    expect(current()).toBe(2);
    rerender(<FeaturedCarousel id="home-featured" title="Popular right now" events={[FREE, PAID]} now={NOW} />);
    expect(current()).toBe(0);
    expect(slides()).toHaveLength(3);
  });
});
