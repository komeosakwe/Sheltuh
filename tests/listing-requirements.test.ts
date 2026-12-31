import { describe, expect, it } from "vitest";
import {
  ABOUT_MIN_WORDS,
  aboutTooShortMessage,
  ACCESS_DETAILS_REQUIRED,
  AGE_LIMIT_REQUIRED,
  listingRequirementErrors,
  SUMMARY_REQUIRED,
  wordCount,
} from "@/lib/listing-requirements";
import { ABOUT_ENOUGH_WORDS } from "./test-utils/listingReady";

// lib/listing-requirements.ts: what an organiser's publish or submit needs, shared by the API
// (lib/server/listing-refusal.ts; tests/server/listing-requirements.test.ts) and the editor.

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

describe("wordCount", () => {
  it("counts runs of letters and digits, with apostrophes and hyphens inside a word", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount("   \n ")).toBe(0);
    expect(wordCount("Four bands, one warehouse.")).toBe(4);
    expect(wordCount("Don’t miss it: all-ages, 18 and over after 9pm")).toBe(9);
    expect(wordCount("Café crème — très bien")).toBe(4);
  });

  it("doesn't count punctuation, emoji or symbols on their own", () => {
    expect(wordCount("— ! 🎉 & * …")).toBe(0);
    expect(wordCount("Doors 🎉 open")).toBe(2);
  });

  it("reads the text as shown: bold, italic and underline markers aren't words", () => {
    expect(wordCount("**Doors** at *seven*, __sharp__")).toBe(4);
  });

  it("counts the test About as long enough", () => {
    expect(wordCount(ABOUT_ENOUGH_WORDS)).toBeGreaterThanOrEqual(ABOUT_MIN_WORDS);
  });
});

describe("listingRequirementErrors", () => {
  const complete = {
    summary: "Four bands, one warehouse.",
    accessDetails: "Step-free entry.",
    description: words(ABOUT_MIN_WORDS),
    ageRestriction: "18_plus",
  };

  it("is empty once there's a summary, access details, 50 words and an age limit (all ages counts)", () => {
    expect(listingRequirementErrors(complete)).toEqual({});
    expect(listingRequirementErrors({ ...complete, ageRestriction: "all_ages" })).toEqual({});
  });

  it("names each field still missing, with what to do", () => {
    expect(listingRequirementErrors({ description: "Short." })).toEqual({
      summary: SUMMARY_REQUIRED,
      description: aboutTooShortMessage(1),
      accessDetails: ACCESS_DETAILS_REQUIRED,
      ageRestriction: AGE_LIMIT_REQUIRED,
    });
    expect(aboutTooShortMessage(1)).toBe("Write at least 50 words about the event (you have 1).");
  });

  it("treats blank and null as missing", () => {
    expect(listingRequirementErrors({ ...complete, summary: "   ", accessDetails: null, ageRestriction: "" })).toEqual({
      summary: SUMMARY_REQUIRED,
      accessDetails: ACCESS_DETAILS_REQUIRED,
      ageRestriction: AGE_LIMIT_REQUIRED,
    });
  });

  it("needs exactly 50 words, not 49", () => {
    expect(ABOUT_MIN_WORDS).toBe(50);
    expect(listingRequirementErrors({ ...complete, description: words(49) })).toEqual({ description: aboutTooShortMessage(49) });
    expect(listingRequirementErrors({ ...complete, description: words(50) })).toEqual({});
  });

  it("before the listing fields' migration: only About and the age limit", () => {
    expect(listingRequirementErrors({ description: words(50), ageRestriction: "16_plus" }, { listingFields: false })).toEqual({});
    expect(listingRequirementErrors({ description: "Short." }, { listingFields: false })).toEqual({
      description: aboutTooShortMessage(1),
      ageRestriction: AGE_LIMIT_REQUIRED,
    });
  });
});
