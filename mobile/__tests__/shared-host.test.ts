import {
  cleanTicketType,
  draftErrors,
  draftToPreviewEvent,
  errorFieldLabel,
  findLocality,
  formKeyedFieldErrors,
  lastEntryNeedsDate,
  parseExternalPriceFrom,
  stepOfErrorKey,
  validateTicketNote,
  type DraftCheckInput,
  type PreviewDraft,
  type TicketTypeInput,
} from "~/shared";

/**
 * The web editor's rules, shared through src/shared/index.ts for the host tools (B5): they run in the app's Jest
 * (and so under Metro's Babel) as they do on the web, where their own tests live (tests/draft-groups.test.ts,
 * tests/external-price-draft.test.ts, tests/location.test.ts and others).
 */
const ticket: TicketTypeInput = { id: "t1", name: "General", priceCents: 2500, feePolicy: "buyer-pays", quantityAvailable: 100 };

const draft: DraftCheckInput = {
  title: "Night Market",
  description: "Food and music.",
  venueName: "The Shed",
  venueAddress: "1 Smith St",
  place: { kind: "found", place: { name: "Fitzroy", state: "VIC", timeZone: "Australia/Melbourne" } },
  start: { date: "2027-03-06", time: "18:00" },
  end: { date: "2027-03-06", time: "23:00" },
  organiserMissing: false,
  isAdmin: false,
  platformManaged: false,
  ticketingMode: "sheltuh",
  externalTicketUrl: "",
  ticketTypes: [ticket],
  refundPolicy: "no_change_of_mind",
  refundDays: Number.NaN,
};

describe("the editor's shared rules", () => {
  it("finds no error in a complete draft, and keys each problem by its field", () => {
    expect(draftErrors(draft)).toEqual({});
    const errors = draftErrors({ ...draft, title: " ", place: { kind: "empty" }, ticketTypes: [{ ...ticket, priceCents: 50 }] });
    expect(Object.keys(errors).sort()).toEqual(["suburb", "ticket-0-price", "title"]);
    expect(errors["ticket-0-price"]).toBe("A paid ticket must cost at least A$1 (or make it free).");
  });

  it("puts each error on its step and names its field", () => {
    expect(stepOfErrorKey("title")).toBe(1);
    expect(stepOfErrorKey("ticket-0-price")).toBe(2);
    expect(stepOfErrorKey("reason")).toBe(3);
    expect(errorFieldLabel("ticket-1-qty")).toBe("Ticket 2 quantity");
    expect(formKeyedFieldErrors({ "ticketTypes[2].admits": "Too many.", title: "Enter one." })).toEqual({
      "ticket-2-admits": "Too many.",
      title: "Enter one.",
    });
  });

  it("cleans a ticket type as it's sent, and reads a price from", () => {
    expect(cleanTicketType({ ...ticket, description: "  " }, 0)).toEqual({ ...ticket, admits: 1, opensAfterPrevious: false });
    expect(parseExternalPriceFrom("")).toBeNull();
    expect(parseExternalPriceFrom("12.50")).toBe(1250);
    expect(parseExternalPriceFrom("0.001")).toBeNaN();
  });

  it("previews a draft as the event page shows it", () => {
    const preview: PreviewDraft = {
      title: " Night Market ",
      description: "Food and music.",
      category: "live-music",
      suburb: "Fitzroy",
      state: "VIC",
      timeZone: "Australia/Melbourne",
      venueName: "The Shed",
      venueAddress: "1 Smith St",
      pin: null,
      start: draft.start,
      end: { date: "", time: "" },
      organiserName: "Night Co",
      ticketTypes: [ticket],
      ticketingMode: "sheltuh",
      externalFree: false,
      refundPolicy: "no_change_of_mind",
      refundDays: Number.NaN,
    };
    const { event, missing } = draftToPreviewEvent(preview);
    expect(event.title).toBe("Night Market");
    expect(event.startsAt).toBe("2027-03-06T07:00:00.000Z");
    expect(event.endsAt).toBeUndefined();
    expect(missing).toEqual({ title: false, description: false, when: false, where: false });
  });

  it("checks the suburb, the line on the ticket and last entry as the web does", () => {
    expect(findLocality("Fitzroy")).toMatchObject({ name: "Fitzroy", state: "VIC" });
    expect(findLocality("Nowhere at all")).toBeNull();
    expect(validateTicketNote("")).toBeNull();
    expect(validateTicketNote("See www.example.com")).not.toBeNull();
    expect(lastEntryNeedsDate({ date: "2027-03-06", time: "10:00" }, { date: "2027-03-08", time: "10:00" })).toBe(true);
    expect(lastEntryNeedsDate(draft.start, draft.end)).toBe(false);
  });
});
