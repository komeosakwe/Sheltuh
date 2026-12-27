// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminOrganiserPicker, { ORGANISER_PICKER_PAGE } from "@/components/admin/AdminOrganiserPicker";
import EventEditor from "@/components/dashboard/EventEditor";
import { ApiError } from "@/lib/api/client";
import type { AdminEventRecord, AdminOrganiserRecord, EventRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { showStep } from "./test-utils/editorSteps";
import { callsTokenFirst, fakeAuthValue, FakeAuthProvider, switchableSession } from "./test-utils/fakeAuth";

const push = vi.fn();
// The suburb table, stubbed: these tests aren't about the suburb (tests/VenueSuburbField.test.tsx is).
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const updateEventDraft = vi.fn();
const createEventDraft = vi.fn();
const publishEvent = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => ({
  // The real check (it only reads the error): the editor tells a payouts refusal apart with it.
  isPayoutsRequiredError: (await importOriginal<typeof import("@/lib/api/events")>()).isPayoutsRequiredError,
  isRefundPolicyTightenedError: (await importOriginal<typeof import("@/lib/api/events")>()).isRefundPolicyTightenedError,
  updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
  createEventDraft: (...args: unknown[]) => createEventDraft(...args),
  publishEvent: (...args: unknown[]) => publishEvent(...args),
}));

const adminListOrganisers = vi.fn();
const adminCreateOrganiser = vi.fn();
const adminCreateEvent = vi.fn();
const adminUpdateEvent = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminListOrganisers: (...args: unknown[]) => adminListOrganisers(...args),
  adminCreateOrganiser: (...args: unknown[]) => adminCreateOrganiser(...args),
  adminCreateEvent: (...args: unknown[]) => adminCreateEvent(...args),
  adminUpdateEvent: (...args: unknown[]) => adminUpdateEvent(...args),
  adminUploadEventImage: vi.fn(),
  adminDeleteEventImage: vi.fn(),
}));

afterEach(cleanup);
beforeEach(() => {
  for (const fn of [push, updateEventDraft, createEventDraft, publishEvent, adminListOrganisers,
    adminCreateOrganiser, adminCreateEvent, adminUpdateEvent]) fn.mockReset();
});

function organiserRecord(overrides: Partial<AdminOrganiserRecord>): AdminOrganiserRecord {
  return {
    organiserId: "org-1",
    ownerUserId: "user-1",
    displayName: "Static Collective",
    contactEmail: "hello@static.example",
    description: "Gigs.",
    categories: ["live-music"],
    status: "approved",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    recentEdits: [],
    ...overrides,
  };
}

const OWNED = organiserRecord({});
const PLATFORM = organiserRecord({ organiserId: "org-2", ownerUserId: undefined, displayName: "Sheltüh Presents" });

const EVENT: AdminEventRecord = {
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
  externalFree: false,
  externalProvider: null,
  ticketingLocked: true,
  status: "published",
  moderationLog: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-20T01:02:03.456Z",
  organiserPlatformManaged: false,
  curation: { boost: 1, excluded: false },
};

/** The admin editor's props (the organiser's are typed apart: their onSaved gets an EventRecord). */
type AdminEditorProps = Extract<Parameters<typeof EventEditor>[0], { mode: "admin" }>;

function renderEditor(props: Partial<AdminEditorProps> = {}) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "admin@sheltuh.example", isAdmin: true })}>
      <EventEditor mode="admin" getToken={vi.fn().mockResolvedValue("token")} onSaved={vi.fn()} {...props} />
    </FakeAuthProvider>,
  );
}

function fillEventFields() {
  fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Neon Static" } });
  fireEvent.change(screen.getByLabelText("Short description"), { target: { value: "Four bands." } });
  fireEvent.change(screen.getByLabelText("Venue name"), { target: { value: "The Tote" } });
  fireEvent.change(screen.getByLabelText("Address"), { target: { value: "71 Johnston St" } });
  fireEvent.change(screen.getByLabelText("Suburb"), { target: { value: "Collingwood" } });
  fireEvent.change(screen.getByLabelText("Starts · date"), { target: { value: "2027-03-06" } });
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "20:00" } });
  fireEvent.change(screen.getByLabelText("Ends · date"), { target: { value: "2027-03-06" } });
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "23:30" } });
}

async function pickOrganiser(organiserId: string) {
  const select = screen.getByLabelText("Organiser");
  await waitFor(() => expect(select).not.toBeDisabled());
  fireEvent.change(select, { target: { value: organiserId } });
}

describe("Admin event editor — a ticket's price line", () => {
  it("says what the organiser gets, for each choice", () => {
    renderEditor({ initial: EVENT });
    const line = document.querySelector("[data-ticket-fee-line]");
    // A$30: the fee is 6% + A$0.50 = A$2.30.
    expect(line).toHaveTextContent("Buyer pays A$32.30. Organiser gets A$30.");
    showStep(2);
    fireEvent.click(screen.getByRole("radio", { name: "I absorb it" }));
    expect(line).toHaveTextContent("Buyer pays A$30. Organiser gets A$27.70.");
    expect(line).not.toHaveTextContent("You get");
  });
});

describe("EventEditor (admin) — a new event", () => {
  beforeEach(() => {
    adminListOrganisers.mockResolvedValue({ items: [OWNED, PLATFORM] });
  });

  it("lists approved organisers, marking platform-managed ones, and creates and publishes for the one picked", async () => {
    adminCreateEvent.mockResolvedValue({ ...EVENT, eventId: "evt-new" });
    renderEditor();
    await waitFor(() => expect(screen.getByRole("option", { name: "Sheltüh Presents (platform-managed)" })).toBeInTheDocument());
    expect(adminListOrganisers).toHaveBeenCalledWith(
      { status: "approved", q: undefined, limit: ORGANISER_PICKER_PAGE },
      expect.any(Function),
    );

    await pickOrganiser("org-1");
    fillEventFields();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "General admission" } });
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "30" } });
    fireEvent.click(screen.getByLabelText("Publish straight away"));
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));

    await waitFor(() => expect(adminCreateEvent).toHaveBeenCalledTimes(1));
    const [input] = adminCreateEvent.mock.calls[0];
    expect(input).toMatchObject({
      organiserId: "org-1",
      publish: true,
      title: "Neon Static",
      ticketingMode: "sheltuh",
      externalTicketUrl: null,
      externalFree: false,
      start: { date: "2027-03-06", time: "20:00" },
    });
    expect(input.ticketTypes[0]).toMatchObject({ priceCents: 3000 });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/admin/events/evt-new/edit"));
    // The organiser-only routes are never used.
    expect(createEventDraft).not.toHaveBeenCalled();
  });

  it("asks for an organiser before saving", async () => {
    renderEditor();
    fillEventFields();
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() => expect(screen.getByText("Choose an organiser.")).toBeInTheDocument());
    expect(adminCreateEvent).not.toHaveBeenCalled();
  });

  it("only allows free tickets or external ticketing for a platform-managed organiser", async () => {
    adminCreateEvent.mockResolvedValue({ ...EVENT, eventId: "evt-new" });
    renderEditor();
    await pickOrganiser("org-2");
    expect(screen.getByText(/can only offer free tickets here, or link to another site/)).toBeInTheDocument();
    fillEventFields();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Entry" } });
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() =>
      expect(screen.getAllByText(/A platform-managed organiser can only offer free tickets here/).length).toBeGreaterThan(1),
    );
    expect(adminCreateEvent).not.toHaveBeenCalled();

    // Selling on another site instead: no ticket types, the link is sent.
    fireEvent.click(screen.getByLabelText("On another site"));
    expect(screen.queryByLabelText("Price (A$)")).toBeNull();
    fireEvent.change(screen.getByLabelText("Ticket page address"), { target: { value: "https://events.humanitix.com/neon" } });
    fireEvent.click(screen.getByLabelText("Entry is free"));
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() => expect(adminCreateEvent).toHaveBeenCalledTimes(1));
    expect(adminCreateEvent.mock.calls[0][0]).toMatchObject({
      organiserId: "org-2",
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/neon",
      externalFree: true,
      ticketTypes: [],
      publish: false,
    });
  });

  it("asks for an optional 'Price from (A$)' only while tickets are on another site, and sends it in cents", async () => {
    adminCreateEvent.mockResolvedValue({ ...EVENT, eventId: "evt-new" });
    renderEditor();
    await pickOrganiser("org-1");
    fillEventFields();
    expect(screen.queryByLabelText("Price from (A$)")).toBeNull();
    fireEvent.click(screen.getByLabelText("On another site"));
    const price = screen.getByLabelText("Price from (A$)");
    expect(price).toHaveAttribute("type", "number");
    expect(price).not.toBeRequired();
    fireEvent.change(screen.getByLabelText("Ticket page address"), { target: { value: "https://events.humanitix.com/neon" } });

    // Not a price: refused before anything is sent, with its message on the field.
    fireEvent.change(price, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() => expect(price).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getAllByText("Enter a price between $0.01 and $10,000, or leave it blank.").length).toBeGreaterThan(0);
    expect(adminCreateEvent).not.toHaveBeenCalled();

    fireEvent.change(price, { target: { value: "89" } });
    expect(price).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() => expect(adminCreateEvent).toHaveBeenCalledTimes(1));
    expect(adminCreateEvent.mock.calls[0][0]).toMatchObject({ ticketingMode: "external", externalFree: false, externalPriceFromCents: 8900 });
  });

  it("hides the price when entry is free or tickets are back on Sheltüh, and sends none", async () => {
    adminCreateEvent.mockResolvedValue({ ...EVENT, eventId: "evt-new" });
    renderEditor();
    await pickOrganiser("org-1");
    fillEventFields();
    fireEvent.click(screen.getByLabelText("On another site"));
    fireEvent.change(screen.getByLabelText("Ticket page address"), { target: { value: "https://events.humanitix.com/neon" } });
    fireEvent.change(screen.getByLabelText("Price from (A$)"), { target: { value: "20.5" } });
    fireEvent.click(screen.getByLabelText("Entry is free"));
    expect(screen.queryByLabelText("Price from (A$)")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() => expect(adminCreateEvent).toHaveBeenCalledTimes(1));
    expect(adminCreateEvent.mock.calls[0][0]).toMatchObject({ externalFree: true, externalPriceFromCents: null });
  });

  it("refuses a link shortener before sending anything", async () => {
    renderEditor();
    await pickOrganiser("org-1");
    fillEventFields();
    fireEvent.click(screen.getByLabelText("On another site"));
    fireEvent.change(screen.getByLabelText("Ticket page address"), { target: { value: "https://bit.ly/abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await waitFor(() => expect(screen.getByLabelText("Ticket page address")).toHaveAttribute("aria-invalid", "true"));
    expect(adminCreateEvent).not.toHaveBeenCalled();
  });

  it("creates a platform-managed organiser inline and selects it", async () => {
    adminCreateOrganiser
      .mockRejectedValueOnce(new ApiError(400, "Please fix the highlighted fields.", { contactEmail: "Enter a valid email address." }))
      .mockResolvedValueOnce(organiserRecord({ organiserId: "org-3", ownerUserId: undefined, displayName: "Laneway Nights" }));
    renderEditor();
    await pickOrganiser("org-1");
    fireEvent.click(screen.getByRole("button", { name: "Create a platform-managed organiser" }));
    const group = screen.getByRole("group", { name: "New platform-managed organiser" });
    fireEvent.change(within(group).getByLabelText("Name"), { target: { value: "Laneway Nights" } });
    fireEvent.change(within(group).getByLabelText("Contact email"), { target: { value: "bad" } });
    fireEvent.change(within(group).getByLabelText("Description"), { target: { value: "Laneway gigs." } });
    fireEvent.click(within(group).getByLabelText("Live music"));
    fireEvent.click(within(group).getByRole("button", { name: "Create organiser" }));
    await waitFor(() => expect(within(group).getByText("Enter a valid email address.")).toBeInTheDocument());

    fireEvent.change(within(group).getByLabelText("Contact email"), { target: { value: "hi@laneway.example" } });
    fireEvent.click(within(group).getByRole("button", { name: "Create organiser" }));
    await waitFor(() => expect(screen.getByLabelText("Organiser")).toHaveValue("org-3"));
    expect(adminCreateOrganiser).toHaveBeenLastCalledWith(
      {
        displayName: "Laneway Nights",
        contactEmail: "hi@laneway.example",
        description: "Laneway gigs.",
        categories: ["live-music"],
        websiteUrl: null,
      },
      expect.any(Function),
    );
    expect(screen.queryByRole("group", { name: "New platform-managed organiser" })).toBeNull();
    expect(screen.getByText(/can only offer free tickets here/)).toBeInTheDocument();
  });
});

describe("AdminOrganiserPicker", () => {
  const getToken = vi.fn().mockResolvedValue("token");
  const named = (from: number, count: number, prefix = "Organiser") =>
    Array.from({ length: count }, (_, i) =>
      organiserRecord({ organiserId: `org-${from + i}`, displayName: `${prefix} ${String(from + i).padStart(3, "0")}` }),
    );
  const options = () => screen.getAllByRole("option").filter((o) => o.getAttribute("value"));
  const lastQuery = () => adminListOrganisers.mock.lastCall?.[0];

  it("loads one page of approved organisers, sorted by name, and says nothing about more when that's all", async () => {
    adminListOrganisers.mockResolvedValue({ items: [PLATFORM, OWNED] });
    render(<AdminOrganiserPicker getToken={getToken} value={null} onChange={vi.fn()} />);
    await waitFor(() => expect(options()).toHaveLength(2));
    expect(options().map((o) => o.textContent)).toEqual(["Sheltüh Presents (platform-managed)", "Static Collective"]);
    expect(adminListOrganisers).toHaveBeenCalledTimes(1);
    expect(adminListOrganisers).toHaveBeenCalledWith({ status: "approved", q: undefined, limit: ORGANISER_PICKER_PAGE }, getToken);
    expect(screen.queryByText(/type to search/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("past one page, says so (tied to the select) and finds an organiser beyond it on the server", async () => {
    const beyond = organiserRecord({ organiserId: "org-beyond", ownerUserId: undefined, displayName: "Zebra Nights" });
    adminListOrganisers.mockImplementation(async ({ q }: { q?: string }) =>
      q ? { items: [beyond] } : { items: named(0, ORGANISER_PICKER_PAGE), nextCursor: "c1" },
    );
    const onChange = vi.fn();
    render(<AdminOrganiserPicker getToken={getToken} value={null} onChange={onChange} />);
    const note = await screen.findByText(`Showing ${ORGANISER_PICKER_PAGE} organisers — type to search for others.`);
    expect(options()).toHaveLength(ORGANISER_PICKER_PAGE);
    expect(screen.queryByRole("option", { name: /Zebra Nights/ })).toBeNull();
    expect(screen.getByLabelText("Organiser").getAttribute("aria-describedby")).toContain(note.id);

    fireEvent.change(screen.getByLabelText("Search organisers"), { target: { value: "  zébra " } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 organiser matches."));
    expect(lastQuery()).toEqual({ status: "approved", q: "zébra", limit: ORGANISER_PICKER_PAGE });
    expect(options().map((o) => o.textContent)).toEqual(["Zebra Nights (platform-managed)"]);
    expect(screen.queryByText(/type to search/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Organiser"), { target: { value: "org-beyond" } });
    expect(onChange).toHaveBeenCalledWith({ organiserId: "org-beyond", displayName: "Zebra Nights", platformManaged: true });
  });

  it("waits for a pause in typing, then searches once with the latest text", async () => {
    adminListOrganisers.mockResolvedValue({ items: [OWNED] });
    render(<AdminOrganiserPicker getToken={getToken} value={null} onChange={vi.fn()} />);
    await waitFor(() => expect(adminListOrganisers).toHaveBeenCalledTimes(1));
    const filter = screen.getByLabelText("Search organisers");
    fireEvent.change(filter, { target: { value: "s" } });
    fireEvent.change(filter, { target: { value: "st" } });
    fireEvent.change(filter, { target: { value: "sta" } });
    expect(adminListOrganisers).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 organiser matches."));
    expect(adminListOrganisers).toHaveBeenCalledTimes(2);
    expect(lastQuery()).toMatchObject({ q: "sta" });
  });

  it("ignores a slower, older search's answer", async () => {
    let releaseOld: (value: unknown) => void = () => {};
    adminListOrganisers.mockImplementation(async ({ q }: { q?: string }) => {
      if (q === "old") return new Promise((resolve) => (releaseOld = resolve));
      if (q === "new") return { items: [OWNED] };
      return { items: [OWNED, PLATFORM] };
    });
    render(<AdminOrganiserPicker getToken={getToken} value={null} onChange={vi.fn()} />);
    await waitFor(() => expect(options()).toHaveLength(2));
    const filter = screen.getByLabelText("Search organisers");
    fireEvent.change(filter, { target: { value: "old" } });
    await waitFor(() => expect(lastQuery()).toMatchObject({ q: "old" }));
    fireEvent.change(filter, { target: { value: "new" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 organiser matches."));
    releaseOld({ items: named(0, 3, "Stale") });
    await new Promise((r) => setTimeout(r, 20));
    expect(options().map((o) => o.textContent)).toEqual(["Static Collective"]);
  });

  it("announces many and no matches, and keeps the chosen organiser selectable", async () => {
    adminListOrganisers.mockImplementation(async ({ q }: { q?: string }) => {
      if (q === "zzz") return { items: [] };
      if (q === "organiser") return { items: named(100, ORGANISER_PICKER_PAGE), nextCursor: "c1" };
      return { items: [OWNED, PLATFORM] };
    });
    const chosen = { organiserId: "org-3", displayName: "Northside Records", platformManaged: false };
    const onChange = vi.fn();
    render(<AdminOrganiserPicker getToken={getToken} value={chosen} onChange={onChange} />);
    await waitFor(() => expect(options()).toHaveLength(3));
    const filter = screen.getByLabelText("Search organisers");

    fireEvent.change(filter, { target: { value: "zzz" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("No organisers match “zzz”."));
    // The chosen organiser is still its option, so the select never goes blank.
    expect(screen.getByLabelText("Organiser")).toHaveValue("org-3");
    expect(options().map((o) => o.textContent)).toEqual(["Northside Records"]);

    fireEvent.change(filter, { target: { value: "organiser" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(`More than ${ORGANISER_PICKER_PAGE} organisers match.`));
    expect(screen.getByText(`Showing the first ${ORGANISER_PICKER_PAGE} matches — keep typing to narrow them down.`)).toBeInTheDocument();
    expect(options()).toHaveLength(ORGANISER_PICKER_PAGE + 1);

    fireEvent.change(filter, { target: { value: "" } });
    await waitFor(() => expect(options()).toHaveLength(3));
    fireEvent.change(screen.getByLabelText("Organiser"), { target: { value: "org-1" } });
    expect(onChange).toHaveBeenCalledWith({ organiserId: "org-1", displayName: "Static Collective", platformManaged: false });
  });

  it("says when organisers couldn't be loaded", async () => {
    adminListOrganisers.mockRejectedValue(new Error("Network down."));
    render(<AdminOrganiserPicker getToken={getToken} value={null} onChange={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Network down.");
  });

  it("explains that admins check in a platform-managed organiser's events", async () => {
    adminListOrganisers.mockResolvedValue({ items: [OWNED] });
    render(<AdminOrganiserPicker getToken={getToken} value={null} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Create a platform-managed organiser" }));
    const group = screen.getByRole("group", { name: "New platform-managed organiser" });
    expect(group).toHaveTextContent("admins run the door");
    expect(group).not.toHaveTextContent(/no check-in/i);
  });

  it("Enter in the filter doesn't submit the event form around it", async () => {
    adminListOrganisers.mockResolvedValue({ items: [OWNED] });
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <AdminOrganiserPicker getToken={getToken} value={null} onChange={vi.fn()} />
      </form>,
    );
    const filter = screen.getByLabelText("Search organisers");
    await waitFor(() => expect(screen.getByLabelText("Organiser")).not.toBeDisabled());
    const enter = fireEvent.keyDown(filter, { key: "Enter" });
    expect(enter).toBe(false); // default prevented
  });
});

describe("EventEditor (admin) — editing", () => {
  it("edits a published event (no lock, no review step) against the version it loaded, then the saved one", async () => {
    const saved = { ...EVENT, title: "Encore", updatedAt: "2026-10-21T00:00:00.000Z" };
    adminUpdateEvent.mockResolvedValueOnce(saved).mockResolvedValueOnce({ ...saved, updatedAt: "2026-10-21T00:00:01.000Z" });
    const onSaved = vi.fn();
    renderEditor({ initial: EVENT, onSaved });
    expect(screen.queryByText(/can.t be edited/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send for review" })).toBeNull();
    expect(screen.queryByLabelText("Publish when saved")).toBeNull();
    expect(screen.getByText(/changes go live when you save/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Encore" } });
    fireEvent.change(screen.getByLabelText(/Note for the event.s log/), { target: { value: "Venue asked." } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(adminUpdateEvent.mock.calls[0][0]).toBe("evt-1");
    expect(adminUpdateEvent.mock.calls[0][1]).toMatchObject({
      title: "Encore",
      ticketingMode: "sheltuh",
      expectedUpdatedAt: EVENT.updatedAt,
      publish: false,
      reason: "Venue asked.",
    });

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(adminUpdateEvent).toHaveBeenCalledTimes(2));
    expect(adminUpdateEvent.mock.calls[1][1]).toMatchObject({ expectedUpdatedAt: saved.updatedAt, reason: null });
    expect(updateEventDraft).not.toHaveBeenCalled();
  });

  it("says so when the save left fewer tickets than are sold and held, until the next save", async () => {
    const belowHeld = [{ ticketTypeId: "ga", name: "General admission", quantityAvailable: 10, sold: 7, held: 5 }];
    adminUpdateEvent.mockResolvedValueOnce({ ...EVENT, belowHeld }).mockResolvedValueOnce(EVENT);
    renderEditor({ initial: EVENT });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Saved, but some buyers paying now may miss out.");
    expect(alert).toHaveTextContent("General admission: 10 available, with 7 sold and 5 held in checkouts.");
    expect(alert).toHaveTextContent("the others are refunded in full");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(adminUpdateEvent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("publishes a draft when asked", async () => {
    adminUpdateEvent.mockResolvedValue({ ...EVENT, status: "published" });
    renderEditor({ initial: { ...EVENT, status: "draft", ticketingLocked: false } });
    fireEvent.click(screen.getByLabelText("Publish when saved"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(adminUpdateEvent).toHaveBeenCalledTimes(1));
    expect(adminUpdateEvent.mock.calls[0][1].publish).toBe(true);
  });

  it("explains a conflict and offers to reload, keeping what was typed", async () => {
    adminUpdateEvent.mockRejectedValue(
      new ApiError(409, "Someone else changed this event.", { expectedUpdatedAt: "Someone else changed this event." }),
    );
    const onReload = vi.fn();
    renderEditor({ initial: EVENT, onReload });
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "My edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Someone else changed this event since you opened it.");
    expect(alert).toHaveTextContent("Your changes haven’t been saved.");
    expect(screen.getByLabelText("Event name")).toHaveValue("My edit");
    fireEvent.click(within(alert).getByRole("button", { name: "Reload latest version" }));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("shows the server's reason error when changing an approved event's ticketing", async () => {
    adminUpdateEvent.mockRejectedValue(
      new ApiError(400, "Please fix the highlighted fields.", { reason: "Give a reason for changing where an approved event's tickets are sold." }),
    );
    renderEditor({ initial: EVENT });
    fireEvent.click(screen.getByLabelText("On another site"));
    fireEvent.change(screen.getByLabelText("Ticket page address"), { target: { value: "https://events.humanitix.com/neon" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    // By the note's field (on the Publish step) and in the error summary at the top, which links to it.
    await waitFor(() => expect(document.getElementById("admin-reason-error")).toHaveTextContent(/Give a reason for changing/));
    const summary = screen.getByRole("region", { name: "1 field needs fixing" });
    fireEvent.click(within(summary).getByRole("button", { name: /^Note: Give a reason for changing/ }));
    expect(screen.getByLabelText(/^Note for the event/)).toHaveFocus();
    expect(adminUpdateEvent.mock.calls[0][1]).toMatchObject({ ticketingMode: "external", ticketTypes: [] });
  });

  it("an expired session asks the page for the one sign-in form, and without it points to the other one", async () => {
    adminUpdateEvent.mockRejectedValue(new SessionExpiredError());
    const onReauthNeeded = vi.fn();
    renderEditor({ initial: EVENT, reauthForm: false, onReauthNeeded });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const alert = await screen.findByRole("alert");
    expect(onReauthNeeded).toHaveBeenLastCalledWith(true);
    expect(alert).toHaveTextContent("Sign in again with the form below (under Trending), then save again.");
    expect(screen.queryByLabelText("Password")).toBeNull();
    // Saving again starts afresh: the form is given up first.
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onReauthNeeded).toHaveBeenCalledWith(false);
  });

  it("an expired session shows the sign-in form by default", async () => {
    adminUpdateEvent.mockRejectedValue(new SessionExpiredError());
    renderEditor({ initial: EVENT });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByLabelText("Password")).toBeInTheDocument();
  });

  it("names a platform-managed event's organiser and keeps its tickets free", async () => {
    renderEditor({ initial: { ...EVENT, organiserName: "Sheltüh Presents", organiserPlatformManaged: true } });
    expect(screen.getByText(/Sheltüh Presents \(platform-managed\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(screen.getAllByText(/A platform-managed organiser can only offer free tickets here/).length).toBeGreaterThan(1),
    );
    expect(adminUpdateEvent).not.toHaveBeenCalled();
  });
});

describe("EventEditor (admin) — sequential release", () => {
  const WITH_LOCK: AdminEventRecord = {
    ...EVENT,
    ticketTypes: [
      { id: "ga", name: "First release", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 },
      {
        id: "ga2",
        name: "Second release",
        priceCents: 3500,
        feePolicy: "buyer-pays",
        quantityAvailable: 10,
        opensAfterPrevious: true,
        opensAfter: { ticketTypeId: "ga", name: "First release" },
      },
    ],
  };

  it("offers it on the second ticket, and sends explicit booleans without the read-only opensAfter", async () => {
    adminUpdateEvent.mockResolvedValue(WITH_LOCK);
    renderEditor({ initial: WITH_LOCK });
    const box = screen.getByLabelText("Opens when the ticket above sells out");
    expect(box).toBeChecked();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(adminUpdateEvent).toHaveBeenCalledTimes(1));
    const tickets = adminUpdateEvent.mock.calls[0][1].ticketTypes;
    expect(tickets.map((t: { opensAfterPrevious: boolean }) => t.opensAfterPrevious)).toEqual([false, false]);
    for (const t of tickets) expect(t).not.toHaveProperty("opensAfter");
  });

  it("is not on a single-ticket event", () => {
    renderEditor({ initial: EVENT });
    expect(screen.queryByLabelText("Opens when the ticket above sells out")).toBeNull();
  });
});

describe("EventEditor (admin) — never saves as another account", () => {
  const ADMIN_A = { userId: "admin-a", email: "a@sheltuh.example", isAdmin: true };
  const ADMIN_B = { userId: "admin-b", email: "b@sheltuh.example", isAdmin: true };

  function renderAs(session = switchableSession(ADMIN_A), props: Partial<AdminEditorProps> = {}) {
    const onSaved = vi.fn();
    const tree = (admin: typeof ADMIN_A) => (
      <FakeAuthProvider value={fakeAuthValue({ status: "signed-in", ...admin, ...session.auth })}>
        <EventEditor mode="admin" getToken={vi.fn().mockResolvedValue("page-token")} initial={EVENT} onSaved={onSaved} {...props} />
      </FakeAuthProvider>
    );
    const view = render(tree(ADMIN_A));
    return { onSaved, become: (admin: typeof ADMIN_A) => view.rerender(tree(admin)) };
  }

  it("another admin signed in by now (another tab): the recovery opens, locked to the first, and nothing is saved", async () => {
    const { become } = renderAs();
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Encore" } });
    become(ADMIN_B);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(new SessionExpiredError().message));
    expect(adminUpdateEvent).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Email")).toHaveValue("a@sheltuh.example");
    expect(screen.getByLabelText("Event name")).toHaveValue("Encore");
  });

  it("changed after the check, before the request: its token is refused, so nothing is saved as them", async () => {
    const session = switchableSession(ADMIN_A);
    adminUpdateEvent.mockImplementation(callsTokenFirst({ ...EVENT, title: "Encore" }));
    const { onSaved } = renderAs(session);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    session.become(ADMIN_B);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(new SessionExpiredError().message));
    expect(session.auth.getAccessTokenFor).toHaveBeenCalledWith({ userId: "admin-a", email: "a@sheltuh.example" });
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("EventEditor (organiser) — an external event", () => {
  it("saves it with its ticketing unchanged and no ticket types", async () => {
    const external: EventRecord = {
      ...EVENT,
      status: "draft",
      ticketTypes: [],
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/neon",
      externalProvider: "Humanitix",
      externalFree: true,
    };
    updateEventDraft.mockResolvedValue(external);
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={external} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
    expect(screen.getByText("Tickets are sold on Humanitix")).toBeInTheDocument();
    expect(screen.queryByLabelText("Price (A$)")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({
      ticketTypes: [],
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/neon",
      externalFree: true,
    });
  });

  it("shows the stored 'Price from', keeps it on save, and can change or clear it", async () => {
    const external: EventRecord = {
      ...EVENT,
      status: "draft",
      ticketTypes: [],
      ticketingMode: "external",
      externalTicketUrl: "https://events.humanitix.com/neon",
      externalProvider: "Humanitix",
      externalFree: false,
      externalPriceFromCents: 12050,
    };
    updateEventDraft.mockResolvedValue(external);
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={external} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
    const price = screen.getByLabelText("Price from (A$)");
    expect(price).toHaveValue(120.5);
    // The editor's summary shows it as the event page will.
    expect(screen.getAllByText("From A$120.50").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({ ticketingMode: "external", externalPriceFromCents: 12050 });

    fireEvent.change(price, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(2));
    expect(updateEventDraft.mock.calls[1][1]).toMatchObject({ externalPriceFromCents: null });
  });
});
