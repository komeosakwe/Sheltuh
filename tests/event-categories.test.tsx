// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CategoryChips } from "@/components/dashboard/editor/manage/ManageParts";
import {
  ALL_EVENT_CATEGORIES,
  DEFAULT_EVENT_CATEGORY,
  EVENT_CATEGORIES,
  eventCategoryChoices,
  eventCategoryLabel,
  isOfferedEventCategory,
  RETIRED_EVENT_CATEGORIES,
} from "@/lib/types";

afterEach(cleanup);

describe("the offered event categories (owner's list, Dec 2026)", () => {
  it("are Fashion, Art, Music, Pop Ups and Third Spaces, in that order, Music and Pop Ups on their old values", () => {
    expect(EVENT_CATEGORIES).toEqual([
      { value: "fashion", label: "Fashion" },
      { value: "art", label: "Art" },
      { value: "live-music", label: "Music" },
      { value: "pop-up", label: "Pop Ups" },
      { value: "third-space", label: "Third Spaces" },
    ]);
    expect(isOfferedEventCategory(DEFAULT_EVENT_CATEGORY)).toBe(true);
  });

  it("retire workshop and theatre, which still have labels", () => {
    expect(RETIRED_EVENT_CATEGORIES.map((c) => c.value)).toEqual(["workshop", "theatre"]);
    expect(ALL_EVENT_CATEGORIES).toHaveLength(7);
    expect(eventCategoryLabel("workshop")).toBe("Workshop");
    expect(eventCategoryLabel("theatre")).toBe("Theatre");
    expect(eventCategoryLabel("live-music")).toBe("Music");
    expect(eventCategoryLabel("something-new")).toBe("something-new");
    expect(isOfferedEventCategory("workshop")).toBe(false);
    expect(isOfferedEventCategory("third-space")).toBe(true);
  });

  it("an editor's choices add a retired category only for the event that has it", () => {
    expect(eventCategoryChoices("live-music")).toEqual(EVENT_CATEGORIES);
    expect(eventCategoryChoices(undefined)).toEqual(EVENT_CATEGORIES);
    expect(eventCategoryChoices("theatre").map((c) => c.label)).toEqual(["Fashion", "Art", "Music", "Pop Ups", "Third Spaces", "Theatre"]);
  });
});

describe("CategoryChips (the event editor's category)", () => {
  it("offers the five categories, never a retired one", () => {
    render(<CategoryChips value="live-music" onChange={vi.fn()} legendVisible look="form" />);
    const group = screen.getByRole("group", { name: "Category" });
    expect(within(group).getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual([
      "Fashion",
      "Art",
      "Music",
      "Pop Ups",
      "Third Spaces",
    ]);
    expect(screen.getByRole("radio", { name: "Music" })).toBeChecked();
  });

  it("keeps an old event's retired category, chosen, until another is picked", () => {
    const onChange = vi.fn();
    const { rerender } = render(<CategoryChips value="workshop" onChange={onChange} />);
    expect(screen.getByRole("radio", { name: "Workshop" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Third Spaces" }));
    expect(onChange).toHaveBeenCalledWith("third-space");
    rerender(<CategoryChips value="third-space" onChange={onChange} />);
    expect(screen.queryByRole("radio", { name: "Workshop" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Third Spaces" })).toBeChecked();
  });

  it("read only, names an old event's retired category", () => {
    const { container } = render(<CategoryChips value="theatre" readOnly />);
    expect(screen.getByText("Category: Theatre")).toBeInTheDocument();
    expect(container.querySelector('[data-category-chip="theatre"]')).not.toBeNull();
  });
});
