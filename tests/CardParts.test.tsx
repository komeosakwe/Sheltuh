// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import CategoryTag from "@/components/ui/CategoryTag";
import GoingRow from "@/components/ui/GoingRow";
import PriceTag from "@/components/ui/PriceTag";
import { cardMetaParts, cardWhenParts, cardWhereLabel } from "@/lib/event-card";
import { formatEventTimeCompact, formatEventWeekday } from "@/lib/format";
import { GOING_FILLER, type GoingFillerSource } from "@/lib/going-display";
import { FREE_AND_PAID_LABEL, formatCardPriceLabel } from "@/lib/pricing";
import type { SheltuhEvent } from "@/lib/types";

/*
 * The event card's parts (the rules' Cards and Tags & chips boards): the
 * compact time, the tag, the price label and the going row.
 */
afterEach(cleanup);

const event = {
  startsAt: "2026-11-14T06:00:00.000Z", // Sat 14 Nov, 5:00 pm in Melbourne (AEDT)
  timeZone: undefined,
  state: "VIC" as const,
};

describe("the compact card time", () => {
  it.each([
    ["2026-11-14T06:00:00.000Z", "5pm"],
    ["2026-11-14T08:30:00.000Z", "7:30pm"],
    ["2026-11-13T13:00:00.000Z", "12am"],
    ["2026-11-14T01:00:00.000Z", "12pm"],
    ["2026-11-14T00:05:00.000Z", "11:05am"],
  ])("%s is %s in Melbourne", (iso, time) => {
    expect(formatEventTimeCompact(iso)).toBe(time);
  });

  it("is in the zone given", () => {
    expect(formatEventTimeCompact("2026-11-14T06:00:00.000Z", "Australia/Perth")).toBe("2pm");
    expect(formatEventWeekday("2026-11-14T06:00:00.000Z", "Australia/Perth")).toBe("Sat");
  });
});

describe("the card's mono line", () => {
  const base = {
    id: "e",
    slug: "e",
    title: "E",
    description: "",
    category: "art",
    suburb: "Coburg",
    venueName: "The Hall",
    venueAddress: "",
    organiserId: "o",
    organiserName: "O",
    poster: { pattern: "waves", background: "#000000", primary: "#ffffff", secondary: "#ff4800" },
    ticketTypes: [],
    ...event,
  } as SheltuhEvent;

  it("is the date, the compact time and 'Suburb, STATE' (owner decision D4)", () => {
    expect(cardMetaParts(base, new Date("2026-11-01T00:00:00.000Z"))).toEqual(["Sat 14 Nov", "5pm", "Coburg, VIC"]);
  });

  // Round 2 §1.5: the card's two lines. Line 1 keeps the date and time (owner's amendment); line 2 is
  // location · venue, as entered.
  it("splits into when (date · time, or 'Now on · until …') and where (location · venue)", () => {
    const now = new Date("2026-11-01T00:00:00.000Z");
    expect(cardWhenParts(base, now)).toEqual(["Sat 14 Nov", "5pm"]);
    expect(cardWhereLabel(base)).toBe("Coburg, VIC · The Hall");
    const running = { ...base, startsAt: "2026-10-30T00:00:00.000Z", endsAt: "2026-11-08T08:00:00.000Z" } as SheltuhEvent;
    expect(cardWhenParts(running, now)).toEqual(["Now on · until Sun 8 Nov"]);
    expect(cardWhereLabel({ ...base, suburb: "" } as SheltuhEvent)).toBe("The Hall");
    expect(cardWhereLabel({ ...base, venueName: "  " } as SheltuhEvent)).toBe("Coburg, VIC");
    expect(cardWhereLabel({ ...base, suburb: "", venueName: "" } as SheltuhEvent)).toBe("");
    // As entered: never re-cased.
    expect(cardWhereLabel({ ...base, venueName: "THE HALL" } as SheltuhEvent)).toBe("Coburg, VIC · THE HALL");
  });
});

describe("CategoryTag", () => {
  it("is plain text in its category's tint: no role, no tab stop, no outline, no hover", () => {
    render(<CategoryTag tone="live-music">Live music</CategoryTag>);
    const tag = screen.getByText("Live music").parentElement as HTMLElement;
    expect(tag.tagName).toBe("SPAN");
    expect(tag).toHaveAttribute("data-tag", "live-music");
    expect(tag).not.toHaveAttribute("role");
    expect(tag).not.toHaveAttribute("tabindex");
    expect(tag).toHaveClass("label-tag", "h-6", "rounded-badge", "px-2");
    expect(tag.className).not.toMatch(/\bborder\b|hover:|outline/);
    // sm stays on one line, cut short if it must.
    expect(tag).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("Live music")).toHaveClass("truncate");
  });

  it("md (the profile's chips): at least 32px, and wraps onto more lines at large text rather than truncating", () => {
    render(
      <CategoryTag tone="neutral" size="md">
        Poetry &amp; spoken word
      </CategoryTag>,
    );
    const label = screen.getByText("Poetry & spoken word");
    const tag = label.parentElement as HTMLElement;
    expect(tag).toHaveAttribute("data-tag", "neutral");
    expect(tag).toHaveClass("body-s", "min-h-8", "h-auto", "py-1", "px-3", "whitespace-normal", "rounded-badge");
    expect(tag).not.toHaveClass("h-8", "whitespace-nowrap", "label-tag");
    expect(label).not.toHaveClass("truncate");
  });
});

describe("PriceTag", () => {
  it("is an orange label with black text, or a quiet neutral one; never a control", () => {
    const { container } = render(
      <>
        <PriceTag>From A$37.60</PriceTag>
        <PriceTag tone="neutral">Tickets coming soon</PriceTag>
      </>,
    );
    const [signal, neutral] = Array.from(container.querySelectorAll("[data-price-tag]"));
    // The board's price label: 40px, Label/Button 16/24, 8px each side.
    expect(signal).toHaveClass("bg-signal", "text-signal-foreground", "rounded-control", "min-h-10", "label-button", "px-2");
    // Inverted with the card's hover, its link's keyboard focus and a press (touch), as the card's panel is.
    expect(signal).toHaveClass(
      "group-hover/card:bg-ink",
      "group-has-[[data-card-link]:focus-visible]/card:bg-ink",
      "group-has-[[data-card-link]:active]/card:bg-ink",
      "group-has-[[data-card-link]:active]/card:text-signal",
    );
    expect(neutral).toHaveClass("bg-surface", "text-foreground");
    expect(neutral).not.toHaveClass("bg-signal");
    for (const tag of [signal, neutral]) {
      expect(tag.tagName).toBe("SPAN");
      expect(tag).not.toHaveAttribute("tabindex");
    }
  });
});

const SOURCE: GoingFillerSource = { organiserName: "Northside Noise" };

describe("GoingRow", () => {
  it("demo: three small overlapping rounded squares (the app's Avatar stack; no initials, decorative) and the count, with no '(sample)'", () => {
    const { container } = render(
      <GoingRow going={{ count: 12, sample: true }} faces={[{ name: "Mia T." }, { name: "Leo V." }, { name: "Aisha L." }]} source={SOURCE} />,
    );
    // The demo banner says it's sample data, so the card doesn't repeat it.
    expect(container.firstElementChild).toHaveTextContent(/^12 going$/);
    expect(container.firstElementChild).not.toHaveAttribute("aria-hidden");
    const count = container.firstElementChild?.lastElementChild as HTMLElement;
    expect(count).toHaveClass("truncate");
    const faces = container.querySelector("[data-card-faces]") as HTMLElement;
    expect(faces).toHaveAttribute("aria-hidden", "true");
    const squares = Array.from(faces.children);
    expect(squares).toHaveLength(3);
    for (const [i, square] of squares.entries()) {
      // 24px, radius 6, each 8px over the last: never a circle.
      expect(square).toHaveClass("size-6", "rounded-md", "ring-2");
      expect(square).not.toHaveClass("rounded-full");
      expect(square.textContent).toBe("");
      if (i > 0) expect(square).toHaveClass("-ml-2");
    }
    expect(squares[0]).not.toHaveClass("-ml-2");
    // Colour squares in turn, never the same fill twice in a row.
    expect(squares[0].className).not.toBe(squares[1].className.replace(" -ml-2", ""));
    expect(container.querySelector("[data-going-filler]")).toBeNull();
  });

  it("shows a member's photo where there is one (decorative), else a colour square", () => {
    const { container } = render(
      <GoingRow going={{ count: 5, sample: false }} faces={[{ name: "Mia T.", photoUrl: "/a.webp" }, { name: "Leo V." }]} source={SOURCE} />,
    );
    const [photo, square] = Array.from(container.querySelectorAll("[data-card-face]"));
    expect(photo.querySelector("img")).toHaveAttribute("src", "/a.webp");
    expect(photo.querySelector("img")).toHaveAttribute("alt", "");
    expect(square.querySelector("img")).toBeNull();
    // Two faces, filled out to three squares.
    expect(container.querySelectorAll("[data-card-faces] > *")).toHaveLength(3);
    expect(container.querySelector("[data-going-filler]")).toHaveClass("-ml-2");
  });

  it("live: the count with no faces still draws three squares (the filler)", () => {
    const { container } = render(<GoingRow going={{ count: 14, sample: false }} faces={[]} source={SOURCE} />);
    expect(container.firstElementChild).toHaveTextContent(/^14 going$/);
    expect(container.querySelectorAll("[data-card-face]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-going-filler='brand']")).toHaveLength(3);
  });

  it("no count: never '0 going', but the filler squares and 'Who’s going?', hidden from screen readers", () => {
    const { container } = render(<GoingRow going={null} faces={[{ name: "Mia T." }]} source={SOURCE} />);
    const row = container.firstElementChild as HTMLElement;
    expect(row).toHaveAttribute("data-card-going-empty");
    expect(row).not.toHaveAttribute("data-card-going");
    expect(row).toHaveAttribute("aria-hidden", "true");
    expect(row).toHaveTextContent(/^Who’s going\?$/);
    expect(row).not.toHaveTextContent(/\d/);
    // Faces only ever beside a count.
    expect(container.querySelectorAll("[data-card-face]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-card-faces] > *")).toHaveLength(3);
  });

  it("brand filler (the default): cream, orange and black squares with the two-dot and Ü marks, brand colours only", () => {
    expect(GOING_FILLER).toBe("brand");
    const { container } = render(<GoingRow going={null} faces={[]} source={SOURCE} />);
    const tiles = Array.from(container.querySelectorAll("[data-going-filler='brand']"));
    expect(tiles).toHaveLength(3);
    // The cream square has a black edge, so it shows on white (and the event page's cream).
    expect(tiles[0]).toHaveClass("bg-brand-cream", "text-signal", "border-foreground", "size-6", "rounded-md");
    expect(tiles[1]).toHaveClass("bg-signal", "text-ink", "-ml-2");
    expect(tiles[2]).toHaveClass("bg-foreground", "text-background", "-ml-2");
    // A square under the next shows only its left 16px: its mark is centred there; the last one's in the middle.
    expect(tiles[0]).toHaveClass("pr-2");
    expect(tiles[1]).toHaveClass("pr-2");
    expect(tiles[2]).not.toHaveClass("pr-2");
    for (const tile of tiles) {
      expect(tile).toHaveAttribute("aria-hidden", "true");
      expect(tile.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("photo filler: the event's photo cropped across the squares in an orange duotone, and 'Who’s going?' (never 'Be the first': the count is hidden under three); the brand squares without one", () => {
    const { container } = render(
      <GoingRow going={null} faces={[]} source={{ ...SOURCE, imageUrl: "https://cdn.example.com/p.jpg" }} filler="photo" />,
    );
    const tiles = Array.from(container.querySelectorAll("[data-going-filler='photo']"));
    expect(tiles).toHaveLength(3);
    const positions = tiles.map((tile) => (tile.querySelector("img") as HTMLImageElement).style.objectPosition);
    expect(positions).toEqual(["0% 50%", "50% 50%", "100% 50%"]);
    for (const tile of tiles) {
      expect(tile.querySelector("img")).toHaveAttribute("alt", "");
      expect(tile.querySelector("img")).toHaveClass("grayscale");
      expect(tile.querySelector(".bg-signal.mix-blend-multiply")).not.toBeNull();
    }
    expect(container.firstElementChild).toHaveTextContent(/^Who’s going\?$/);
    cleanup();

    const { container: noPhoto } = render(<GoingRow going={null} faces={[]} source={SOURCE} filler="photo" />);
    expect(noPhoto.querySelectorAll("[data-going-filler='brand']")).toHaveLength(3);
  });

  it("host filler: the host's logo (or initial) first, then two outlined squares, and 'Who’s going?'", () => {
    const { container } = render(
      <GoingRow going={null} faces={[]} source={{ ...SOURCE, organiserLogoThumbUrl: "/api/organisers/o/logo?s=96" }} filler="host" />,
    );
    const logo = container.querySelector("[data-going-filler='host-logo']") as HTMLElement;
    expect(logo.querySelector("img")).toHaveAttribute("src", "/api/organisers/o/logo?s=96");
    expect(logo.querySelector("img")).toHaveAttribute("alt", "");
    const open = container.querySelectorAll("[data-going-filler='host-open']");
    expect(open).toHaveLength(2);
    for (const square of open) expect(square).toHaveClass("border-dashed", "-ml-2");
    expect(container.firstElementChild).toHaveTextContent(/^Who’s going\?$/);
    cleanup();

    const { container: initials } = render(<GoingRow going={null} faces={[]} source={SOURCE} filler="host" />);
    expect(initials.querySelector("[data-going-filler='host-logo']")).toHaveTextContent(/^N$/);
  });
});

describe("the card's price label text", () => {
  const ticket = { id: "t", name: "GA", priceCents: 0, feePolicy: "buyer-pays" as const, quantityAvailable: 10 };
  const base = { ticketingMode: "sheltuh" } as unknown as SheltuhEvent;
  it("says 'Free + paid' when a paid ticket is on sale beside a free one, and 'Free' only when every one on sale is free", () => {
    expect(formatCardPriceLabel({ ...base, ticketTypes: [ticket, { ...ticket, id: "p", priceCents: 3000 }] })).toBe(FREE_AND_PAID_LABEL);
    expect(FREE_AND_PAID_LABEL).toBe("Free + paid");
    expect(formatCardPriceLabel({ ...base, ticketTypes: [ticket] })).toBe("Free");
    // A sold-out paid tier isn't on sale: the free event is "Free".
    expect(formatCardPriceLabel({ ...base, ticketTypes: [ticket, { ...ticket, id: "p", priceCents: 3000, soldOut: true }] })).toBe("Free");
    expect(formatCardPriceLabel({ ...base, ticketTypes: [] })).toBeNull();
  });
});
