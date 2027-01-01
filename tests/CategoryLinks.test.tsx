// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CategoryLinks from "@/components/events/CategoryLinks";
import CityLinks from "@/components/events/CityLinks";
import ListingHeader from "@/components/events/ListingHeader";
import { CITIES } from "@/lib/cities";
import { LISTING_PAGES, listingPage } from "@/lib/listing-pages";

/*
 * The listings' header rows (components/events/ListingHeader.tsx), kept short so a phone's first screen reaches the
 * events (the owner, 1 Jan 2027): below 768px the category chips are one sideways row, the page's own chip brought
 * into view; the cities one line too. jsdom has no layout, so the row's position is faked where it matters.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const chipsRow = () => within(screen.getByRole("navigation", { name: "Event categories" })).getByRole("list");

describe("CategoryLinks, the chip row", () => {
  it("is one sideways row on phones (no scrollbar, snapping, to the screen's edges) that wraps from 768px", () => {
    render(<CategoryLinks current="fashion" />);
    const row = chipsRow();
    expect(row).toHaveClass("flex", "overflow-x-auto", "no-scrollbar", "snap-x", "md:flex-wrap", "md:overflow-visible");
    expect(row).not.toHaveClass("flex-wrap");
    // Room for the focus ring, which the scroller would otherwise clip; the frame gives it back and bleeds to the edges.
    expect(row).toHaveClass("py-1.5", "px-5");
    expect(row.parentElement).toHaveClass("relative", "-mx-5", "-my-1.5", "md:mx-0");
    for (const item of within(row).getAllByRole("listitem")) expect(item).toHaveClass("shrink-0", "snap-start");
  });

  it("has every page as a reachable link, 48px tall, the selected one marked once", () => {
    render(<CategoryLinks current="third-spaces" />);
    const links = within(chipsRow()).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/events", ...LISTING_PAGES.map((page) => page.path)]);
    for (const link of links) {
      // Plain links in the tab order: none taken out of it, none hidden from assistive tech.
      expect(link).not.toHaveAttribute("tabindex");
      expect(link.closest("[aria-hidden]")).toBeNull();
      expect(link).toHaveClass("h-12");
    }
    const selected = links.filter((link) => link.getAttribute("aria-current") === "page");
    expect(selected).toEqual([screen.getByRole("link", { name: "Third Spaces" })]);
    expect(selected[0].querySelector("[data-selected-dots]")).not.toBeNull();
  });

  it("brings the selected chip to the middle of the row when it starts out of view, sideways only", () => {
    // The row 350px wide at x 20; each chip 100px wide, 8px apart, so the fifth (Pop Ups) starts at 452, off screen.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.tagName === "UL") return DOMRect.fromRect({ x: 20, y: 0, width: 350, height: 60 });
      const item = this.closest("li");
      const index = item ? Array.from(item.parentElement?.children ?? []).indexOf(item) : 0;
      return DOMRect.fromRect({ x: 20 + index * 108 - (chipsRowOrNull()?.scrollLeft ?? 0), y: 6, width: 100, height: 48 });
    });
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    render(<CategoryLinks current="pop-ups" />);
    // Its centre (20 + 4 × 108 + 50 = 502) to the row's (195).
    expect(chipsRow().scrollLeft).toBe(307);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("leaves the row at its start when the selected chip is already in view", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.tagName === "UL") return DOMRect.fromRect({ x: 20, y: 0, width: 350, height: 60 });
      return DOMRect.fromRect({ x: 20, y: 6, width: 100, height: 48 });
    });
    render(<CategoryLinks current="all" />);
    expect(chipsRow().scrollLeft).toBe(0);
  });
});

function chipsRowOrNull() {
  return document.querySelector<HTMLElement>('nav[aria-label="Event categories"] ul');
}

describe("CityLinks, one line", () => {
  it("scrolls sideways on phones rather than wrapping under its label, every city a link", () => {
    render(<CityLinks listing={listingPage("art")} current="perth" />);
    const nav = screen.getByRole("navigation", { name: "By city" });
    const line = within(nav).getByRole("list").parentElement;
    expect(line).toHaveClass("flex", "overflow-x-auto", "no-scrollbar", "sm:flex-wrap", "sm:overflow-visible");
    expect(line).not.toHaveClass("flex-wrap");
    const links = within(nav).getAllByRole("link");
    expect(links).toHaveLength(CITIES.length + 1);
    for (const link of links) expect(link).toHaveClass("min-h-11", "whitespace-nowrap");
    expect(within(nav).getByRole("link", { name: "Perth" })).toHaveAttribute("aria-current", "page");
  });
});

describe("ListingHeader", () => {
  it("the strap, the one h1 and the intro closer together, the chips, then the cities, and a short gap to the feed", () => {
    const { container } = render(
      <ListingHeader
        eyebrow="Events · Australia"
        heading="Fashion events in Australia"
        intro="Runways and launches."
        categories={{ current: "fashion" }}
        cities={{ listing: listingPage("fashion"), current: null }}
      />,
    );
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveClass("display-l");
    expect(screen.getByText("Runways and launches.").parentElement).toHaveClass("mt-3");
    const [categories, cities] = screen.getAllByRole("navigation");
    expect(categories).toHaveAccessibleName("Event categories");
    expect(categories).toHaveClass("mt-4");
    expect(cities).toHaveAccessibleName("By city");
    expect(cities).toHaveClass("mt-1", "mb-3", "sm:mb-8");
    expect(container.querySelector(".mb-10, .sm\\:mb-14")).toBeNull();
  });

  it("without categories (/events): no chips, the cities under the intro", () => {
    render(<ListingHeader eyebrow="Events · Australia" heading="Events in Australia" intro="Music, art." cities={{ listing: null, current: null }} />);
    expect(screen.queryByRole("navigation", { name: "Event categories" })).toBeNull();
    expect(screen.getByRole("navigation", { name: "By city" })).toHaveClass("mt-3", "mb-3");
  });
});
