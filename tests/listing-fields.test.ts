import { describe, expect, it } from "vitest";
import {
  ACCESS_DETAILS_MAX_LENGTH,
  isValidPostcode,
  normaliseAccessDetails,
  normalisePostcode,
  normaliseSummary,
  SUMMARY_MAX_LENGTH,
  validateAccessDetails,
  validateSummary,
} from "@/lib/listing-fields";

// lib/listing-fields.ts: the rules the API (lib/server/event-input.ts) and the editor share. The API's own tests:
// tests/server/event-listing-api.test.ts.

describe("summary", () => {
  it("is one line: every whitespace run, line breaks included, becomes one space; blank clears it", () => {
    expect(normaliseSummary("  Four bands,\r\n one\twarehouse.  ")).toBe("Four bands, one warehouse.");
    expect(normaliseSummary(" \n ")).toBeNull();
    expect(normaliseSummary(null)).toBeNull();
    expect(validateSummary("   ")).toBeNull();
  });

  it("takes up to 100 characters once cleaned, and refuses links, emails and hidden characters", () => {
    expect(validateSummary("s".repeat(SUMMARY_MAX_LENGTH))).toBeNull();
    expect(validateSummary(`  ${"s".repeat(SUMMARY_MAX_LENGTH)}  `)).toBeNull();
    expect(validateSummary("s".repeat(SUMMARY_MAX_LENGTH + 1))).toBe("The summary must be 100 characters or fewer.");
    expect(validateSummary("Tickets at venue dot com")).toBe("The summary can't include links or web addresses.");
    expect(validateSummary("Mail hello@venue")).toBe("The summary can't include email addresses.");
    expect(validateSummary("Soft\u00ADhyphen")).toBe("The summary can't contain control, invisible or text-direction characters.");
  });
});

describe("access details", () => {
  it("keeps its lines, each cleaned, at most one empty line in a row", () => {
    expect(normaliseAccessDetails("  Step-free entry.  \r\n\r\n\r\n  Accessible   toilet. \n")).toBe("Step-free entry.\n\nAccessible toilet.");
    expect(normaliseAccessDetails("\n \n")).toBeNull();
  });

  it("takes up to 300 characters and refuses web addresses (a section's body may have them) and emails", () => {
    expect(validateAccessDetails("a".repeat(ACCESS_DETAILS_MAX_LENGTH))).toBeNull();
    expect(validateAccessDetails("a".repeat(ACCESS_DETAILS_MAX_LENGTH + 1))).toBe("The access details must be 300 characters or fewer.");
    expect(validateAccessDetails("Ramp:\nsee https://venue.example/access")).toBe("The access details can't include links or web addresses.");
    expect(validateAccessDetails("Ramp: ask hello [at] venue")).toBe("The access details can't include email addresses.");
    expect(validateAccessDetails("Lift to level 2.\nHearing loop at the bar.")).toBeNull();
  });
});

describe("postcode", () => {
  it.each([
    ["3066", true],
    [" 0800 ", true],
    ["", true],
    ["306", false],
    ["30660", false],
    ["30 66", false],
    ["３０６６", false],
    ["abcd", false],
  ])("%j valid: %s", (text, valid) => {
    expect(isValidPostcode(text)).toBe(valid);
  });

  it("is stored trimmed; blank clears it", () => {
    expect(normalisePostcode(" 0800 ")).toBe("0800");
    expect(normalisePostcode("  ")).toBeNull();
  });
});
