import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/client";
import { EVENT_EDIT_CONFLICT_CODE, type AdminEventRecord, type EventRecord } from "@/lib/api/types";
import { LAST_ENTRY_DATE_MESSAGE } from "@/lib/last-entry";
import {
  invalidControlIds,
  isStaleEditError,
  isUnanswered,
  moderationNoteAt,
  orderedErrorKeys,
  panelOfControlId,
  sameDetails,
  saveLabel,
  startInstant,
} from "@/components/dashboard/editor/editor-helpers";
import { errorId } from "@/components/dashboard/editor/editor-ids";
import { pickerDate, pickerTime } from "@/components/dashboard/editor/PickerInput";

// The event editor's pure helpers (components/dashboard/editor/editor-helpers.ts): which control an error is focused
// at, the order errors are listed in, and what the editor reads from a record or an error.

describe("invalidControlIds", () => {
  const none = { date: "" };
  it("lists the controls with an error in the form's order, whatever order the errors came in", () => {
    const errors = { refundDays: "x", "ticket-1-price": "x", title: "x", venueName: "x" };
    expect(invalidControlIds(errors, 2, none, none, false, "byg-0-label")).toEqual(["title", "venueName", "ticket-1-price", "refundDays"]);
  });

  it("sends a date error to the time once the date is filled in", () => {
    expect(invalidControlIds({ start: "x", end: "x" }, 0, { date: "2027-03-06" }, none, false, "")).toEqual(["start-time", "end-date"]);
  });

  it("sends a zone error to the zone choice while it's shown, else to the suburb", () => {
    const withChoice = invalidControlIds({ timeZone: "x" }, 0, none, none, true, "");
    const without = invalidControlIds({ timeZone: "x" }, 0, none, none, false, "");
    expect(withChoice).not.toEqual(without);
    expect(without).toEqual(invalidControlIds({ suburb: "x" }, 0, none, none, false, ""));
  });

  it("sends the last entry's date message to its date input, any other to its time", () => {
    expect(invalidControlIds({ lastEntry: LAST_ENTRY_DATE_MESSAGE }, 0, none, none, false, "")).toEqual(["lastEntry-date"]);
    expect(invalidControlIds({ lastEntry: "Enter a time." }, 0, none, none, false, "")).toEqual(["lastEntry"]);
  });

  it("leaves out an error with nowhere to go (no sections on the page)", () => {
    expect(invalidControlIds({ sections: "x" }, 0, none, none, false, "")).toEqual([]);
    expect(invalidControlIds({ sections: "x" }, 0, none, none, false, "", "section-row-a")).toEqual(["section-row-a"]);
  });

  it("only knows the tickets there are", () => {
    expect(invalidControlIds({ "ticket-3-name": "x" }, 2, none, none, false, "")).toEqual([]);
  });
});

describe("orderedErrorKeys", () => {
  it("orders known keys as the form is laid out, with unknown ones last", () => {
    expect(orderedErrorKeys(["reason", "mystery", "ticket-0-qty", "title", "ticketNote"], 1)).toEqual([
      "title",
      "ticket-0-qty",
      "ticketNote",
      "reason",
      "mystery",
    ]);
  });
});

describe("panelOfControlId", () => {
  it("names the Manage page panel a control is in", () => {
    expect(panelOfControlId("start-date")).toBe("when");
    expect(panelOfControlId("lastEntry-date")).toBe("when");
    expect(panelOfControlId("refundDays")).toBe("refunds");
    expect(panelOfControlId("publish-refusal")).toBe("publish");
    expect(panelOfControlId("event-image")).toBe("cover");
    expect(panelOfControlId("ticket-0-price")).toBe("tickets");
    expect(panelOfControlId("title")).toBeNull();
  });
});

describe("saveLabel", () => {
  it("says what saving does, and where it goes next for a new event with reserved seating", () => {
    expect(saveLabel(false, false, false, false)).toBe("Save draft");
    expect(saveLabel(false, false, false, true)).toBe("Save draft and set up seats");
    expect(saveLabel(false, true, false, true)).toBe("Save draft");
    expect(saveLabel(true, true, false, true)).toBe("Save changes");
    expect(saveLabel(true, false, false, false)).toBe("Create event");
    expect(saveLabel(true, false, true, false)).toBe("Save changes");
    expect(saveLabel(true, false, false, true)).toBe("Create event and set up seats");
    expect(saveLabel(true, false, true, true)).toBe("Save and set up seats");
  });
});

describe("startInstant", () => {
  it("is the local date and time in the event's zone, once both are filled in", () => {
    expect(startInstant({ date: "2027-03-06", time: "20:00" }, "Australia/Melbourne")).toBe("2027-03-06T09:00:00.000Z");
    expect(startInstant({ date: "2027-03-06", time: "20:00" }, "Australia/Perth")).toBe("2027-03-06T12:00:00.000Z");
  });

  it("is undefined while a part is missing", () => {
    expect(startInstant({ date: "2027-03-06", time: "" }, "Australia/Melbourne")).toBeUndefined();
    expect(startInstant({ date: "", time: "20:00" }, "Australia/Melbourne")).toBeUndefined();
  });
});

describe("what the editor reads from an error", () => {
  it("isStaleEditError: a 409 for a version that changed since", () => {
    expect(isStaleEditError(new ApiError(409, "Changed", undefined, { code: "event_changed" }))).toBe(true);
    expect(isStaleEditError(new ApiError(409, "Changed", undefined, { code: EVENT_EDIT_CONFLICT_CODE }))).toBe(true);
    expect(isStaleEditError(new ApiError(409, "Refused", undefined, { code: "payouts_required" }))).toBe(false);
    expect(isStaleEditError(new ApiError(400, "Changed", undefined, { code: "event_changed" }))).toBe(false);
    expect(isStaleEditError(new Error("event_changed"))).toBe(false);
  });

  it("isUnanswered: no answer, or the server's own failure", () => {
    expect(isUnanswered(new ApiError(0, "Offline"))).toBe(true);
    expect(isUnanswered(new ApiError(503, "Down"))).toBe(true);
    expect(isUnanswered(new ApiError(409, "Refused"))).toBe(false);
    expect(isUnanswered(new Error("Offline"))).toBe(false);
  });
});

describe("what the editor reads from a record", () => {
  const record = { eventId: "e1", title: "Neon Static", updatedAt: "2026-12-01T00:00:00.000Z" } as AdminEventRecord;

  it("sameDetails: photos, sales, the log and the version aside", () => {
    expect(sameDetails(record, { ...record, updatedAt: "2026-12-02T00:00:00.000Z", imageUrl: "/a.jpg", ticketsSold: { ga: 2 } })).toBe(true);
    expect(sameDetails(record, { ...record, title: "Neon Static II" })).toBe(false);
  });

  it("moderationNoteAt: the newest rejection or removal in the log", () => {
    const log = [
      { action: "rejected", at: "2026-12-01T00:00:00.000Z" },
      { action: "approved", at: "2026-12-05T00:00:00.000Z" },
      { action: "unpublished", at: "2026-12-03T00:00:00.000Z" },
    ];
    expect(moderationNoteAt({ ...record, moderationLog: log } as unknown as EventRecord)).toBe("2026-12-03T00:00:00.000Z");
    expect(moderationNoteAt(record)).toBeUndefined();
  });
});

describe("the editor's ids and picker text", () => {
  it("errorId is the control's id plus -error", () => {
    expect(errorId("refundDays")).toBe("refundDays-error");
  });

  it("draws a date and a time as the frames write them", () => {
    expect(pickerDate("2027-01-08")).toBe("Fri 8 Jan 2027");
    expect(pickerDate("8 Jan")).toBe("");
    expect(pickerTime("20:00")).toBe("8:00 pm");
    expect(pickerTime("00:30")).toBe("12:30 am");
    expect(pickerTime("")).toBe("");
  });
});
