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
 * The New event steps' two segmented controls (frames 807:12112 Booking fee, 807:12226 Who can find this event?).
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
const perTicket = () => (screen.getAllByLabelText("Who pays the booking fee?") as HTMLSelectElement[]).map((select) => select.value);

describe("Booking fee (New event steps)", () => {
  it("a new event starts on I absorb it (owner's decision), and its free ticket follows a click either way", () => {
    renderEditor(null);
    showStep(2);
    expect(absorbs()).toBeChecked();
    expect(buyerPays()).not.toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["I absorb it"]);
    expect(perTicket()).toEqual(["organiser-absorbs"]);

    fireEvent.click(buyerPays());
    expect(buyerPays()).toBeChecked();
    expect(absorbs()).not.toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["Buyer pays"]);
    expect(perTicket()).toEqual(["buyer-pays"]);

    fireEvent.click(absorbs());
    expect(absorbs()).toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["I absorb it"]);
    expect(perTicket()).toEqual(["organiser-absorbs"]);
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
    // The ticket's own select says the same.
    expect(perTicket()).toEqual(["buyer-pays"]);

    fireEvent.click(screen.getByRole("button", { name: /^Save draft/ }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    expect(input.ticketTypes.map((ticket: TicketTypeInput) => ticket.feePolicy)).toEqual(["buyer-pays"]);
  });

  it("keeps the choice for a ticket given a price later, and for a ticket added after", () => {
    renderEditor(draft([FREE]));
    showStep(2);
    fireEvent.click(buyerPays());
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "15" } });
    expect(buyerPays()).toBeChecked();
    expect(screen.getByText(/Buyers see one all-inclusive price: A\$16\.40/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add ticket type" }));
    expect(perTicket()).toEqual(["buyer-pays", "buyer-pays"]);
    expect(buyerPays()).toBeChecked();
  });

  it("follows a free ticket's own select", () => {
    renderEditor(draft([{ ...FREE, feePolicy: "buyer-pays" }]));
    showStep(2);
    expect(buyerPays()).toBeChecked();
    fireEvent.change(screen.getByLabelText("Who pays the booking fee?"), { target: { value: "organiser-absorbs" } });
    expect(absorbs()).toBeChecked();
    expect(drawnChosen(feeGroup())).toEqual(["I absorb it"]);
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

    fireEvent.click(absorbs());
    expect(absorbs()).toBeChecked();
    expect(perTicket()).toEqual(["organiser-absorbs", "organiser-absorbs"]);
    expect(screen.queryByText(/Your ticket types differ/)).toBeNull();
  });
});

describe("Who can find this event? (New event steps)", () => {
  it("shows Public chosen, Link only dimmed and unavailable, and says it's coming soon", () => {
    renderEditor(null);
    showStep(3);
    const group = screen.getByRole("group", { name: "Who can find this event?" });
    const publicOption = within(group).getByRole("radio", { name: "Public" });
    const linkOnly = within(group).getByRole("radio", { name: "Link only" });
    expect(publicOption).toBeChecked();
    expect(linkOnly).toBeDisabled();
    expect(drawnChosen(group)).toEqual(["Public"]);
    expect(linkOnly.closest("label")).toHaveClass("cursor-not-allowed");
    expect(linkOnly.nextElementSibling).toHaveClass("text-muted");
    const soon = screen.getByText("Link only is coming soon.");
    expect(group.getAttribute("aria-describedby")?.split(" ")).toContain(soon.id);

    fireEvent.click(linkOnly);
    expect(publicOption).toBeChecked();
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
