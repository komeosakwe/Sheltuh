import { describe, expect, it } from "vitest";
import { countWords, DISPLAY_MAX_WORDS, DISPLAY_MIN_PX, EVENT_TITLE_PX, titleFace } from "@/lib/display-title";

// docs/design/brand-supplement.md §1.2: a host's title is set in Bootzy only when it has 7 words or fewer, has no
// digits, and its rendered size is at or above the floor (28px below 1024px, 40px from 1024px).
describe("titleFace", () => {
  it("keeps a short title with no digits in Bootzy", () => {
    expect(titleFace("Neon Static")).toBe("display");
    expect(titleFace("Here & Now", EVENT_TITLE_PX)).toBe("display");
    expect(titleFace("One two three four five six seven")).toBe("display");
  });

  it("falls back to Instrument Sans past 7 words", () => {
    expect(DISPLAY_MAX_WORDS).toBe(7);
    expect(titleFace("One two three four five six seven eight")).toBe("sans");
    // Runs of spaces and stray punctuation aren't words.
    expect(titleFace("  Rock  &  roll  –  a  night  of  it  ")).toBe("display");
  });

  it("falls back for any number (any script, fractions, numerals) or currency sign: no numbers, prices or dates in Bootzy", () => {
    expect(titleFace("NYE 2027 Rooftop Countdown")).toBe("sans");
    expect(titleFace("Club ٣")).toBe("sans");
    expect(titleFace("$ Night")).toBe("sans");
    expect(titleFace("Pints for ½")).toBe("sans");
    expect(titleFace("Louis Ⅻ Ball")).toBe("sans");
    expect(titleFace("€ Night")).toBe("sans");
    expect(titleFace("Market £ Day")).toBe("sans");
  });

  it("falls back under the size floor at each width given", () => {
    expect(DISPLAY_MIN_PX).toEqual({ phone: 28, desktop: 40 });
    expect(titleFace("Neon Static", { phone: 28 })).toBe("display");
    expect(titleFace("Neon Static", { phone: 27.9 })).toBe("sans");
    expect(titleFace("Neon Static", { desktop: 40 })).toBe("display");
    expect(titleFace("Neon Static", { phone: 32, desktop: 39 })).toBe("sans");
    // The event page's title (event-title: 32px, then 40px from 1024px) is always big enough.
    expect(titleFace("Neon Static", EVENT_TITLE_PX)).toBe("display");
  });

  it("treats an empty title as nothing to break", () => {
    expect(titleFace("")).toBe("display");
  });
});

describe("countWords", () => {
  it("counts runs between spaces that hold a letter or a digit", () => {
    expect(countWords("Neon Static")).toBe(2);
    expect(countWords("Rock & Roll – live")).toBe(3);
    expect(countWords("Café Ödön 2027")).toBe(3);
    expect(countWords("   ")).toBe(0);
  });
});
