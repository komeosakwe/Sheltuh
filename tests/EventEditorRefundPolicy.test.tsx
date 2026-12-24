// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import { ApiError } from "@/lib/api/client";
import type { AdminEventRecord, EventRecord } from "@/lib/api/types";
import { REFUND_ACL_STATEMENT } from "@/lib/refund-policy";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { showStep } from "./test-utils/editorSteps";

// The suburb table, stubbed: these tests aren't about the suburb (tests/VenueSuburbField.test.tsx is).
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const updateEventDraft = vi.fn();
const createEventDraft = vi.fn();
const publishEvent = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    // The real checks (they only read the error).
    isPayoutsRequiredError: actual.isPayoutsRequiredError,
    isRefundPolicyTightenedError: actual.isRefundPolicyTightenedError,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    createEventDraft: (...args: unknown[]) => createEventDraft(...args),
    publishEvent: (...args: unknown[]) => publishEvent(...args),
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

afterEach(cleanup);
beforeEach(() => {
  for (const fn of [updateEventDraft, createEventDraft, publishEvent, adminUpdateEvent]) fn.mockReset();
});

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

const ADMIN_EVENT: AdminEventRecord = {
  ...EVENT,
  status: "published",
  ticketingLocked: true,
  organiserPlatformManaged: false,
  curation: { boost: 1, excluded: false },
};

const TIGHTENED_MESSAGE =
  "This event already has orders, so its refund policy can only become more generous: people who bought tickets keep the refunds they were offered.";

function tightened(): ApiError {
  return new ApiError(409, TIGHTENED_MESSAGE, { refundPolicy: TIGHTENED_MESSAGE }, { code: "refund_policy_tightened" });
}

function renderOrganiser(overrides: Partial<EventRecord> = {}) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={{ ...EVENT, ...overrides }} onSaved={vi.fn()} />
    </FakeAuthProvider>,
  );
  // The refund policy is on the Tickets step.
  showStep(2);
}

function renderAdmin(initial: AdminEventRecord = ADMIN_EVENT) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "admin@sheltuh.example", isAdmin: true })}>
      <EventEditor mode="admin" getToken={vi.fn().mockResolvedValue("token")} initial={initial} onSaved={vi.fn()} />
    </FakeAuthProvider>,
  );
  showStep(2);
}

const group = () => screen.getByRole("group", { name: "Refunds" });
/** The frame's select (807:12112 "Field · Refunds"): two choices. */
const policy = () => within(group()).getByRole("combobox", { name: "Refunds" });
const choose = (value: "no_change_of_mind" | "days_before") => fireEvent.change(policy(), { target: { value } });
const daysInput = () => within(group()).getByLabelText("Days before the event");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

describe("EventEditor — refund policy (organiser)", () => {
  it("defaults to refunds only if the event is cancelled or moved, and says what buyers see (the ACL line)", () => {
    renderOrganiser();
    expect(policy()).toHaveValue("no_change_of_mind");
    expect(within(policy()).getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Only if the event is cancelled or moved",
      "Up to a number of days before the event",
    ]);
    // The days are asked for only once days are chosen.
    expect(within(group()).queryByLabelText("Days before the event")).toBeNull();
    const help = document.getElementById("refund-policy-help");
    expect(help).toHaveTextContent("Buyers are still covered by Australian Consumer Law if the event is cancelled or changes a lot.");
    expect(help).toHaveTextContent(REFUND_ACL_STATEMENT);
    expect(help).toHaveTextContent("After you publish, only Sheltüh can change it");
    expect(group()).toHaveAttribute("aria-describedby", "refund-policy-help");
    expect(policy()).toHaveAccessibleDescription(expect.stringContaining("Australian Consumer Law"));
  });

  it("is near the tickets: after the ticket types, in Seating and refunds", () => {
    renderOrganiser();
    const tickets = screen.getByRole("heading", { name: "Ticket types" });
    expect(tickets.compareDocumentPosition(group()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(group().closest("section")).toHaveTextContent("Seating and refunds");
  });

  it("saves the default as no_change_of_mind, without days", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderOrganiser();
    save();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    expect(input.refundPolicy).toBe("no_change_of_mind");
    expect(input).not.toHaveProperty("refundDays");
  });

  it("loads a days_before policy from the record, and saves it as it is", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderOrganiser({ refundPolicy: "days_before", refundDays: 14 });
    expect(policy()).toHaveValue("days_before");
    expect(daysInput()).toHaveValue(14);
    expect(daysInput()).toHaveAttribute("min", "1");
    expect(daysInput()).toHaveAttribute("max", "30");
    save();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({ refundPolicy: "days_before", refundDays: 14 });
  });

  it("choosing days asks for them; it needs a whole number from 1 to 30 before anything is saved", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderOrganiser();
    choose("days_before");
    expect(daysInput()).toBeEnabled();

    for (const value of ["", "0", "31", "2.5"]) {
      fireEvent.change(daysInput(), { target: { value } });
      save();
      const error = await within(group()).findByText("Enter a whole number of days from 1 to 30.");
      expect(error).toHaveAttribute("id", "refundDays-error");
      expect(daysInput()).toHaveAttribute("aria-invalid", "true");
      expect(daysInput()).toHaveAttribute("aria-describedby", "refundDays-hint refundDays-error");
    }
    expect(updateEventDraft).not.toHaveBeenCalled();

    fireEvent.change(daysInput(), { target: { value: "7" } });
    // A change clears the old error.
    expect(within(group()).queryByText("Enter a whole number of days from 1 to 30.")).toBeNull();
    save();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({ refundPolicy: "days_before", refundDays: 7 });
  });

  it("switching back sends no days, and keeps what was typed for switching again", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderOrganiser({ refundPolicy: "days_before", refundDays: 5 });
    choose("no_change_of_mind");
    expect(within(group()).queryByLabelText("Days before the event")).toBeNull();
    choose("days_before");
    expect(daysInput()).toHaveValue(5);
    choose("no_change_of_mind");
    save();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    expect(input.refundPolicy).toBe("no_change_of_mind");
    expect(input).not.toHaveProperty("refundDays");
  });

  it("shows the server's field errors by the field", async () => {
    updateEventDraft.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { refundDays: "Enter a whole number of days from 1 to 30." }),
    );
    renderOrganiser({ refundPolicy: "days_before", refundDays: 5 });
    save();
    expect(await within(group()).findByText("Enter a whole number of days from 1 to 30.")).toHaveAttribute("id", "refundDays-error");
  });

  it("a refused tightening (409): the reason by the policy, focus on it, a pointer by the buttons, and the form kept", async () => {
    updateEventDraft.mockRejectedValue(tightened());
    renderOrganiser({ refundPolicy: "days_before", refundDays: 7 });
    choose("no_change_of_mind");
    save();

    await waitFor(() => expect(document.getElementById("refundPolicy-error")).toHaveTextContent(TIGHTENED_MESSAGE));
    // What it is now, from the saved policy, and what it can become.
    expect(document.getElementById("refundPolicy-error")).toHaveTextContent("It’s currently 7 days: choose 7 or fewer, or keep it.");
    // The group keeps its help; the select is described by the error too.
    expect(group()).toHaveAttribute("aria-describedby", "refund-policy-help");
    expect(policy().getAttribute("aria-describedby")?.split(" ")).toContain("refundPolicy-error");
    expect(policy()).toHaveAttribute("aria-invalid", "true");
    // From days to no refunds: the choice is what to change, so it's focused.
    await waitFor(() => expect(policy()).toHaveFocus());
    expect(screen.getByRole("alert")).toHaveTextContent(/^Not saved: the refund policy can’t be made less generous now\./);
    expect(policy()).toHaveValue("no_change_of_mind");

    // Choosing again clears it, and the days typed are still there.
    choose("days_before");
    expect(within(group()).queryByText(TIGHTENED_MESSAGE)).toBeNull();
    expect(policy()).not.toHaveAttribute("aria-invalid");
    expect(daysInput()).toHaveValue(7);
  });

  it("says a bigger number closes refunds earlier", () => {
    renderOrganiser({ refundPolicy: "days_before", refundDays: 3 });
    expect(daysInput()).toHaveAccessibleDescription(expect.stringContaining("A bigger number closes refunds earlier."));
  });

  it("previews what buyers will see once the days are valid, dated from the start", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-26T00:00:00.000Z"));
    try {
      // Starts Sat 6 Mar 2027, 8:00 pm in Melbourne (AEDT).
      renderOrganiser({ refundPolicy: "days_before", refundDays: 7 });
      const preview = document.getElementById("refundDays-preview");
      expect(preview).toHaveTextContent("Buyers will see: Refunds available until Sat 27 Feb 2027, 8:00 pm (7 days before the event).");
      expect(daysInput().getAttribute("aria-describedby")?.split(" ")).toContain("refundDays-preview");

      // Live: it follows the days, and goes while they're not valid.
      fireEvent.change(daysInput(), { target: { value: "1" } });
      expect(document.getElementById("refundDays-preview")).toHaveTextContent("until Fri 5 Mar 2027, 8:00 pm (1 day before the event).");
      fireEvent.change(daysInput(), { target: { value: "40" } });
      expect(document.getElementById("refundDays-preview")).toBeNull();
      expect(daysInput().getAttribute("aria-describedby")).not.toContain("refundDays-preview");
    } finally {
      vi.useRealTimers();
    }
  });

  it("previews the plain summary while the start isn't set", () => {
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
    showStep(2);
    choose("days_before");
    fireEvent.change(daysInput(), { target: { value: "3" } });
    expect(document.getElementById("refundDays-preview")).toHaveTextContent(
      "Buyers will see: Refunds available up to 3 days before the event.",
    );
  });

  it("no preview for no refunds", () => {
    renderOrganiser();
    expect(document.getElementById("refundDays-preview")).toBeNull();
  });

  it("an external event has no refund policy field, and saving doesn't send one", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderOrganiser({
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/neon",
      externalProvider: "Humanitix",
      ticketTypes: [],
      refundPolicy: "days_before",
      refundDays: 7,
    });
    expect(screen.queryByRole("group", { name: "Refunds" })).toBeNull();
    save();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    const [, input] = updateEventDraft.mock.calls[0];
    expect(input).not.toHaveProperty("refundPolicy");
    expect(input).not.toHaveProperty("refundDays");
  });
});

describe("EventEditor — refund policy (admin)", () => {
  const saveChanges = () => fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  it("sends the policy with the edit, and talks about the event, not 'you'", async () => {
    adminUpdateEvent.mockResolvedValue(ADMIN_EVENT);
    renderAdmin();
    expect(document.getElementById("refund-policy-help")).toHaveTextContent(
      "Once tickets have been ordered, it can only become more generous",
    );
    choose("days_before");
    fireEvent.change(daysInput(), { target: { value: "3" } });
    saveChanges();
    await waitFor(() => expect(adminUpdateEvent).toHaveBeenCalledTimes(1));
    expect(adminUpdateEvent.mock.calls[0][1]).toMatchObject({ refundPolicy: "days_before", refundDays: 3 });
  });

  it("switching to another site hides the field and sends no policy", async () => {
    adminUpdateEvent.mockResolvedValue(ADMIN_EVENT);
    renderAdmin();
    fireEvent.click(screen.getByLabelText("On another site"));
    expect(screen.queryByRole("group", { name: "Refunds" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Ticket page address"), { target: { value: "https://events.humanitix.com/neon" } });
    saveChanges();
    await waitFor(() => expect(adminUpdateEvent).toHaveBeenCalledTimes(1));
    expect(adminUpdateEvent.mock.calls[0][1]).not.toHaveProperty("refundPolicy");
  });

  it("a refused tightening is shown by the policy too: from days to more days, the days are focused", async () => {
    adminUpdateEvent.mockRejectedValue(tightened());
    renderAdmin({ ...ADMIN_EVENT, refundPolicy: "days_before", refundDays: 7 });
    fireEvent.change(daysInput(), { target: { value: "14" } });
    saveChanges();
    expect(await within(group()).findByText(TIGHTENED_MESSAGE)).toBeInTheDocument();
    expect(within(group()).getByText("It’s currently 7 days: choose 7 or fewer, or keep it.")).toBeInTheDocument();
    await waitFor(() => expect(daysInput()).toHaveFocus());
  });

  it("from no refunds, a refused save (stale terms) focuses the choice and says nothing about days", async () => {
    adminUpdateEvent.mockRejectedValue(tightened());
    renderAdmin({ ...ADMIN_EVENT, refundPolicy: "no_change_of_mind" });
    choose("days_before");
    fireEvent.change(daysInput(), { target: { value: "3" } });
    saveChanges();
    expect(await within(group()).findByText(TIGHTENED_MESSAGE)).toBeInTheDocument();
    expect(within(group()).queryByText(/It’s currently/)).toBeNull();
    await waitFor(() => expect(policy()).toHaveFocus());
  });
});
