import { describe, expect, it } from "vitest";
import { eventInputFromForm } from "@/components/dashboard/editor/event-input";
import type { TicketTypeInput } from "@/lib/api/types";

// The form as the API takes it (components/dashboard/editor/event-input.ts): what's sent, and what's left as stored.

const ticket: TicketTypeInput = { id: "ga", name: "General admission", priceCents: 3500, feePolicy: "buyer-pays", quantityAvailable: 100 };
const form: Parameters<typeof eventInputFromForm>[0] = {
  title: "  Neon Static ",
  description: " Four bands, one room. ",
  category: "live-music",
  venueName: " The Tote ",
  venueAddress: " 71 Johnston St ",
  place: { kind: "found", place: { name: "Collingwood", state: "VIC", timeZone: "Australia/Melbourne" } },
  venue: { suburb: "collingwood" },
  start: { date: "2027-03-06", time: "20:00" },
  end: { date: "2027-03-06", time: "23:30" },
  external: false,
  ticketTypes: [ticket],
  beforeYouGo: [],
  lastEntryTime: "",
  lastEntryTyped: { date: "", time: "" },
  manage: false,
  ageRestriction: null,
  sections: [],
  venueLocation: { input: null },
  current: undefined,
  refundPolicy: "no_change_of_mind",
  refundDaysNumber: () => Number.NaN,
  ticketNote: "",
  isAdmin: false,
  ticketingMode: "sheltuh",
  externalTicketUrl: "",
  initial: undefined,
  externalFree: false,
  externalPrice: "",
};

describe("eventInputFromForm", () => {
  it("sends the details trimmed, with the suburb's state and zone", () => {
    const input = eventInputFromForm(form);
    expect(input).toMatchObject({
      title: "Neon Static",
      description: "Four bands, one room.",
      venueName: "The Tote",
      venueAddress: "71 Johnston St",
      suburb: "Collingwood",
      state: "VIC",
      timeZone: "Australia/Melbourne",
      beforeYouGo: null,
      lastEntry: null,
      refundPolicy: "no_change_of_mind",
      ticketNote: null,
    });
    expect(input.ticketTypes).toHaveLength(1);
  });

  it("sends the suburb as typed when the table doesn't know it", () => {
    const input = eventInputFromForm({ ...form, place: { kind: "empty" }, venue: { suburb: " Somewhere " } });
    expect(input.suburb).toBe("Somewhere");
    expect(input).not.toHaveProperty("state");
    expect(input).not.toHaveProperty("timeZone");
  });

  it("leaves ticketing, the location, the age restriction and the sections as stored unless they're the form's to say", () => {
    const input = eventInputFromForm(form);
    for (const key of ["ticketingMode", "externalTicketUrl", "location", "ageRestriction", "sections", "refundDays"]) {
      expect(input, key).not.toHaveProperty(key);
    }
  });

  it("sends the refund days only with the days policy", () => {
    const input = eventInputFromForm({ ...form, refundPolicy: "days_before", refundDaysNumber: () => 7 });
    expect(input).toMatchObject({ refundPolicy: "days_before", refundDays: 7 });
  });

  it("the Manage page sends the age restriction and the sections (null clears them)", () => {
    const input = eventInputFromForm({ ...form, manage: true, ageRestriction: "18_plus" });
    expect(input).toMatchObject({ ageRestriction: "18_plus", sections: null });
  });

  it("sends a location that differs from the saved one, and removes one that's gone", () => {
    const pin = { lat: -37.8, lng: 144.99 };
    const added = eventInputFromForm({ ...form, venueLocation: { input: { source: "manual_pin", pin } } });
    expect(added.location).toEqual({ source: "manual_pin", pin });
    const same = eventInputFromForm({
      ...form,
      venueLocation: { input: { source: "manual_pin", pin } },
      current: { location: { source: "manual_pin", pin } },
    });
    expect(same).not.toHaveProperty("location");
    const removed = eventInputFromForm({ ...form, current: { location: { source: "manual_pin", pin } } });
    expect(removed.location).toBeNull();
  });

  it("an organiser's external event keeps its ticketing and stored address, and sends no tickets or refund policy", () => {
    const input = eventInputFromForm({
      ...form,
      external: true,
      ticketingMode: "external",
      externalTicketUrl: "https://typed.example",
      initial: { externalTicketUrl: "https://stored.example" },
      externalPrice: "25",
    });
    expect(input).toMatchObject({
      ticketTypes: [],
      ticketingMode: "external",
      externalTicketUrl: "https://stored.example",
      externalFree: false,
      externalPriceFromCents: 2500,
    });
    expect(input).not.toHaveProperty("refundPolicy");
    expect(input).not.toHaveProperty("ticketNote");
  });

  it("an admin sends ticketing either way: the typed address, or none for tickets sold on Sheltüh", () => {
    const external = eventInputFromForm({
      ...form,
      isAdmin: true,
      external: true,
      ticketingMode: "external",
      externalTicketUrl: " https://typed.example ",
      externalFree: true,
      externalPrice: "25",
    });
    expect(external).toMatchObject({ externalTicketUrl: "https://typed.example", externalFree: true, externalPriceFromCents: null });
    const onSheltuh = eventInputFromForm({ ...form, isAdmin: true });
    expect(onSheltuh).toMatchObject({ ticketingMode: "sheltuh", externalTicketUrl: null, externalFree: false, externalPriceFromCents: null });
  });
});
