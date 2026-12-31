import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ABOUT_MIN_WORDS,
  aboutTooShortMessage,
  ACCESS_DETAILS_REQUIRED,
  AGE_LIMIT_REQUIRED,
  listingRequirementErrors,
  publishedBefore,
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

  it("counts the words of text written without spaces (Japanese, Chinese, Thai), not one per run", () => {
    // Intl.Segmenter's word breaker: 東京 / で / 音楽 / の / イベント / を / 開き / ます.
    expect(wordCount("東京で音楽のイベントを開きます。")).toBeGreaterThanOrEqual(5);
    // 我们 / 今晚 / 在 / 仓库 / 里 / 有 / 四支 / 乐队 / 演出.
    expect(wordCount("我们今晚在仓库里有四支乐队演出。")).toBeGreaterThanOrEqual(6);
    // คืน / นี้ / มี / ดนตรี / สด / สี่ / วง.
    expect(wordCount("คืนนี้มีดนตรีสดสี่วง")).toBeGreaterThanOrEqual(4);
    // Mixed with English, each counted.
    expect(wordCount("Live at 東京 tonight")).toBe(4);
  });

  it("counts natural English the same at the 49/50 edge (hyphens, apostrophes, punctuation, markers)", () => {
    // 10 words a sentence: Don’t / miss / the / all-ages / show, / 18 / bands / at / **9pm** / sharp.
    const sentence = "Don’t miss the all-ages show — 18 bands at **9pm** sharp! 🎉";
    expect(wordCount(sentence)).toBe(10);
    const five = Array.from({ length: 5 }, () => sentence).join(" ");
    expect(wordCount(five)).toBe(50);
    expect(wordCount(`${five.replace(/ sharp! 🎉$/, " 🎉")}`)).toBe(49);
  });
});

describe("wordCount without Intl.Segmenter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("falls back to runs of letters and digits, the same on English", async () => {
    vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
    vi.resetModules();
    const fallback = await import("@/lib/listing-requirements");
    expect(fallback.wordCount("Don’t miss it: all-ages, 18 and over after 9pm")).toBe(9);
    expect(fallback.wordCount("— ! 🎉 & * …")).toBe(0);
    expect(fallback.wordCount(words(49))).toBe(49);
    expect(fallback.wordCount(words(50))).toBe(50);
    // A run without spaces is one word here.
    expect(fallback.wordCount("東京で音楽のイベントを開きます")).toBe(1);
  });
});

describe("publishedBefore", () => {
  it("is an approval in the event's log (ticketingLocked), and not without one", () => {
    expect(publishedBefore({ ticketingLocked: true })).toBe(true);
    expect(publishedBefore({ ticketingLocked: false })).toBe(false);
    expect(publishedBefore({})).toBe(false);
    expect(publishedBefore(undefined)).toBe(false);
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

  it("treats invisible-only text as missing, as the API stores it (zero-width and other format characters)", () => {
    expect(
      listingRequirementErrors({ ...complete, summary: "\u200B", accessDetails: "\u200B \u2060\uFEFF", ageRestriction: "\u200B" }),
    ).toEqual({
      summary: SUMMARY_REQUIRED,
      accessDetails: ACCESS_DETAILS_REQUIRED,
      ageRestriction: AGE_LIMIT_REQUIRED,
    });
    // Visible text around one is given.
    expect(listingRequirementErrors({ ...complete, summary: "\u200BTonight\u200B" })).toEqual({});
  });

  it("asks nothing of an event published before, however incomplete", () => {
    expect(listingRequirementErrors({ description: "Short." }, { publishedBefore: true })).toEqual({});
    expect(listingRequirementErrors({ description: "Short." }, { publishedBefore: false })).not.toEqual({});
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
