// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookingFeeControlValue } from "@/components/dashboard/editor/manage/manage-summary";
import EventEditor from "@/components/dashboard/EventEditor";
import type { EventRecord, TicketTypeInput } from "@/lib/api/types";
import { showStep } from "./test-utils/editorSteps";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";

/**
 * The New event steps' Booking fee choice (frame 807:12112).
 * Regression: with only free tickets the Booking fee showed nothing chosen and a click looked like it did nothing
 * (its value was read from the paid tickets alone), and the chosen look relied on CSS :has(), so a browser without
 * it showed neither option chosen. The chosen option is now marked from the value (data-chosen).
 */
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const updateEventDraft = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    isPayoutsRequiredError: actual.isPayoutsRequiredError,
    isRefundPolicyTightenedError: actual.isRefundPolicyTightenedError,
    publishConflictCode: actual.publishConflictCode,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    createEventDraft: vi.fn(),
    publishEvent: vi.fn(),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
  };
});

beforeEach(() => {
  stubMatchMedia();
  updateEventDraft.mockReset();
});
afterEach(() => {
  cleanup();
  unstubMatchMedia();
});

const FREE: TicketTypeInput = { id: "free", name: "Entry", priceCents: 0, feePolicy: "organiser-absorbs", quantityAvailable: 50 };
const EARLY: TicketTypeInput = { id: "early", name: "Early bird", priceCents: 1500, feePolicy: "buyer-pays", quantityAvailable: 40 };
const GENERAL: TicketTypeInput = { id: "general", name: "General", priceCents: 2200, feePolicy: "organiser-absorbs", quantityAvailable: 40 };

function draft(ticketTypes: TicketTypeInput[]): EventRecord {
  return {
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
    location: CONFIRMED_PIN_LOCATION,
    ticketTypes,
    ticketingMode: "sheltuh",
    status: "draft",
    moderationLog: [],
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-20T01:02:03.456Z",
  };
}

/** `null`: a new event. */
function renderEditor(initial: EventRecord | null) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={initial ?? undefined} onSaved={vi.fn()} />
    </FakeAuthProvider>,
  );
}

const feeGroup = () => screen.getByRole("group", { name: "Who pays the booking fee" });
const buyerPays = () => within(feeGroup()).getByRole("radio", { name: "Buyer pays" });
const absorbs = () => within(feeGroup()).getByRole("radio", { name: "I absorb it" });
/** The option drawn as chosen (black fill), by its words: from the value, not from CSS. */
const drawnChosen = (group: HTMLElement) =>
  [...group.querySelectorAll<HTMLElement>("label[data-chosen]")].map((label) => label.textContent);
/** The tickets' own choices, shown only where the event's paid tickets differ. */
const perTicket = () => (screen.queryAllByLabelText("Who pays the booking fee?") as HTMLSelectElement[]).map((select) => select.value);
/** What a save sends as each ticket's policy. */
async function savedPolicies() {
  showStep(1);
  fireEvent.click(screen.getByRole("button", { name: /^Save draft/ }));
  await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
  const [, input] = updateEventDraft.mock.calls[0];
  return input.ticketTypes.map((ticket: TicketTypeInput) => ticket.feePolicy);
}

describe("Booking fee (New event steps)", () => {
  it("a new event starts on I absorb it (owner's decision), and its free ticket follows a click either way", () => {
    renderEditor(null);
    showStep(2);
    expect(absorbs()).toBeChecked();
    expect(buyerPays()).not.toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["I absorb it"]);
    expect(perTicket()).toEqual([]);

    fireEvent.click(buyerPays());
    expect(buyerPays()).toBeChecked();
    expect(absorbs()).not.toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["Buyer pays"]);

    fireEvent.click(absorbs());
    expect(absorbs()).toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["I absorb it"]);
    expect(perTicket()).toEqual([]);
  });

  it("with only free tickets it shows their choice, a click changes it, and the draft saves it", async () => {
    updateEventDraft.mockResolvedValue(draft([{ ...FREE, feePolicy: "buyer-pays" }]));
    renderEditor(draft([FREE]));
    showStep(2);
    expect(absorbs()).toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["I absorb it"]);

    fireEvent.click(buyerPays());
    expect(buyerPays()).toBeChecked();
    expect(absorbs()).not.toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["Buyer pays"]);
    expect(await savedPolicies()).toEqual(["buyer-pays"]);
  });

  it("keeps the choice for a ticket given a price later, and for a ticket added after", async () => {
    updateEventDraft.mockResolvedValue(draft([FREE]));
    renderEditor(draft([FREE]));
    showStep(2);
    fireEvent.click(buyerPays());
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "15" } });
    expect(buyerPays()).toBeChecked();
    expect(screen.getByText(/Buyers see one all-inclusive price: A\$16\.40/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add ticket type" }));
    fireEvent.change(screen.getAllByLabelText("Name")[1], { target: { value: "Late" } });
    fireEvent.change(screen.getAllByLabelText("Price (A$)")[1], { target: { value: "20" } });
    expect(buyerPays()).toBeChecked();
    expect(perTicket()).toEqual([]);
    expect(await savedPolicies()).toEqual(["buyer-pays", "buyer-pays"]);
  });

  it("a ticket added takes what the card shows, whichever ticket it's read from", async () => {
    updateEventDraft.mockResolvedValue(draft([GENERAL]));
    renderEditor(draft([GENERAL, EARLY]));
    showStep(2);
    // Only the buyer-pays ticket is left: the card says Buyer pays, and so does the next ticket.
    fireEvent.click(screen.getByRole("button", { name: "Edit General" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove this ticket type" }));
    expect(buyerPays()).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Add ticket type" }));
    fireEvent.change(screen.getAllByLabelText("Name")[1], { target: { value: "Late" } });
    expect(await savedPolicies()).toEqual(["buyer-pays", "buyer-pays"]);
  });

  it("shows the paid tickets' choice past a free one's", () => {
    renderEditor(draft([FREE, EARLY]));
    showStep(2);
    expect(buyerPays()).toBeChecked();
  });

  it("with paid tickets that differ, shows neither and says why; a click sets it on them all", () => {
    renderEditor(draft([EARLY, GENERAL]));
    showStep(2);
    expect(buyerPays()).not.toBeChecked();
    expect(absorbs()).not.toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual([]);
    const note = screen.getByText("Your ticket types differ. Choose one to use it for them all.");
    expect(feeGroup().getAttribute("aria-describedby")?.split(" ")).toContain(note.id);

    // Each ticket has its own choice while they differ.
    expect(perTicket()).toEqual(["buyer-pays", "organiser-absorbs"]);

    fireEvent.click(absorbs());
    expect(absorbs()).toBeChecked();
    expect(perTicket()).toEqual([]);
    expect(screen.queryByText(/Your ticket types differ/)).toBeNull();
  });

  it("a saved event whose tickets differ is saved as it was, free tickets too, until a choice is made", async () => {
    updateEventDraft.mockResolvedValue(draft([EARLY, GENERAL]));
    renderEditor(draft([EARLY, GENERAL, { ...FREE, feePolicy: "buyer-pays" }]));
    showStep(2);
    // The free ticket's says nothing (it has no fee), so it isn't shown.
    expect(perTicket()).toEqual(["buyer-pays", "organiser-absorbs"]);
    expect(await savedPolicies()).toEqual(["buyer-pays", "organiser-absorbs", "buyer-pays"]);
  });

  it("where they differ, one ticket's own choice changes it alone, and the selects stay once they agree", async () => {
    updateEventDraft.mockResolvedValue(draft([EARLY, GENERAL]));
    renderEditor(draft([EARLY, GENERAL]));
    showStep(2);
    const second = screen.getAllByLabelText("Who pays the booking fee?")[1];
    fireEvent.change(second, { target: { value: "buyer-pays" } });
    expect(second).toBeInTheDocument();
    expect(buyerPays()).toBeChecked();
    expect(await savedPolicies()).toEqual(["buyer-pays", "buyer-pays"]);
  });

  it("a free ticket saved with another choice shows both once it has a price: never changed unsaid", () => {
    renderEditor(draft([EARLY, FREE]));
    showStep(2);
    expect(perTicket()).toEqual([]);
    fireEvent.change(screen.getAllByLabelText("Price (A$)")[1], { target: { value: "20" } });
    expect(perTicket()).toEqual(["buyer-pays", "organiser-absorbs"]);
    expect(screen.getByText(/Your ticket types differ/)).toBeInTheDocument();
  });
});

describe("bookingFeeControlValue", () => {
  it("is the paid tickets' policy, else the free tickets' shared one, else the fallback; null when paid ones differ", () => {
    expect(bookingFeeControlValue([], "buyer-pays")).toBe("buyer-pays");
    expect(bookingFeeControlValue([FREE], "buyer-pays")).toBe("organiser-absorbs");
    expect(bookingFeeControlValue([FREE, { ...FREE, id: "x", feePolicy: "buyer-pays" }], "organiser-absorbs")).toBe("organiser-absorbs");
    expect(bookingFeeControlValue([FREE, EARLY], "organiser-absorbs")).toBe("buyer-pays");
    expect(bookingFeeControlValue([EARLY, GENERAL], "buyer-pays")).toBeNull();
  });
});
