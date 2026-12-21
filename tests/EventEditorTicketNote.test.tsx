// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import { ApiError } from "@/lib/api/client";
import type { AdminEventRecord, EventRecord } from "@/lib/api/types";
import { LAST_ENTRY_DATE_MESSAGE, LAST_ENTRY_RANGE_MESSAGE, LAST_ENTRY_TIME_MESSAGE } from "@/lib/last-entry";
import { TICKET_NOTE_NO_LINKS, TICKET_NOTE_TOO_LONG } from "@/lib/ticket-note";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { currentStep, showStep } from "./test-utils/editorSteps";
import { stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";

// The suburb table, stubbed: these tests aren't about the suburb (tests/VenueSuburbField.test.tsx is).
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const updateEventDraft = vi.fn();
const createEventDraft = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    isPayoutsRequiredError: actual.isPayoutsRequiredError,
    isRefundPolicyTightenedError: actual.isRefundPolicyTightenedError,
    publishConflictCode: actual.publishConflictCode,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    createEventDraft: (...args: unknown[]) => createEventDraft(...args),
    publishEvent: vi.fn(),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
  };
});

const adminUpdateEvent = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminListOrganisers: vi.fn(),
  adminCreateOrganiser: vi.fn(),
  adminCreateEvent: vi.fn(),
  adminUpdateEvent: (...args: unknown[]) => adminUpdateEvent(...args),
  adminUploadEventImage: vi.fn(),
  adminDeleteEventImage: vi.fn(),
}));

afterEach(() => {
  cleanup();
  unstubMatchMedia();
});
beforeEach(() => {
  stubMatchMedia();
  updateEventDraft.mockReset();
  createEventDraft.mockReset();
  adminUpdateEvent.mockReset();
});

/** Sat 6 Mar 2027, 8:00 pm to 11:30 pm in Melbourne (AEDT). */
const EVENT: EventRecord = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "neon-static",
  title: "Neon Static",
  description: "Four bands.",
  category: "live-music",
  venueName: "The Tote",
  venueAddress: "71 Johnston St",
  suburb: "Collingwood",
  startsAt: "2027-03-06T09:00:00.000Z",
  endsAt: "2027-03-06T12:30:00.000Z",
  organiserName: "Static Collective",
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  ticketingMode: "sheltuh",
  status: "draft",
  moderationLog: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const NOTE = "Be here. Be now. Phones stay in the pouch.";
const LAST_ENTRY_HINT = "The latest time people can get in. Shown on tickets and the event page.";
const NOTE_HINT = "Only people with tickets see it. For example: Phones stay in the pouch.";

/** The editor on `initial`, or on a new event (null). */
function renderEditor(initial: EventRecord | null = EVENT) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={initial ?? undefined} onSaved={vi.fn()} />
    </FakeAuthProvider>,
  );
  // Neither is drawn in the New event frames: each waits behind its own "+ … (optional)" button until asked for (or
  // there's one already). Open both, as a person adding them does.
  for (const name of ["+ Last entry (optional)", "+ Line on the ticket (optional)"]) {
    const opener = screen.queryByRole("button", { name, hidden: true });
    if (opener) fireEvent.click(opener);
  }
}

/** The zone the Starts legend names ("Melbourne time", or "local time" before the suburb is found). */
function startsZone(): string {
  const legend = screen.getByText(/^Starts \(.+\)$/);
  return /^Starts \((.+)\)$/.exec(legend.textContent ?? "")?.[1] ?? "";
}

const clearButton = () => screen.getByRole("button", { name: "Clear last entry" });

/** window.matchMedia answering "(pointer: fine)" with `fine` (a mouse or trackpad) and nothing else as matching. */
function stubPointer(fine: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query === "(pointer: fine)" && fine,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/** The input now holds a partly typed value the browser can't read (jsdom has no such state): `badInput`, value "". */
function makePartial(input: HTMLInputElement) {
  const validity = input.validity;
  Object.defineProperty(input, "validity", { configurable: true, value: { valid: false, badInput: true, valueMissing: validity.valueMissing } });
  fireEvent.keyUp(input, { key: "2" });
}

/** Fri 5 Mar 2027 8:00 pm to Sun 7 Mar 11:00 pm in Melbourne (AEDT): a festival, over 24 hours. */
const FESTIVAL: EventRecord = { ...EVENT, startsAt: "2027-03-05T09:00:00.000Z", endsAt: "2027-03-07T12:00:00.000Z" };

// By id: found on any step (the other steps' panels are hidden, so a role query wouldn't find them there).
function control(id: "lastEntry" | "ticketNote"): HTMLInputElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLInputElement)) throw new Error(`no #${id}`);
  return element;
}
const type = (id: "lastEntry" | "ticketNote", value: string) => fireEvent.change(control(id), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: /^Save draft/ }));

async function sentInput(): Promise<Record<string, unknown>> {
  await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
  return updateEventDraft.mock.calls[0][1] as Record<string, unknown>;
}

describe("EventEditor — last entry and the ticket's line wait behind their buttons on the steps", () => {
  function renderBare(initial?: EventRecord) {
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={initial} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
  }

  it("a new event shows neither field, only its button; pressing it opens the field, focused, and it stays open once emptied", async () => {
    renderBare();
    expect(document.getElementById("lastEntry")).toBeNull();
    expect(document.getElementById("ticketNote")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Last entry (optional)" }));
    expect(screen.queryByRole("button", { name: "+ Last entry (optional)" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(control("lastEntry")));
    type("lastEntry", "22:00");
    type("lastEntry", "");
    expect(control("lastEntry")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "+ Line on the ticket (optional)", hidden: true }));
    await waitFor(() => expect(document.activeElement).toBe(control("ticketNote")));
    type("ticketNote", "x");
    type("ticketNote", "");
    expect(control("ticketNote")).toBeInTheDocument();
  });

  it("a draft that has them shows both fields straight away", () => {
    renderBare({ ...EVENT, lastEntryAt: "2027-03-06T11:30:00.000Z", ticketNote: NOTE });
    expect(control("lastEntry")).toHaveValue("22:30");
    expect(control("ticketNote")).toHaveValue(NOTE);
    expect(screen.queryByRole("button", { name: "+ Last entry (optional)", hidden: true })).toBeNull();
    expect(screen.queryByRole("button", { name: "+ Line on the ticket (optional)", hidden: true })).toBeNull();
  });
});

describe("EventEditor — last entry", () => {
  it("is an optional time after Ends in Date and time, labelled with the zone as Starts is, with its hint; Clear is there but off while it's empty", () => {
    renderEditor();
    const zone = startsZone();
    expect(zone).toMatch(/time$/);
    expect(screen.getByText(`Ends (${zone})`)).toBeInTheDocument();
    const input = screen.getByLabelText(`Last entry (${zone}, optional)`);
    expect(input).toBe(control("lastEntry"));
    expect(input).toHaveAttribute("type", "time");
    expect(input).toHaveValue("");
    expect(input).toHaveAccessibleDescription(LAST_ENTRY_HINT);
    expect(input).not.toHaveAttribute("aria-invalid");
    const card = screen.getByRole("heading", { name: "Date and time" }).closest("section") as HTMLElement;
    expect(card).toContainElement(input);
    const endTime = document.getElementById("end-time");
    if (!endTime) throw new Error("no end time");
    expect(endTime.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // An event under 24 hours: a time alone, no date.
    expect(document.getElementById("lastEntry-date")).toBeNull();
    expect(within(card).queryByRole("group", { name: /^Last entry/ })).toBeNull();
    // Always there, so nothing shifts when a time is typed; off (aria-disabled, still focusable) while empty.
    const clear = within(card).getByRole("button", { name: "Clear last entry" });
    expect(clear).toHaveAttribute("aria-disabled", "true");
    expect(clear).not.toBeDisabled();
    // A 44px target both ways, its text lined up 12px after the input.
    expect(clear).toHaveClass("min-h-11", "min-w-11", "justify-center", "px-2", "-ml-2");
    type("lastEntry", "22:00");
    expect(clear).not.toHaveAttribute("aria-disabled");
  });

  it("says where it shows by how the event is ticketed: not on tickets for an external event", () => {
    renderEditor({ ...EVENT, ticketTypes: [], ticketingMode: "external", externalTicketUrl: "https://www.humanitix.com/neon-static" });
    expect(control("lastEntry")).toHaveAccessibleDescription("The latest time people can get in. Shown on the event page.");
  });

  it("sends the time with the start's date, and null while blank", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderEditor();
    save();
    expect(await sentInput()).toHaveProperty("lastEntry", null);
    cleanup();
    updateEventDraft.mockReset();
    updateEventDraft.mockResolvedValue(EVENT);

    renderEditor();
    type("lastEntry", "22:30");
    save();
    expect((await sentInput()).lastEntry).toEqual({ date: "2027-03-06", time: "22:30" });
  });

  it("an overnight event's last entry after midnight gets the next day", async () => {
    // 8:00 pm Sat to 3:00 am Sun.
    const overnight: EventRecord = { ...EVENT, endsAt: "2027-03-06T16:00:00.000Z" };
    updateEventDraft.mockResolvedValue(overnight);
    renderEditor(overnight);
    type("lastEntry", "01:00");
    save();
    expect((await sentInput()).lastEntry).toEqual({ date: "2027-03-07", time: "01:00" });
  });

  it("shows the saved one in the event's zone; on touch, Clear empties it, leaves focus on itself (no picker reopening) and sends null", async () => {
    // 10:30 pm AEDT.
    const saved: EventRecord = { ...EVENT, lastEntryAt: "2027-03-06T11:30:00.000Z" };
    updateEventDraft.mockResolvedValue(EVENT);
    stubPointer(false);
    renderEditor(saved);
    expect(control("lastEntry")).toHaveValue("22:30");
    const clear = clearButton();
    expect(clear).toHaveTextContent(/^Clear$/);
    expect(clear).not.toHaveAttribute("aria-disabled");
    clear.focus();
    fireEvent.click(clear);
    expect(control("lastEntry")).toHaveValue("");
    // Still there (off now), with focus on it: focusing a time input on a phone opens its picker again.
    expect(clearButton()).toBe(clear);
    expect(clear).toHaveFocus();
    expect(clear).toHaveAttribute("aria-disabled", "true");
    // Off, it does nothing.
    fireEvent.click(clear);
    expect(clear).toHaveFocus();
    save();
    expect(await sentInput()).toHaveProperty("lastEntry", null);
  });

  it("with a mouse or trackpad, Clear puts focus back on the input to type another", () => {
    stubPointer(true);
    renderEditor({ ...EVENT, lastEntryAt: "2027-03-06T11:30:00.000Z" });
    fireEvent.click(clearButton());
    expect(control("lastEntry")).toHaveValue("");
    expect(control("lastEntry")).toHaveFocus();
  });

  it("a partly typed time is never dropped: Save says to finish or clear it, focused, and sends nothing; Clear stays on for it", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderEditor();
    const input = control("lastEntry");
    makePartial(input);
    expect(input).toHaveValue("");
    // Clear is on while the input holds part of a time.
    expect(clearButton()).not.toHaveAttribute("aria-disabled");
    showStep(3);
    save();
    await waitFor(() => expect(input).toHaveFocus());
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(currentStep()).toBe(1);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(`${LAST_ENTRY_HINT} ${LAST_ENTRY_TIME_MESSAGE}`);
    expect(screen.getByRole("button", { name: `Last entry: ${LAST_ENTRY_TIME_MESSAGE}` })).toBeInTheDocument();
    expect(clearButton()).not.toHaveAttribute("aria-disabled");
    // Clear empties it (and its error); the next save sends none.
    Reflect.deleteProperty(input, "validity");
    fireEvent.click(clearButton());
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(clearButton()).toHaveAttribute("aria-disabled", "true");
    save();
    expect(await sentInput()).toHaveProperty("lastEntry", null);
  });

  it("a Perth event's saved last entry and line show as saved (Perth's clock)", () => {
    // 8:00 pm to 11:30 pm AWST; last entry 10:30 pm AWST.
    renderEditor({
      ...EVENT,
      state: "WA",
      timeZone: "Australia/Perth",
      startsAt: "2027-03-06T12:00:00.000Z",
      endsAt: "2027-03-06T15:30:00.000Z",
      lastEntryAt: "2027-03-06T14:30:00.000Z",
      ticketNote: NOTE,
    });
    expect(document.getElementById("start-time")).toHaveValue("20:00");
    expect(control("lastEntry")).toHaveValue("22:30");
    expect(control("ticketNote")).toHaveValue(NOTE);
  });

  it("refuses one outside the start and end before sending: by the field, focused on step 1, in the summary", async () => {
    renderEditor();
    // 7 pm comes round next at 7 pm Sunday, after the end.
    type("lastEntry", "19:00");
    showStep(3);
    save();
    await waitFor(() => expect(control("lastEntry")).toHaveFocus());
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(currentStep()).toBe(1);
    expect(control("lastEntry")).toHaveAttribute("aria-invalid", "true");
    expect(control("lastEntry")).toHaveAccessibleDescription(`${LAST_ENTRY_HINT} ${LAST_ENTRY_RANGE_MESSAGE}`);
    expect(screen.getByRole("button", { name: `Last entry: ${LAST_ENTRY_RANGE_MESSAGE}` })).toBeInTheDocument();
    // Typing clears it.
    type("lastEntry", "21:00");
    expect(control("lastEntry")).not.toHaveAttribute("aria-invalid");
  });

  it("shows the API's fieldErrors.lastEntry by the field, focused on step 1", async () => {
    const message = "Enter a real time: this one is skipped when daylight saving starts.";
    updateEventDraft.mockRejectedValue(new ApiError(400, "Validation failed", { lastEntry: message }));
    renderEditor();
    type("lastEntry", "22:00");
    showStep(3);
    save();
    await waitFor(() => expect(control("lastEntry")).toHaveFocus());
    expect(currentStep()).toBe(1);
    expect(control("lastEntry")).toHaveAccessibleDescription(`${LAST_ENTRY_HINT} ${message}`);
    expect(screen.getByText(message, { selector: "#lastEntry-error" })).toBeInTheDocument();
  });
});

describe("EventEditor — last entry for an event of 24 hours or more", () => {
  const dateInput = () => {
    const element = document.getElementById("lastEntry-date");
    if (!(element instanceof HTMLInputElement)) throw new Error("no #lastEntry-date");
    return element;
  };

  it("asks for the date too, as a group named like Starts; a saved Sunday 9 pm stays on Sunday when saved again", async () => {
    // Sun 7 Mar, 9:00 pm AEDT.
    updateEventDraft.mockResolvedValue(FESTIVAL);
    renderEditor({ ...FESTIVAL, lastEntryAt: "2027-03-07T10:00:00.000Z" });
    const group = screen.getByRole("group", { name: `Last entry (${startsZone()}, optional)` });
    const date = within(group).getByLabelText("Last entry date");
    const time = within(group).getByLabelText("Last entry time");
    expect(date).toBe(dateInput());
    expect(time).toBe(control("lastEntry"));
    expect(date).toHaveAttribute("type", "date");
    expect(date).toHaveValue("2027-03-07");
    // Between the start's date and the end's.
    expect(date).toHaveAttribute("min", "2027-03-05");
    expect(date).toHaveAttribute("max", "2027-03-07");
    expect(time).toHaveValue("21:00");
    expect(date).toHaveAccessibleDescription(LAST_ENTRY_HINT);
    expect(time).toHaveAccessibleDescription(LAST_ENTRY_HINT);
    expect(date.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    save();
    expect((await sentInput()).lastEntry).toEqual({ date: "2027-03-07", time: "21:00" });
  });

  it("a first time starts on the day a time alone would give, and the date can be changed", async () => {
    updateEventDraft.mockResolvedValue(FESTIVAL);
    renderEditor(FESTIVAL);
    expect(dateInput()).toHaveValue("");
    type("lastEntry", "21:00");
    expect(dateInput()).toHaveValue("2027-03-05");
    fireEvent.change(dateInput(), { target: { value: "2027-03-06" } });
    save();
    expect((await sentInput()).lastEntry).toEqual({ date: "2027-03-06", time: "21:00" });
  });

  it("an event made 24 hours or more keeps its last entry's day, so nothing moves", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderEditor({ ...EVENT, lastEntryAt: "2027-03-06T11:30:00.000Z" });
    expect(document.getElementById("lastEntry-date")).toBeNull();
    fireEvent.change(screen.getByLabelText("Ends · date"), { target: { value: "2027-03-08" } });
    expect(dateInput()).toHaveValue("2027-03-06");
    expect(control("lastEntry")).toHaveValue("22:30");
    expect(control("lastEntry")).toHaveAccessibleName("Last entry time");
    save();
    expect((await sentInput()).lastEntry).toEqual({ date: "2027-03-06", time: "22:30" });
  });

  it("a time with no date isn't sent: Save says so by the date, focused", async () => {
    renderEditor({ ...FESTIVAL, lastEntryAt: "2027-03-07T10:00:00.000Z" });
    fireEvent.change(dateInput(), { target: { value: "" } });
    showStep(3);
    save();
    await waitFor(() => expect(dateInput()).toHaveFocus());
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(currentStep()).toBe(1);
    expect(dateInput()).toHaveAttribute("aria-invalid", "true");
    expect(dateInput()).toHaveAccessibleDescription(`${LAST_ENTRY_HINT} ${LAST_ENTRY_DATE_MESSAGE}`);
    expect(control("lastEntry")).toHaveAccessibleDescription(`${LAST_ENTRY_HINT} ${LAST_ENTRY_DATE_MESSAGE}`);
  });

  it("with a mouse, Clear empties both and focuses the date", () => {
    stubPointer(true);
    renderEditor({ ...FESTIVAL, lastEntryAt: "2027-03-07T10:00:00.000Z" });
    fireEvent.click(clearButton());
    expect(dateInput()).toHaveValue("");
    expect(control("lastEntry")).toHaveValue("");
    expect(dateInput()).toHaveFocus();
    expect(clearButton()).toHaveAttribute("aria-disabled", "true");
  });
});

describe("EventEditor — last entry and a change of zone", () => {
  function typeSuburb(value: string) {
    const suburb = document.getElementById("suburb");
    if (!suburb) throw new Error("no #suburb");
    fireEvent.focus(suburb);
    fireEvent.change(suburb, { target: { value } });
  }
  const note = () => document.querySelector("[data-zone-note]");

  it("a new event with only last entry typed: the note says its time is now in the new zone", async () => {
    renderEditor(null);
    typeSuburb("Collingwood");
    await waitFor(() => expect(screen.getByText("Starts (Melbourne time)")).toBeInTheDocument());
    typeSuburb("Perth");
    await waitFor(() => expect(screen.getByText("Starts (Perth time)")).toBeInTheDocument());
    // No times typed yet: nothing moved.
    expect(note()).toBeEmptyDOMElement();
    type("lastEntry", "22:00");
    expect(screen.getByLabelText("Last entry (Perth time, optional)")).toBe(control("lastEntry"));
    typeSuburb("Collingwood");
    await waitFor(() => expect(note()).toHaveTextContent("Times are now Melbourne time (were Perth time)."));
  });
});

describe("EventEditor — the line on the ticket", () => {
  it("is an optional text field in its own card, On the ticket, on the Tickets step, with its hint and no native maxlength", () => {
    renderEditor();
    showStep(2);
    const card = screen.getByRole("heading", { level: 3, name: "On the ticket" }).closest("section") as HTMLElement;
    const input = within(card).getByRole("textbox", { name: "Line on the ticket (optional)" });
    expect(input).toBe(control("ticketNote"));
    expect(input).toHaveValue("");
    expect(input).toHaveAccessibleDescription(NOTE_HINT);
    // The hint carries the example: no placeholder (it would vanish as they type, and reads as a value).
    expect(input).not.toHaveAttribute("placeholder");
    // No native maxlength (it counts UTF-16 units, not the code points the limit is in): checked on save.
    expect(input).not.toHaveAttribute("maxlength");
    // Not in the frames' Tickets step: kept after its cards (Ticket types, Booking fee, Seating and refunds).
    const refunds = screen.getByRole("group", { name: "Refunds" });
    expect(refunds.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("counts the characters as the limit does (cleaned, by code point), read out only near the limit", () => {
    renderEditor();
    showStep(2);
    const counter = document.querySelector<HTMLElement>("[data-ticket-note-count]");
    if (!counter) throw new Error("no counter");
    const live = counter.parentElement?.nextElementSibling;
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveClass("sr-only");
    // Shown as n/60, said as "n of 60 characters" when read; not part of the field's description.
    expect(within(counter).getByText("0/60")).toHaveAttribute("aria-hidden", "true");
    expect(counter).toHaveTextContent("0/600 of 60 characters");
    expect(counter).toHaveClass("text-muted");
    expect(control("ticketNote")).toHaveAccessibleDescription(NOTE_HINT);
    expect(live).toBeEmptyDOMElement();

    // Cleaned first: the spaces round it and doubled inside don't count; an emoji is one.
    type("ticketNote", "  Be here.   Be now. 🎟 ");
    expect(within(counter).getByText("18/60")).toBeInTheDocument();
    expect(live).toBeEmptyDOMElement();
    // 11 left: still quiet. From 10 left, said politely.
    type("ticketNote", "a".repeat(49));
    expect(live).toBeEmptyDOMElement();
    type("ticketNote", "a".repeat(50));
    expect(live).toHaveTextContent(/^10 characters left$/);
    type("ticketNote", "a".repeat(59));
    expect(live).toHaveTextContent(/^1 character left$/);
    type("ticketNote", "a".repeat(60));
    expect(live).toHaveTextContent(/^0 characters left$/);
    expect(counter).toHaveClass("text-muted");
    type("ticketNote", "a".repeat(62));
    expect(within(counter).getByText("62/60")).toBeInTheDocument();
    expect(live).toHaveTextContent(/^2 characters too many$/);
    expect(counter).toHaveClass("text-danger");
  });

  it("sends it cleaned, and null once cleared", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderEditor({ ...EVENT, ticketNote: "Old line" });
    expect(control("ticketNote")).toHaveValue("Old line");
    type("ticketNote", "  Be here.   Be now.\n");
    save();
    expect(await sentInput()).toMatchObject({ ticketNote: "Be here. Be now." });
    cleanup();
    updateEventDraft.mockReset();
    updateEventDraft.mockResolvedValue(EVENT);

    renderEditor({ ...EVENT, ticketNote: "Old line" });
    type("ticketNote", "   ");
    save();
    expect(await sentInput()).toHaveProperty("ticketNote", null);
  });

  it("takes 60 characters with an emoji (61 UTF-16 units), and refuses 61 by the field, focused on step 2", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderEditor();
    const sixty = `${"a".repeat(59)}🎟`;
    type("ticketNote", sixty);
    save();
    expect((await sentInput()).ticketNote).toBe(sixty);
    cleanup();
    updateEventDraft.mockReset();

    renderEditor();
    type("ticketNote", "a".repeat(61));
    save();
    await waitFor(() => expect(control("ticketNote")).toHaveFocus());
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(currentStep()).toBe(2);
    expect(control("ticketNote")).toHaveAttribute("aria-invalid", "true");
    expect(control("ticketNote")).toHaveAccessibleDescription(`${NOTE_HINT} ${TICKET_NOTE_TOO_LONG}`);
    expect(screen.getByRole("button", { name: `Line on the ticket: ${TICKET_NOTE_TOO_LONG}` })).toBeInTheDocument();
  });

  it("shows the API's fieldErrors.ticketNote by the field, focused on step 2 from Publish", async () => {
    updateEventDraft.mockRejectedValue(new ApiError(400, "Validation failed", { ticketNote: TICKET_NOTE_NO_LINKS }));
    renderEditor();
    type("ticketNote", "Phones in the pouch");
    showStep(3);
    save();
    await waitFor(() => expect(control("ticketNote")).toHaveFocus());
    expect(currentStep()).toBe(2);
    expect(control("ticketNote")).toHaveAccessibleDescription(`${NOTE_HINT} ${TICKET_NOTE_NO_LINKS}`);
    expect(screen.getByText(TICKET_NOTE_NO_LINKS, { selector: "#ticketNote-error" })).toBeInTheDocument();
    // Editing clears it.
    type("ticketNote", "Phones in the pouch, please");
    expect(screen.queryByText(TICKET_NOTE_NO_LINKS, { selector: "#ticketNote-error" })).toBeNull();
  });

  it("a last entry error is focused before a line error (step 1 comes first)", async () => {
    renderEditor();
    type("lastEntry", "19:00");
    type("ticketNote", "a".repeat(61));
    save();
    await waitFor(() => expect(control("lastEntry")).toHaveFocus());
    expect(currentStep()).toBe(1);
    expect(screen.getByRole("status")).toHaveTextContent("Not saved: 2 fields need fixing. The first one is focused.");
  });
});

describe("EventEditor (admin) — an external event", () => {
  const EXTERNAL: AdminEventRecord = {
    ...EVENT,
    ticketTypes: [],
    ticketingMode: "external",
    externalTicketUrl: "https://www.humanitix.com/neon-static",
    externalFree: true,
    externalProvider: "Humanitix",
    status: "published",
    ticketingLocked: true,
    updatedAt: "2026-10-20T01:02:03.456Z",
    organiserPlatformManaged: false,
    curation: { boost: 1, excluded: false },
    lastEntryAt: "2027-03-06T11:30:00.000Z",
  };

  it("has no line on the ticket (none is sent, so the stored one is kept), but keeps last entry", async () => {
    adminUpdateEvent.mockResolvedValue(EXTERNAL);
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "admin@sheltuh.example", isAdmin: true })}>
        <EventEditor mode="admin" getToken={vi.fn().mockResolvedValue("token")} initial={EXTERNAL} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
    expect(document.getElementById("ticketNote")).toBeNull();
    expect(screen.queryByRole("heading", { name: "On the ticket" })).toBeNull();
    expect(control("lastEntry")).toHaveValue("22:30");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(adminUpdateEvent).toHaveBeenCalledTimes(1));
    const input = adminUpdateEvent.mock.calls[0][1] as Record<string, unknown>;
    expect(input).not.toHaveProperty("ticketNote");
    expect(input.lastEntry).toEqual({ date: "2027-03-06", time: "22:30" });
  });
});
