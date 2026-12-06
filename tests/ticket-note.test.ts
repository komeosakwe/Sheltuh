import { describe, expect, it } from "vitest";
import {
  checkShortText,
  normaliseBeforeYouGo,
  validateBeforeYouGo,
} from "@/lib/before-you-go";
import { tooManyMarks } from "@/lib/server/profile-input";
import {
  cleanTicketNote,
  normaliseTicketNote,
  TICKET_NOTE_HIDDEN,
  TICKET_NOTE_ILL_FORMED,
  TICKET_NOTE_MAX_LENGTH,
  TICKET_NOTE_NO_EMAILS,
  TICKET_NOTE_NO_LINKS,
  TICKET_NOTE_STACKED_MARKS,
  TICKET_NOTE_TOO_LONG,
  validateTicketNote,
} from "@/lib/ticket-note";

// The line on the ticket (lib/ticket-note.ts), and the shared text check it's built on (lib/before-you-go.ts).

const OWNER_EXAMPLE = "Be here. Be now. Phones stay in the pouch.";

describe("the line on the ticket", () => {
  it("is 60 characters at most", () => {
    expect(TICKET_NOTE_MAX_LENGTH).toBe(60);
  });

  it("takes the owner's example as typed", () => {
    expect(validateTicketNote(OWNER_EXAMPLE)).toBeNull();
    expect(normaliseTicketNote(OWNER_EXAMPLE)).toBe(OWNER_EXAMPLE);
  });

  it("cleans: NFC, whitespace runs (line breaks and tabs too) to one space, trimmed", () => {
    expect(cleanTicketNote("  Be here.\n\tBe   now. ")).toBe("Be here. Be now.");
    expect(cleanTicketNote("Café")).toBe("Café");
    expect(normaliseTicketNote(" Doors　close ")).toBe("Doors close");
  });

  it("a blank line is fine and clears it (null)", () => {
    for (const blank of ["", "   ", "\n\t", "‍"]) {
      expect(validateTicketNote(blank), JSON.stringify(blank)).toBeNull();
      expect(normaliseTicketNote(blank), JSON.stringify(blank)).toBeNull();
    }
    expect(normaliseTicketNote(null)).toBeNull();
    expect(normaliseTicketNote(undefined)).toBeNull();
  });

  it("counts the limit in code points after cleaning and NFC", () => {
    const max = TICKET_NOTE_MAX_LENGTH;
    expect(validateTicketNote("a".repeat(max))).toBeNull();
    expect(validateTicketNote("a".repeat(max + 1))).toBe(TICKET_NOTE_TOO_LONG);
    // Emoji are one code point each (two UTF-16 units), as char_length counts them.
    expect(validateTicketNote("🎟".repeat(max))).toBeNull();
    // Spaces cleaning removes don't count.
    expect(validateTicketNote(`   ${"a".repeat(max / 2)}     ${"b".repeat(max / 2 - 1)}   `)).toBeNull();
    // U+0958 becomes two code points under NFC.
    expect(validateTicketNote("क़".repeat(max / 2))).toBeNull();
    expect(validateTicketNote("क़".repeat(max / 2 + 1))).toBe(TICKET_NOTE_TOO_LONG);
    // Raw text past 4 × the limit is refused before any cleaning, even when it would clean to nothing.
    expect(validateTicketNote(" ".repeat(max * 4 + 1))).toBe(TICKET_NOTE_TOO_LONG);
    expect(validateTicketNote(" ".repeat(max * 4))).toBeNull();
  });

  it("refuses links and email addresses, disguised or not", () => {
    for (const link of ["See venue.com", "https://x.example", "www.example.org", "tix [.] example [.] com"]) {
      expect(validateTicketNote(link), link).toBe(TICKET_NOTE_NO_LINKS);
    }
    for (const email of ["Ask door@venue", "hello [at] venue"]) {
      expect(validateTicketNote(email), email).toBe(TICKET_NOTE_NO_EMAILS);
    }
  });

  it("refuses control, invisible and text-direction characters, even when the line would otherwise be blank", () => {
    for (const hidden of ["Be​here", "​", "Be‮here", "Be\u0007here", "⠀", "Beㅤhere", "Be﻿here", "Be here"]) {
      expect(validateTicketNote(hidden), JSON.stringify(hidden)).toBe(TICKET_NOTE_HIDDEN);
    }
    // Allowed: the joiners inside emoji, VS16 after an emoji, a subdivision flag.
    expect(validateTicketNote("Crew 👩‍🎤 ❤️")).toBeNull();
    expect(validateTicketNote("Go \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}")).toBeNull();
  });

  it("refuses ill-formed text (a lone surrogate)", () => {
    expect(validateTicketNote("Be \uD800 here")).toBe(TICKET_NOTE_ILL_FORMED);
  });

  it("refuses stacked marks only with the API's check", () => {
    const stacked = `Ze${"́".repeat(8)}`;
    expect(validateTicketNote(stacked)).toBeNull();
    expect(validateTicketNote(stacked, { tooManyMarks })).toBe(TICKET_NOTE_STACKED_MARKS);
  });

  it("keeps HTML-like text as typed: plain text, never markup", () => {
    expect(validateTicketNote("<b>Phones</b> off")).toBeNull();
    expect(normaliseTicketNote("<b>Phones</b> off")).toBe("<b>Phones</b> off");
  });
});

describe("checkShortText (shared with Before you go)", () => {
  it("names the first problem, in the order the checks run", () => {
    expect(checkShortText("fine", 10)).toBeNull();
    expect(checkShortText("x".repeat(41), 10)).toBe("too_long");
    expect(checkShortText("x".repeat(11), 10)).toBe("too_long");
    expect(checkShortText("\uD800", 10)).toBe("ill_formed");
    expect(checkShortText("​", 10)).toBe("hidden");
    expect(checkShortText("  ", 10)).toBe("blank");
    expect(checkShortText(`e${"́".repeat(8)}`, 10, { tooManyMarks })).toBe("stacked_marks");
    expect(checkShortText("a.com", 10)).toBe("link");
    expect(checkShortText("a@venue", 10)).toBe("email");
  });

  it("leaves Before you go's messages as they were", () => {
    expect(validateBeforeYouGo([{ label: "x".repeat(21), value: "venue.com" }])?.rows[0]).toEqual({
      label: "Row 1's label must be 20 characters or fewer.",
      value: "Row 1's value can't include links or web addresses.",
    });
    expect(validateBeforeYouGo([{ label: "Entry", value: "​" }])?.message).toBe(
      "Row 1's value can't contain control, invisible or text-direction characters.",
    );
    expect(validateBeforeYouGo([{ label: "Entry", value: "\uD800" }])?.message).toBe(
      "Row 1's value can't contain incomplete characters. Type it again.",
    );
    expect(validateBeforeYouGo([{ label: "Mail", value: "hello@venue" }])?.message).toBe("Row 1's value can't include email addresses.");
    expect(validateBeforeYouGo([{ label: `e${"́".repeat(8)}`, value: "x" }], { tooManyMarks })?.message).toBe(
      "Row 1's label can't stack accents or other marks on one character.",
    );
    expect(validateBeforeYouGo([{ label: "Age", value: " " }])?.message).toBe("Row 1 needs a label and a value.");
    expect(normaliseBeforeYouGo([{ label: " Entry ", value: " 7  pm " }])).toEqual([{ label: "Entry", value: "7 pm" }]);
  });
});
