// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import { ApiError } from "@/lib/api/client";
import type { EventRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { callsTokenFirst, fakeAuthValue, FakeAuthProvider, switchableSession } from "./test-utils/fakeAuth";
import { showStep } from "./test-utils/editorSteps";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";
import { LISTING_READY } from "./test-utils/listingReady";

// The suburb table, stubbed: these tests aren't about the suburb (tests/VenueSuburbField.test.tsx is).
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
// The venue's "Check the pin" map, for the events with a pin (they can be published).
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const updateEventDraft = vi.fn();
const createEventDraft = vi.fn();
const publishEvent = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => ({
  // The real check (it only reads the error): the editor tells a payouts refusal apart with it.
  isPayoutsRequiredError: (await importOriginal<typeof import("@/lib/api/events")>()).isPayoutsRequiredError,
  isRefundPolicyTightenedError: (await importOriginal<typeof import("@/lib/api/events")>()).isRefundPolicyTightenedError,
  publishConflictCode: (await importOriginal<typeof import("@/lib/api/events")>()).publishConflictCode,
  updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
  createEventDraft: (...args: unknown[]) => createEventDraft(...args),
  publishEvent: (...args: unknown[]) => publishEvent(...args),
  // Passed to the photo step on every save; never called here (no photo change).
  uploadEventImage: vi.fn(),
  deleteEventImage: vi.fn(),
}));

afterEach(() => {
  cleanup();
  unstubMatchMedia();
});
beforeEach(() => {
  stubMatchMedia();
  updateEventDraft.mockReset();
  createEventDraft.mockReset();
  publishEvent.mockReset();
});

const BASE_EVENT: EventRecord = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "test-event",
  title: "Test Event",
  // What an organiser's publish needs (lib/listing-requirements.ts), About (the description) included.
  ...LISTING_READY,
  category: "live-music",
  venueName: "The Venue",
  venueAddress: "1 Test St",
  suburb: "Fitzroy",
  // 2026-09-25T10:00:00Z = 8:00pm AEST on the same UTC date.
  startsAt: "2026-09-25T10:00:00.000Z",
  endsAt: "2026-09-25T13:00:00.000Z",
  organiserName: "Test Org",
  ticketTypes: [
    { id: "new-1", name: "General Admission", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 50 },
  ],
  status: "draft",
  moderationLog: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** BASE_EVENT with its venue's pin confirmed: publishing needs it (`location_required` otherwise). */
const PINNED_EVENT: EventRecord = { ...BASE_EVENT, location: CONFIRMED_PIN_LOCATION };

function renderEditor(overrides: Partial<EventRecord> = {}, onSaved = vi.fn()) {
  const getToken = vi.fn().mockResolvedValue("token");
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor getToken={getToken} initial={{ ...BASE_EVENT, ...overrides }} onSaved={onSaved} />
    </FakeAuthProvider>,
  );
  return { onSaved };
}

describe("EventEditor — ticket id collisions after reopening a draft", () => {
  it("gives a newly added ticket a fresh id, distinct from an existing 'new-1' loaded from the draft, and saves", async () => {
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT });
    renderEditor();

    showStep(2);
    fireEvent.click(screen.getByRole("button", { name: "Add ticket type" }));

    const nameInputs = screen.getAllByLabelText("Name");
    expect(nameInputs).toHaveLength(2);
    fireEvent.change(nameInputs[1], { target: { value: "VIP" } });

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    const ids: string[] = input.ticketTypes.map((t: { id: string }) => t.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2); // no collision
    expect(ids).toContain("new-1"); // the existing ticket's id is preserved
    expect(ids.find((id) => id !== "new-1")).not.toBe("new-1");
  });

  // A new ticket type takes the event's Booking fee choice (the card applies to every ticket), not a fixed
  // "organiser pays".
  it("gives a new ticket type the event's booking fee choice", async () => {
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT });
    renderEditor();

    showStep(2);
    fireEvent.click(screen.getByRole("button", { name: "Add ticket type" }));
    // The event has one choice, so no ticket has its own.
    expect(screen.queryByLabelText("Who pays the booking fee?")).toBeNull();
    fireEvent.change(screen.getAllByLabelText("Name")[1], { target: { value: "VIP" } });

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    expect(input.ticketTypes.map((t: { feePolicy: string }) => t.feePolicy)).toEqual(["buyer-pays", "buyer-pays"]);
  });

  // Owner's decision: the organiser absorbs the booking fee on a new event until they choose otherwise.
  it("starts a new event on I absorb it, for its first ticket and one added after", () => {
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
    showStep(2);
    expect(screen.getByRole("radio", { name: "I absorb it" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Buyer pays" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Add ticket type" }));
    for (const price of screen.getAllByLabelText("Price (A$)")) fireEvent.change(price, { target: { value: "25" } });
    // A$25, less 6% + A$0.50.
    expect([...document.querySelectorAll("[data-ticket-fee-line]")].map((line) => line.textContent)).toEqual([
      "Buyer pays A$25. You get A$23.",
      "Buyer pays A$25. You get A$23.",
    ]);
    expect(screen.getByRole("radio", { name: "I absorb it" })).toBeChecked();
  });
});

describe("EventEditor — Melbourne-local date/time inputs, independent of the browser's own timezone", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it("renders start/end inputs in Melbourne time when the runtime's local timezone is UTC", async () => {
    process.env.TZ = "UTC";
    renderEditor();
    expect(screen.getByLabelText("Starts · date")).toHaveValue("2026-09-25");
    expect(screen.getByLabelText("Start time")).toHaveValue("20:00");
  });

  it("renders start/end inputs in Melbourne time when the runtime's local timezone is a non-Melbourne zone (America/New_York)", async () => {
    process.env.TZ = "America/New_York";
    renderEditor();
    expect(screen.getByLabelText("Starts · date")).toHaveValue("2026-09-25");
    expect(screen.getByLabelText("Start time")).toHaveValue("20:00");
  });

  it("saves an unmodified event with the same Melbourne date/time it was loaded with, regardless of the runtime timezone", async () => {
    process.env.TZ = "America/New_York";
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT });
    renderEditor();

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    expect(input.start).toEqual({ date: "2026-09-25", time: "20:00" });
    expect(input.end).toEqual({ date: "2026-09-25", time: "23:00" });
  });
});

describe("EventEditor — an event outside Victoria: inputs in its own zone (owner plan S5)", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it("fills a Perth event's date and time in Perth time, says so in the legends, and saves the same wall-clock times with its place", async () => {
    process.env.TZ = "America/New_York";
    // 10:00Z is 6:00 pm AWST, 13:00Z 9:00 pm AWST (8:00 pm and 11:00 pm in Melbourne).
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT, suburb: "Perth", state: "WA", timeZone: "Australia/Perth" });
    renderEditor({ suburb: "Perth", state: "WA", timeZone: "Australia/Perth" });
    expect(screen.getByLabelText("Starts · date")).toHaveValue("2026-09-25");
    expect(screen.getByLabelText("Start time")).toHaveValue("18:00");
    expect(screen.getByLabelText("End time")).toHaveValue("21:00");
    expect(screen.getByText("Starts (Perth time)")).toBeInTheDocument();
    expect(screen.getByText("Ends (Perth time)")).toBeInTheDocument();
    expect(screen.queryByText(/Melbourne time/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    // Sent with its place (owner plan S8), read in that zone by the API: the event doesn't move.
    expect(input.start).toEqual({ date: "2026-09-25", time: "18:00" });
    expect(input.end).toEqual({ date: "2026-09-25", time: "21:00" });
    expect(input).toMatchObject({ suburb: "Perth", state: "WA", timeZone: "Australia/Perth" });
  });

  it("a late Perth start is on Perth's date (11:30 pm Thursday, though Friday in Melbourne)", () => {
    renderEditor({ state: "WA", timeZone: "Australia/Perth", startsAt: "2026-09-24T15:30:00.000Z" });
    expect(screen.getByLabelText("Starts · date")).toHaveValue("2026-09-24");
    expect(screen.getByLabelText("Start time")).toHaveValue("23:30");
  });

  it("an ACT event's legends say Canberra time; a Victorian one's still say Melbourne time", () => {
    renderEditor({ suburb: "Braddon", state: "ACT", timeZone: "Australia/Sydney" });
    expect(screen.getByText("Starts (Canberra time)")).toBeInTheDocument();
    cleanup();
    renderEditor({ state: "VIC", timeZone: "Australia/Melbourne" });
    expect(screen.getByText("Starts (Melbourne time)")).toBeInTheDocument();
    expect(screen.getByText("Ends (Melbourne time)")).toBeInTheDocument();
  });
});

describe("EventEditor — session-expiry recovery preserves the form", () => {
  it("keeps every typed field after an expired-session save, and succeeds once signed back in as the same account", async () => {
    const sessionError = new SessionExpiredError();
    updateEventDraft.mockRejectedValueOnce(sessionError).mockResolvedValueOnce({ ...BASE_EVENT, title: "Updated title" });
    const signIn = vi.fn().mockResolvedValue(undefined);
    const onSaved = vi.fn();

    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com", signIn })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={BASE_EVENT} onSaved={onSaved} />
      </FakeAuthProvider>,
    );

    // Change a field so we can prove it survives the expiry + recovery round-trip.
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Updated title" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(sessionError.message));
    // The field edited above is still there — the expired save never cleared it.
    expect(screen.getByLabelText("Event name")).toHaveValue("Updated title");

    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter2" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(signIn).toHaveBeenCalledWith("owner@example.com", "hunter2", undefined));
    // Recovery never navigated away — the field is still there after sign-in.
    expect(screen.getByLabelText("Event name")).toHaveValue("Updated title");
    // Said politely, with focus on the button to try again (the sign-in form has gone).
    expect(screen.getByRole("status")).toHaveTextContent("Signed in again. Your changes are still here — save when you’re ready.");
    expect(screen.getByRole("button", { name: "Save draft" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(updateEventDraft).toHaveBeenCalledTimes(2);
  });
});

describe("EventEditor — never saves as another account", () => {
  it("someone else signed in by now (another tab): opens the recovery, locked to the draft's owner, and saves nothing", async () => {
    const auth = (overrides: Parameters<typeof fakeAuthValue>[0]) => fakeAuthValue({ getAccessToken: vi.fn().mockResolvedValue("t"), ...overrides });
    const getToken = vi.fn().mockResolvedValue("token");
    const view = render(
      <FakeAuthProvider value={auth({ userId: "user-owner", email: "owner@example.com" })}>
        <EventEditor getToken={getToken} initial={BASE_EVENT} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Updated title" } });
    view.rerender(
      <FakeAuthProvider value={auth({ userId: "user-other", email: "other@example.com" })}>
        <EventEditor getToken={getToken} initial={BASE_EVENT} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(new SessionExpiredError().message));
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Email")).toHaveValue("owner@example.com");
    expect(screen.getByText(/^You're signed in as a different account/)).toBeInTheDocument();
    expect(screen.getByLabelText("Event name")).toHaveValue("Updated title");
  });
});

/** The Publish step's Publish…, then the question's Publish now. */
function publish() {
  showStep(3);
  fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
  fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
}

describe("EventEditor — publishing", () => {
  it("saves unsaved edits first, so what goes live is what's on screen", async () => {
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT, title: "Edited title" });
    publishEvent.mockResolvedValue({ ...BASE_EVENT, title: "Edited title", status: "published" });
    const { onSaved } = renderEditor({ location: CONFIRMED_PIN_LOCATION });

    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Edited title" } });
    publish();

    await waitFor(() => expect(publishEvent).toHaveBeenCalledTimes(1));
    expect(updateEventDraft).toHaveBeenCalledTimes(1);
    expect(updateEventDraft.mock.calls[0][1].title).toBe("Edited title");
    expect(updateEventDraft.mock.invocationCallOrder[0]).toBeLessThan(publishEvent.mock.invocationCallOrder[0]);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ status: "published" }));
  });

  it("publishes nothing while the form has errors (the question closes, the field is focused)", async () => {
    renderEditor({ location: CONFIRMED_PIN_LOCATION });
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "" } });
    publish();

    await waitFor(() => expect(screen.getByText("Enter an event title.")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByLabelText("Event name")).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("won't save a paid ticket under A$1.00", async () => {
    renderEditor();
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "0.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    // By the field (the error summary at the top lists it too), on the Tickets step, which the save showed.
    await waitFor(() => expect(document.getElementById("ticket-0-price-error")).toHaveTextContent(/at least A\$1/));
    // Focus moves in the effect after that render, so wait for it as the publish test above does.
    await waitFor(() => expect(screen.getByLabelText("Price (A$)")).toHaveFocus());
    expect(updateEventDraft).not.toHaveBeenCalled();
  });
});

const OWNER = { userId: "user-owner", email: "owner@example.com" };
const OTHER = { userId: "user-other", email: "other@example.com" };

/** Fills a new event's required fields (its default ticket is a free one, already valid once named). */
function fillNewEvent() {
  fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Night Market" } });
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Stalls and music." } });
  fireEvent.change(screen.getByLabelText("Venue name"), { target: { value: "The Venue" } });
  fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Test St" } });
  fireEvent.change(screen.getByLabelText("Suburb"), { target: { value: "Fitzroy" } });
  fireEvent.change(screen.getByLabelText("Starts · date"), { target: { value: "2027-03-06" } });
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "20:00" } });
  fireEvent.change(screen.getByLabelText("Ends · date"), { target: { value: "2027-03-06" } });
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "23:30" } });
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "General Admission" } });
}

/** The editor (an existing draft, or a new event) as OWNER; `become` changes who React says is signed in. */
function renderAs(initial: EventRecord | undefined, session = switchableSession(OWNER), onSaved = vi.fn()) {
  const tree = (account: typeof OWNER) => (
    <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...account, ...session.auth })}>
      <EventEditor getToken={vi.fn().mockResolvedValue("page-token")} initial={initial} onSaved={onSaved} />
    </FakeAuthProvider>
  );
  const view = render(tree(OWNER));
  return { onSaved, become: (account: typeof OWNER) => view.rerender(tree(account)) };
}

async function expectRecoveryForOwner() {
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(new SessionExpiredError().message));
  expect(screen.getByLabelText("Email")).toHaveValue("owner@example.com");
}

describe("EventEditor — the other-account check on every action", () => {
  it("Publish: someone else signed in by now: nothing is saved or published", async () => {
    const { become } = renderAs(PINNED_EVENT);
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Edited title" } });
    become(OTHER);
    publish();
    await expectRecoveryForOwner();
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(publishEvent).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Event name")).toHaveValue("Edited title");
  });

  it("a new event: someone else signed in by now: it isn't created", async () => {
    const { become } = renderAs(undefined);
    fillNewEvent();
    become(OTHER);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await expectRecoveryForOwner();
    expect(createEventDraft).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Event name")).toHaveValue("Night Market");
  });
});

describe("EventEditor — an account change mid-save (after the check, before the request) is refused", () => {
  it("Save draft: the request's token is the owner's or none", async () => {
    const session = switchableSession(OWNER);
    updateEventDraft.mockImplementation(callsTokenFirst(BASE_EVENT));
    const { onSaved } = renderAs(BASE_EVENT, session);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    // The check has passed (React still says OWNER); another tab signs in as OTHER before the request.
    session.become(OTHER);
    await expectRecoveryForOwner();
    expect(session.auth.getAccessTokenFor).toHaveBeenCalledWith(OWNER);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("Publish: changed after the save, before the publish: never published as them", async () => {
    const session = switchableSession(OWNER);
    updateEventDraft.mockImplementation(async (...args: unknown[]) => {
      const saved = await callsTokenFirst(BASE_EVENT)(...args);
      session.become(OTHER);
      return saved;
    });
    publishEvent.mockImplementation(callsTokenFirst({ ...BASE_EVENT, status: "published" }));
    const { onSaved } = renderAs(PINNED_EVENT, session);
    publish();
    await expectRecoveryForOwner();
    expect(publishEvent).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalledWith(expect.objectContaining({ status: "published" }));
  });

  it("a new event: never created as them", async () => {
    const session = switchableSession(OWNER);
    createEventDraft.mockImplementation(callsTokenFirst({ ...BASE_EVENT, eventId: "evt-new" }));
    renderAs(undefined, session);
    fillNewEvent();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    session.become(OTHER);
    await expectRecoveryForOwner();
    expect(screen.getByLabelText("Event name")).toHaveValue("Night Market");
  });

  it("with no change, the save goes through with the owner's token", async () => {
    const session = switchableSession(OWNER);
    updateEventDraft.mockImplementation(callsTokenFirst(BASE_EVENT));
    const { onSaved } = renderAs(BASE_EVENT, session);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    await expect(updateEventDraft.mock.calls[0][2]()).resolves.toBe("user-owner-token");
  });
});

describe("EventEditor — what each ticket costs the buyer and brings the organiser", () => {
  const ticket = (id: string, priceCents: number, feePolicy: "buyer-pays" | "organiser-absorbs") => ({
    id,
    name: id,
    priceCents,
    quantityAvailable: 10,
    feePolicy,
  });
  const line = (index: number) => document.getElementById(`ticket-${index}-fee-line`);

  it("one line a ticket, for the choice made; the fee itself is explained once, in the Booking fee card", () => {
    renderEditor({ ticketTypes: [ticket("GA", 3000, "buyer-pays"), ticket("Free", 0, "buyer-pays")] });
    showStep(2);
    // A$30 ticket: fee 6% + A$0.50 = A$2.30.
    expect(line(0)).toHaveTextContent("Buyer pays A$32.30. You get A$30.");
    expect(line(1)).toHaveTextContent("No booking fee.");
    expect(screen.getAllByText(/6%/)).toHaveLength(1);
    fireEvent.click(screen.getByRole("radio", { name: "I absorb it" }));
    expect(line(0)).toHaveTextContent("Buyer pays A$30. You get A$27.70.");
  });

  it("describes the ticket's own choice, where tickets differ", () => {
    renderEditor({ ticketTypes: [ticket("Early", 2000, "organiser-absorbs"), ticket("GA", 3000, "buyer-pays")] });
    const selects = screen.getAllByLabelText("Who pays the booking fee?");
    expect(selects[0]).toHaveAccessibleDescription("Buyer pays A$20. You get A$18.30.");
    expect(selects[1]).toHaveAccessibleDescription("Buyer pays A$32.30. You get A$30.");
  });
});

describe("EventEditor — sequential release (opens when the ticket above sells out)", () => {
  const TIER = (id: string, name: string, extra: Partial<EventRecord["ticketTypes"][number]> = {}) => ({
    id,
    name,
    priceCents: 2000,
    feePolicy: "buyer-pays" as const,
    quantityAvailable: 50,
    ...extra,
  });
  const LABEL = "Opens when the ticket above sells out";

  it("is offered on the second general admission ticket on, not the first or a seated one", () => {
    renderEditor({ ticketTypes: [TIER("a", "First"), TIER("b", "Second"), TIER("c", "Seats", { seated: true })] });
    expect(screen.getAllByLabelText(LABEL)).toHaveLength(1);
  });

  it("a ticket added after another starts locked (ticked); the organiser can untick it", () => {
    renderEditor({ ticketTypes: [TIER("a", "First")] });
    showStep(2);
    expect(screen.queryByLabelText(LABEL)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add ticket type" }));
    const box = screen.getByLabelText(LABEL);
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(box).not.toBeChecked();
  });

  it("always sends explicit booleans, and never the read-only opensAfter", async () => {
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT });
    renderEditor({
      ticketTypes: [
        TIER("a", "First"),
        TIER("b", "Second", { opensAfterPrevious: true, opensAfter: { ticketTypeId: "a", name: "First" } }),
        TIER("c", "Third"),
      ],
    });
    const [second, third] = screen.getAllByLabelText(LABEL);
    expect(second).toBeChecked();
    expect(third).not.toBeChecked();
    fireEvent.click(third);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    expect(input.ticketTypes.map((t: { opensAfterPrevious: boolean }) => t.opensAfterPrevious)).toEqual([false, true, true]);
    for (const t of input.ticketTypes) expect(t).not.toHaveProperty("opensAfter");
  });

  it("unticking sends false (an absent value would keep the stored one)", async () => {
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT });
    renderEditor({ ticketTypes: [TIER("a", "First"), TIER("b", "Second", { opensAfterPrevious: true })] });
    fireEvent.click(screen.getByLabelText(LABEL));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1].ticketTypes[1].opensAfterPrevious).toBe(false);
  });

  it("removing the first ticket clears the flag of the one that becomes first", async () => {
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT });
    renderEditor({ ticketTypes: [TIER("a", "First"), TIER("b", "Second", { opensAfterPrevious: true })] });
    showStep(2);
    // A saved ticket type is a summary row: Edit opens its fields.
    fireEvent.click(screen.getByRole("button", { name: "Edit First" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove this ticket type" })[0]);
    expect(screen.queryByLabelText(LABEL)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const tickets = updateEventDraft.mock.calls[0][1].ticketTypes;
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({ id: "b", opensAfterPrevious: false });
  });

  it("announces the API's refusal by the tick box", async () => {
    updateEventDraft.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", {
        "ticketTypes[1].opensAfterPrevious": "A seated ticket can't wait for another.",
      }),
    );
    renderEditor({ ticketTypes: [TIER("a", "First"), TIER("b", "Second", { opensAfterPrevious: true })] });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const box = screen.getByLabelText(LABEL);
    await waitFor(() => expect(box).toHaveAttribute("aria-invalid", "true"));
    expect(box).toHaveAccessibleDescription("A seated ticket can't wait for another.");
    expect(document.getElementById("ticket-1-lock-error")).toHaveTextContent("A seated ticket can't wait for another.");
    // Changing it clears the old refusal.
    fireEvent.click(box);
    expect(box).not.toHaveAttribute("aria-invalid");
  });
});

describe("EventEditor — bold, italic and underline in the description", () => {
  it("formats the selected words from the toolbar or the keyboard, says how in the hint, and saves the markers", async () => {
    updateEventDraft.mockResolvedValue({ ...BASE_EVENT });
    renderEditor({ description: "Doors at seven. Bring ID." });
    const description = screen.getByLabelText("Description") as HTMLTextAreaElement;
    expect(description).toHaveAccessibleDescription(
      // The hint, then the word count as read ("5 of 50 words", not "5/50").
      "What happens, who it’s for and what to expect, in your own words. At least 50 words to publish. Select words, then choose Bold, Italic or Underline (Ctrl+B, I, U). Stars and underscores in the text set the style. 5 of 50 words",
    );
    expect(screen.getByRole("group", { name: "Format text" })).toBeInTheDocument();

    description.setSelectionRange(9, 14);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(description).toHaveValue("Doors at **seven**. Bring ID.");
    const id = description.value.indexOf("ID");
    description.setSelectionRange(id, id + 2);
    expect(fireEvent.keyDown(description, { key: "i", ctrlKey: true })).toBe(false);
    expect(description).toHaveValue("Doors at **seven**. Bring *ID*.");

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1].description).toBe("Doors at **seven**. Bring *ID*.");
  });

  it("keeps the hint with the field's error", async () => {
    renderEditor({ description: "" });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const description = screen.getByLabelText("Description");
    await waitFor(() => expect(description).toHaveAttribute("aria-invalid", "true"));
    expect(description.getAttribute("aria-describedby")).toBe("description-hint description-count description-error");
  });
});
