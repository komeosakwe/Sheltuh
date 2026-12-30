// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BannerSlogan, { BANNER_BADGE_SIZE } from "@/components/home/BannerSlogan";
import CategoryRow, { HOME_CATEGORIES } from "@/components/home/CategoryRow";
import CreatorsCard, { CREATORS_LINE } from "@/components/home/CreatorsCard";
import GuideCard from "@/components/home/GuideCard";
import HomeSectionHead from "@/components/home/HomeSectionHead";
import { CREATORS_PHOTO, HOME_LEDE, HOME_TITLE, HOME_TITLE_LINES } from "@/components/home/home-content";
import SectionHead from "@/components/ui/SectionHead";
import { NO_HOME_FILTERS, type HomeFilters } from "@/lib/home-filters";
import { EVENT_CATEGORIES } from "@/lib/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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

describe("BannerSlogan (Latte's 1203 frames, the slogan on the banner)", () => {
  // FIND YOÜR / NEXT THING.: the brand's Ü shown through BrandU (hidden from screen readers) and the plain sentence read instead.
  it("has one h1, read 'Find your next thing.', shown as FIND YOÜR / NEXT THING. on two lines, in the banner-slogan type", () => {
    render(<BannerSlogan />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveAccessibleName("Find your next thing.");
    expect(h1).toHaveAttribute("id", "home-title");
    // The frames' Mobile/Display L → Display/L as one utility (app/globals.css), no one-off sizes.
    expect(h1).toHaveClass("banner-slogan");
    expect(h1.className).not.toMatch(/text-\[|leading-\[|display-hero/);
    const shown = h1.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(Array.from(shown.children).map((line) => line.textContent)).toEqual(["Find yoür", "next thing."]);
    for (const line of shown.children) expect(line).toHaveClass("block");
    // The ü is the display face's Ü at every width.
    expect(shown.querySelector(".font-display")).toHaveTextContent(/^ü$/);
    expect(h1.querySelector(".sr-only")).toHaveTextContent(/^Find your next thing\.$/);
    expect(h1.querySelector(".font-dots, [data-dotted-letter]")).toBeNull();
  });

  it("keeps the shown lines, the spoken title and the lede in one place, home-content", () => {
    expect(HOME_TITLE_LINES).toEqual(["Find yoür", "next thing."]);
    expect(HOME_TITLE).toBe("Find your next thing.");
    expect(HOME_LEDE).toBe("Curated creative events. See who’s going.");
  });

  it("has the one-line lede under the h1, white like the slogan (banner-lede: Body/L from 1024px, Body/M below), and no eyebrow", () => {
    const { container } = render(<BannerSlogan />);
    const lede = container.querySelector("[data-home-lede]");
    expect(lede).toHaveTextContent(/^Curated creative events\. See who’s going\.$/);
    expect(lede).toHaveClass("banner-lede");
    expect(lede?.parentElement).toHaveClass("text-paper");
    expect(lede?.className).not.toMatch(/text-muted|text-\[/);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.compareDocumentPosition(lede as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".eyebrow")).toBeNull();
    // No search, links or buttons of its own beyond the badge.
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.queryAllByRole("link")).toEqual([]);
  });

  it("puts the round badge (64 / 88 / 96 / 112 / 120px) before the h1 at every width, and only the badge takes pointer events", () => {
    stubMotion(false);
    const { container } = render(<BannerSlogan />);
    const badge = container.querySelector("[data-hero-badge]");
    expect(BANNER_BADGE_SIZE).toBe("size-16 md:size-22 lg:size-24 xl:size-28 min-[90rem]:size-30");
    expect(badge).toHaveClass(...BANNER_BADGE_SIZE.split(" "), "pointer-events-auto");
    expect(badge).not.toHaveClass("hidden");
    const h1 = screen.getByRole("heading", { level: 1 });
    expect((badge?.compareDocumentPosition(h1) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("where motion is fine, the badge is the slogan's one Pause control; under reduced motion it holds still and isn't one", () => {
    stubMotion(true);
    const { unmount } = render(<BannerSlogan />);
    expect(screen.getAllByRole("button", { name: "Pause the badge animation" })).toHaveLength(1);
    unmount();
    stubMotion(false);
    render(<BannerSlogan />);
    expect(screen.queryByRole("button", { name: /badge animation/ })).toBeNull();
  });

  it("as a spacer: the same words, invisible and hidden from assistive tech, with no h1, badge or control", () => {
    stubMotion(true);
    const { container } = render(<BannerSlogan spacer />);
    const root = container.querySelector("[data-banner-slogan-spacer]");
    expect(root).toHaveAttribute("aria-hidden", "true");
    expect(root).toHaveClass("invisible");
    expect(container.querySelector("[data-banner-slogan]")).toBeNull();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(container.querySelector("h1, button, [data-hero-badge], [data-home-lede], #home-title")).toBeNull();
    expect(container.querySelector(".banner-slogan")).toHaveTextContent("Find yoür next thing.");
  });

  it("carries no demo label of its own, nothing animates in, and there are no photos or sticker graphics", () => {
    const { container } = render(<BannerSlogan />);
    expect(screen.queryByRole("note")).toBeNull();
    expect(container.querySelector(".rise")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toMatch(/scribble|marquee|float/i);
  });
});

/** CategoryRow with its own filters, as the home holds them. */
function Chips({ onChange }: { onChange?: (next: HomeFilters) => void }) {
  const [filters, setFilters] = useState<HomeFilters>(NO_HOME_FILTERS);
  return (
    <>
      <CategoryRow
        filters={filters}
        controls="home-all-events"
        onChange={(next) => {
          setFilters(next);
          onChange?.(next);
        }}
      />
      <output data-testid="filters">{JSON.stringify(filters)}</output>
    </>
  );
}

describe("CategoryRow: the category chips (the proposal, redesign PR 3; the 1203 frames' L chips)", () => {
  it("is a labelled group of toggle chips: All events (pressed by default), each category, then Free", () => {
    render(<Chips />);
    const group = screen.getByRole("group", { name: "Browse by category" });
    const chips = within(group).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(["All events", ...HOME_CATEGORIES.map((c) => c.label), "Free"]);
    expect(chips.map((chip) => chip.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false", "false", "false", "false"]);
    for (const chip of chips) {
      expect(chip).toHaveAttribute("aria-controls", "home-all-events");
      // The frames' Category chip L: 64px, radius 8, the 1.5px foreground stroke, 24px sides, Medium 18, cream (Dark #1A1A1A) on hover.
      expect(chip).toHaveClass("h-16", "rounded-control", "border-control", "border-foreground", "px-6", "gap-2", "text-lg", "font-medium", "hover:bg-hover");
      // Each with its decorative 24px icon.
      expect(chip.querySelector("svg[aria-hidden='true']")).toHaveClass("size-6");
    }
    // The pressed state is quiet: the two orange dots only (the frames draw none), so pressed and unpressed chips share
    // every class and colour, and the state is announced through aria-pressed, never colour alone.
    expect(chips[0].querySelector("[data-selected-dots]")).not.toBeNull();
    for (const chip of chips.slice(1)) {
      expect(chip.querySelector("[data-selected-dots]")).toBeNull();
      expect(chip.className).toBe(chips[0].className);
    }
    // Nothing here navigates: they're the page's own filters.
    expect(within(group).queryAllByRole("link")).toEqual([]);
  });

  it("every category an event can have has a chip that filters to it", () => {
    render(<Chips />);
    expect(HOME_CATEGORIES.map((item) => item.category).sort()).toEqual(EVENT_CATEGORIES.map((item) => item.value).sort());
    // The owner's list, in the owner's order and words; workshop and theatre are retired (no chip).
    expect(HOME_CATEGORIES.map((item) => item.label)).toEqual(["Fashion", "Art", "Music", "Pop Ups", "Third Spaces"]);
    for (const { label, category } of HOME_CATEGORIES) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(JSON.parse(screen.getByTestId("filters").textContent ?? "")).toEqual({ ...NO_HOME_FILTERS, category });
    }
  });

  it("a category chip sets the category (and unsets All); pressed again it goes back to all", () => {
    render(<Chips />);
    const art = screen.getByRole("button", { name: "Art" });
    fireEvent.click(art);
    expect(art).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All events" })).toHaveAttribute("aria-pressed", "false");
    expect(JSON.parse(screen.getByTestId("filters").textContent ?? "")).toEqual({ ...NO_HOME_FILTERS, category: "art" });
    fireEvent.click(screen.getByRole("button", { name: "Music" }));
    expect(art).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Music" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Music" }));
    expect(screen.getByRole("button", { name: "All events" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Free sets the price filter alongside a category; All clears both", () => {
    render(<Chips />);
    fireEvent.click(screen.getByRole("button", { name: "Third Spaces" }));
    fireEvent.click(screen.getByRole("button", { name: "Free" }));
    expect(JSON.parse(screen.getByTestId("filters").textContent ?? "")).toEqual({ category: "third-space", price: "free", date: "all" });
    expect(screen.getByRole("button", { name: "Free" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "All events" }));
    expect(JSON.parse(screen.getByTestId("filters").textContent ?? "")).toEqual(NO_HOME_FILTERS);
    expect(screen.getByRole("button", { name: "All events" })).toHaveAttribute("aria-pressed", "true");
  });

  it("is one row that scrolls sideways inside its own container below 1280px (bleeding to the page edges, Round 2 §1.2), fits on one line from 1280px, and is seven equal columns from 1440px", () => {
    render(<Chips />);
    const list = screen.getByRole("list");
    expect(list).toHaveClass("flex", "gap-4", "overflow-x-auto", "px-4", "md:px-8", "xl:overflow-visible", "xl:px-0", "min-[90rem]:grid", "min-[90rem]:grid-cols-7");
    expect(list.className).not.toMatch(/(?:^|\s)lg:/);
    expect(list.parentElement).toHaveClass("-mx-4", "md:-mx-8", "xl:mx-0");
    expect(list.parentElement?.className).not.toContain("lg:mx-0");
    for (const chip of screen.getAllByRole("button")) expect(chip).toHaveClass("xl:w-full", "justify-center");
  });
});

describe("HomeSectionHead", () => {
  it("is a section-title h2 (heading-section-l, Round 2 §1.3) with the two decorative dots, an optional mono note and a link that stays on the title's row (\"See all\" on phones)", () => {
    render(<HomeSectionHead id="w" title="This weekend" note="Fri 13 – Sun 15 Nov" link={{ href: "/map?time=weekend", label: "See all this weekend" }} />);
    const h2 = screen.getByRole("heading", { level: 2, name: "This weekend" });
    expect(h2).toHaveAttribute("id", "w");
    expect(h2).toHaveAttribute("tabindex", "-1");
    expect(h2).toHaveClass("heading-section-l");
    expect(h2).not.toHaveClass("heading-h1");
    expect(h2.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    const note = screen.getByText("Fri 13 – Sun 15 Nov");
    expect(note).toHaveClass("mono-s", "text-muted");
    expect(note).not.toHaveClass("uppercase"); // as written (owner decision, 13 Nov 2026)
    expect(h2.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const link = screen.getByRole("link", { name: "See all this weekend" });
    expect(link).toHaveAttribute("href", "/map?time=weekend");
    // Phones show "See all" (its visible words first in the name), from 640px the whole label.
    expect(link.querySelector(".sm\\:hidden")).toHaveTextContent(/^See all$/);
    expect(link.querySelector(".hidden.sm\\:inline")).toHaveTextContent(/^See all this weekend$/);
    // The head is one row: the title (and note) on the left, the link on the right, never wrapping under.
    expect(h2.closest(".flex.items-start.justify-between")?.lastElementChild).toBe(link);
    // 16px above the content at every width (the owner's spacing fix, 21 Dec 2026).
    const head = h2.closest(".flex.items-start.justify-between");
    expect(head).toHaveClass("mb-4");
    expect(head?.className).not.toMatch(/(?:^|\s)(?:md|lg):mb-/);
    // The note sits on the title's baseline: the title's own box is baseline-aligned, so the h2's
    // baseline is the text's, not the decorative dots' bottom edge.
    expect(screen.getByText("This weekend", { selector: "span" })).toHaveClass("self-baseline");
    expect(note.parentElement).toHaveClass("items-baseline");
  });

  it("has no note or link without them", () => {
    const { container } = render(<HomeSectionHead id="x" title="Scenes by city" />);
    expect(container.querySelector("[data-section-note]")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("SectionHead", () => {
  it("names its See all link for screen readers", () => {
    render(<SectionHead id="x" title="Free & low-cost" link={{ href: "/events?pricing=free", srLabel: "free events" }} />);
    expect(screen.getByRole("heading", { level: 2, name: "Free & low-cost" })).toHaveAttribute("id", "x");
    expect(screen.getByRole("link", { name: "See all free events" })).toHaveAttribute("href", "/events?pricing=free");
  });

  it("says where a link goes when it isn't the section's own list (A8: 'All events')", () => {
    render(<SectionHead id="w" title="This weekend" link={{ href: "/events", label: "All events" }} />);
    const link = screen.getByRole("link", { name: "All events" });
    expect(link).toHaveAttribute("href", "/events");
    // The visible words are the whole name (WCAG 2.5.3), with no hidden variant.
    expect(link.querySelector(".sr-only")).toBeNull();
    expect(link).toHaveTextContent(/^All events$/);
  });

  // Refinement (owner, 22 Oct 2026): calmer section heads, no rule and no orange dots.
  it("is a calm sentence-case h2 with no rule, no dots and no strap repeating it", () => {
    const { container } = render(<SectionHead id="w" title="Popular right now" link={{ href: "/events", label: "All events" }} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).not.toMatch(/border-t/);
    const h2 = screen.getByRole("heading", { level: 2, name: "Popular right now" });
    expect(h2).toHaveClass("display-md", "text-balance");
    expect(h2.querySelector("svg")).toBeNull();
    expect(root.textContent?.match(/Popular right now/g)).toHaveLength(1);
    expect(root.querySelector(".eyebrow")).toBeNull();
    // The link sits on the h2's baseline.
    expect(root).toHaveClass("items-baseline");
  });

  it("puts the note (real context, e.g. the weekend's dates) after the h2 in reading order", () => {
    render(<SectionHead id="w" title="This weekend" note="Fri 23 – Sun 25 Oct" link={{ href: "/events", label: "All events" }} />);
    const h2 = screen.getByRole("heading", { level: 2, name: "This weekend" });
    const note = screen.getByText("Fri 23 – Sun 25 Oct");
    expect(note).toHaveClass("text-sm", "text-muted");
    expect(note.closest("[aria-hidden='true']")).toBeNull();
    expect(h2.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The link after both, with a 44px target.
    const link = screen.getByRole("link", { name: "All events" });
    expect(note.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(link).toHaveClass("min-h-11");
  });

  it("has no link without one", () => {
    render(<SectionHead id="x" title="Only in the city" />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});


describe("GuideCard and CreatorsCard", () => {
  it("the guide is a white, black-bordered card pointing at the map", () => {
    const { container } = render(<GuideCard />);
    expect(screen.getByRole("region", { name: "After dark" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Australia after dark, mapped" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the map" })).toHaveAttribute("href", "/map");
    expect(container.querySelector(".bg-card.border-foreground")).not.toBeNull();
  });

  it("Bring your event to life is a black banner with the proposal's line, a decorative photo (2:1, 400px and 3:1 from 1024px) and List your event", () => {
    const { container } = render(<CreatorsCard />);
    expect(screen.getByText("For organisers")).toHaveClass("eyebrow");
    expect(screen.getByRole("region", { name: "Bring your event to life" })).toBeInTheDocument();
    // Round 2 §1.2–1.3: the section-title size, balanced so "life" never sits alone on a line.
    expect(screen.getByRole("heading", { level: 2, name: "Bring your event to life" })).toHaveClass("heading-section-l", "text-balance");
    expect(screen.getByText(CREATORS_LINE)).toBeInTheDocument();
    expect(CREATORS_LINE).toBe("Every organiser checked by a person · Only the good stuff");
    const photo = container.querySelector("[aria-hidden='true'] .aspect-\\[2\\/1\\]");
    expect(photo).toHaveClass("lg:aspect-[3/1]");
    expect(photo?.parentElement).toHaveClass("lg:w-100");
    // The owner's photo (CREATORS_PHOTO), optimized at the size its box needs: full width, then 400px from 1024px,
    // decorative, and positioned so the 3:1 band keeps the singer's head in view.
    const img = photo?.querySelector("img");
    expect(img).toHaveAttribute("src", expect.stringContaining(`/_next/image?url=${encodeURIComponent(CREATORS_PHOTO.src)}&w=`));
    expect(CREATORS_PHOTO.src).toBe("/brand/owner-singer-banner.webp");
    expect(img).toHaveAttribute("sizes", "(min-width: 1024px) 400px, 100vw");
    expect(img).toHaveAttribute("alt", "");
    expect(img).toHaveStyle({ objectPosition: CREATORS_PHOTO.focus });
    const cta = screen.getByRole("link", { name: "List your event" });
    expect(cta).toHaveAttribute("href", "/organisers/apply");
    expect(cta).toHaveClass("btn-outline");
    expect(container.querySelector("[data-surface='ink']")).not.toBeNull();
    expect(container.querySelector(".btn-signal")).toBeNull();
  });

  it("Bring your event to life reads words, photo, button at every width: DOM order is visual order (Round 2 §0)", () => {
    const { container } = render(<CreatorsCard />);
    const heading = screen.getByRole("heading", { level: 2, name: "Bring your event to life" });
    const photo = container.querySelector("[aria-hidden='true'] .aspect-\\[2\\/1\\]")?.parentElement as HTMLElement;
    const cta = screen.getByRole("link", { name: "List your event" });
    expect(heading.compareDocumentPosition(photo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(photo.compareDocumentPosition(cta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const el of container.querySelectorAll("*")) expect(el.className.toString()).not.toMatch(/(?:^|\s)(?:\w+:)*order-/);
  });
});

describe("functional headings carry no dotted letters (29 Oct 2026)", () => {
  it("SectionHead is a plain h2: no dotted letter, no dotted-face class", () => {
    render(<SectionHead id="w" title="This weekend" />);
    const h2 = screen.getByRole("heading", { level: 2, name: "This weekend" });
    expect(h2.querySelector("[data-dotted-letter], .font-dots")).toBeNull();
    expect(h2.textContent).toBe("This weekend");
  });

  it("HomeSectionHead's h2 text is the title alone", () => {
    render(<HomeSectionHead id="a" title="All events" />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("All events");
  });
});
