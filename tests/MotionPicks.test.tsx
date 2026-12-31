// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SceneMapEventCard from "@/components/map/SceneMapEventCard";
import { sampleEvents } from "@/lib/sample-events";
import GoingFaces, { stackGrew } from "@/components/whos-going/GoingFaces";
import { useJustTurnedOn } from "@/components/ui/useJustTurnedOn";
import FeedLoading from "@/components/FeedLoading";
import InkBand from "@/components/home/InkBand";
import { EmptyState } from "@/components/ui/Section";
import type { GoingAttendee } from "@/lib/api/types";

/** The owner's motion picks (docs/design/motion.md) that are plain markup: the classes the CSS moves. */

afterEach(cleanup);

vi.mock("next/navigation", () => ({
  usePathname: () => "/map",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function people(n: number): GoingAttendee[] {
  return Array.from({ length: n }, (_, i) => ({ attendeeId: `a${i}`, displayName: `Person ${i}`, isYou: false }));
}

describe("I'm going: the stack slides", () => {
  it("slides your square in and moves the others along, only while arriving", () => {
    const { container, rerender } = render(<GoingFaces attendees={people(2)} youName="Mia" arriving />);
    expect(container.querySelector("[data-going-you]")).toHaveClass("going-you-in");
    expect(container.querySelectorAll(".going-shift")).toHaveLength(2);
    rerender(<GoingFaces attendees={people(2)} youName="Mia" />);
    expect(container.querySelector("[data-going-you]")).not.toHaveClass("going-you-in");
    expect(container.querySelectorAll(".going-shift")).toHaveLength(0);
  });

  it("knows when the row got wider (so the count moves too)", () => {
    // Filler of three squares: one or two others plus you still fit in three.
    expect(stackGrew(people(1), 3)).toBe(false);
    expect(stackGrew(people(2), 3)).toBe(false);
    expect(stackGrew(people(3), 3)).toBe(true);
    // Already at the most faces: you take a place, the row stays the same.
    expect(stackGrew(people(9), 3, 5)).toBe(false);
    // No filler: any new face widens it.
    expect(stackGrew(people(0), 0)).toBe(true);
  });
});

function Probe({ on }: { on: boolean | null }) {
  return <p data-just={String(useJustTurnedOn(on))} />;
}

describe("useJustTurnedOn", () => {
  it("is true only after a change from off to on, never for on at first", () => {
    const just = (c: HTMLElement) => c.querySelector("p")?.getAttribute("data-just");
    const first = render(<Probe on />);
    expect(just(first.container)).toBe("false");
    cleanup();
    const { container, rerender } = render(<Probe on={null} />);
    rerender(<Probe on={false} />);
    expect(just(container)).toBe("false");
    rerender(<Probe on />);
    expect(just(container)).toBe("true");
    rerender(<Probe on={false} />);
    expect(just(container)).toBe("false");
  });
});

describe("Waiting: a flat skeleton", () => {
  it("draws the summary line and the grid as still, hidden blocks, with no progress bar", () => {
    const { container } = render(<FeedLoading />);
    expect(container.querySelector("[data-feed-loading]")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("[data-feed-loading-grid]")).not.toBeNull();
    expect(container.querySelector("[role=progressbar]")).toBeNull();
    expect(container.innerHTML).not.toMatch(/animate-|shimmer/);
  });
});

describe("Empty states: a Bootzy statement", () => {
  it("has no mark and a display title in its voice", () => {
    const { container, getByText } = render(<EmptyState voice title="No events yet" />);
    expect(container.querySelector("svg")).toBeNull();
    expect(getByText("No events yet")).toHaveClass("display-m");
  });

  it("keeps the mark otherwise", () => {
    const { container } = render(<EmptyState title="Something" />);
    expect(container.querySelector("svg")).not.toBeNull();
  });
});

describe("Ink band", () => {
  it("is decorative: hidden from screen readers, its words in capitals", () => {
    const { container } = render(<InkBand />);
    const band = container.querySelector("[data-ink-band]");
    expect(band).toHaveAttribute("aria-hidden", "true");
    expect(band).toHaveClass("bg-ink", "text-paper", "overflow-hidden");
    expect(band?.textContent).toMatch(/MUSIC ART FASHION CULTURE/);
  });
});

describe("Map card: grows from the pin", () => {
  function rect(left: number, top: number, width: number, height: number): DOMRect {
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
  }

  it("grows out of the chosen pin's centre, measured once from the card's own box", () => {
    const pin = document.createElement("button");
    pin.getBoundingClientRect = () => rect(100, 400, 40, 40);
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this === pin ? rect(100, 400, 40, 40) : rect(20, 100, 288, 300);
    });
    const { container } = render(
      <SceneMapEventCard event={sampleEvents[0]} detailsHref="/events/x" onDismiss={() => {}} variant="overlay" className="relative" pinFor={() => pin} />,
    );
    const card = container.querySelector("section");
    expect(card).toHaveClass("map-card-grow");
    expect(card?.style.getPropertyValue("--grow-origin")).toBe("100px 320px");
    expect(card?.style.animation).toBe("");
    spy.mockRestore();
  });

  it("no pin showing: the CSS's own origin (its bottom middle)", () => {
    const { container } = render(
      <SceneMapEventCard event={sampleEvents[0]} detailsHref="/events/x" onDismiss={() => {}} variant="overlay" className="relative" pinFor={() => undefined} />,
    );
    expect(container.querySelector("section")?.style.getPropertyValue("--grow-origin")).toBe("");
  });
});
