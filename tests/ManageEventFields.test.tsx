// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import EventSections from "@/components/events/EventSections";
import { ApiError } from "@/lib/api/client";
import type { EventRecord } from "@/lib/api/types";
import { AGE_RESTRICTION_TIGHTENED } from "@/lib/age-restriction";
import { TICKETING_LINK_REFUSED } from "@/lib/event-sections";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";

// The Manage event page's new fields (FINAL frame 807:11475): Age, Show who's going, the sections ("+ Link", "+ Lineup",
// "+ Playlist", "+ New section"), and a live event's Save changes (PATCH /events/{id}/live).

vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const updateEventDraft = vi.fn();
const updateLiveEvent = vi.fn();
const setWhosGoing = vi.fn();
const publishEvent = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    updateLiveEvent: (...args: unknown[]) => updateLiveEvent(...args),
    setWhosGoing: (...args: unknown[]) => setWhosGoing(...args),
    createEventDraft: vi.fn(),
    publishEvent: (...args: unknown[]) => publishEvent(...args),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
    releaseTickets: vi.fn(),
    setTicketLock: vi.fn(),
  };
});
vi.mock("@/lib/api/analytics", () => ({ getEventAnalytics: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/api/holder-messages", () => ({
  getHolderMessages: vi.fn(() => new Promise(() => {})),
  sendHolderMessage: vi.fn(),
}));
vi.mock("@/lib/api/event-orders", () => ({ downloadEventOrdersCsv: vi.fn() }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  unstubMatchMedia();
});
beforeEach(() => {
  stubMatchMedia();
  for (const fn of [updateEventDraft, updateLiveEvent, setWhosGoing, publishEvent]) fn.mockReset();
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
  location: CONFIRMED_PIN_LOCATION,
  startsAt: "2027-03-06T09:00:00.000Z",
  endsAt: "2027-03-06T12:30:00.000Z",
  organiserName: "Static Collective",
  ticketingMode: "sheltuh",
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  status: "draft",
  moderationLog: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-20T00:00:00.000Z",
};

const LIVE: EventRecord = { ...EVENT, status: "published", updatedAt: "2026-11-01T00:00:00.000Z" };

function renderManage(overrides: Partial<EventRecord> = {}, onSaved = vi.fn()) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={{ ...EVENT, ...overrides }} payoutsEnabled onSaved={onSaved} layout="manage" />
    </FakeAuthProvider>,
  );
  return onSaved;
}

const ageSelect = () => screen.getByRole("combobox", { name: "Age" }) as HTMLSelectElement;
const whosGoing = () => screen.getByRole("switch", { name: "Show who’s going" });
const saveDraft = () => fireEvent.submit(document.querySelector("form") as HTMLFormElement);

describe("Manage event — Age", () => {
  it("offers Not set, All ages, 15+, 16+ and 18+, and a draft's save sends the choice", async () => {
    updateEventDraft.mockResolvedValue({ ...EVENT, ageRestriction: "18_plus" });
    renderManage();
    expect([...ageSelect().options].map((o) => o.text)).toEqual(["Not set", "All ages", "15+", "16+", "18+"]);
    expect(ageSelect()).toHaveValue("");
    fireEvent.change(ageSelect(), { target: { value: "18_plus" } });
    saveDraft();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({ ageRestriction: "18_plus", sections: null });
  });

  it("can only be relaxed once tickets have sold", () => {
    renderManage({ ageRestriction: "16_plus", ticketsSold: { ga: 3 } });
    const options = Object.fromEntries([...ageSelect().options].map((o) => [o.text, o.disabled]));
    expect(options).toEqual({ "Not set": true, "All ages": false, "15+": false, "16+": false, "18+": true });
    expect(screen.getByText("Tickets have sold, so it can only be relaxed.")).toBeInTheDocument();
  });
});

describe("Manage event — Show who's going", () => {
  it("saves at once, and goes back with the reason when Sheltüh has turned it off", async () => {
    setWhosGoing.mockRejectedValue(new ApiError(409, "Locked", undefined, { code: "whos_going_locked" }));
    renderManage({ whosGoingShown: true });
    expect(whosGoing()).toHaveAttribute("aria-checked", "true");
    fireEvent.click(whosGoing());
    expect(setWhosGoing).toHaveBeenCalledWith("evt-1", false, expect.any(Function));
    await waitFor(() => expect(screen.getByText("Sheltüh turned this off for this event. Contact support.")).toBeInTheDocument());
    expect(whosGoing()).toBeDisabled();
  });

  it("is off and disabled when Sheltüh locked it, and left out for an event ticketed elsewhere", () => {
    renderManage({ whosGoingShown: false, whosGoingLocked: true });
    expect(whosGoing()).toHaveAttribute("aria-checked", "false");
    expect(whosGoing()).toBeDisabled();
    cleanup();
    renderManage({ ticketingMode: "external", externalTicketUrl: "https://example.com/t", ticketTypes: [] });
    expect(screen.queryByRole("switch", { name: "Show who’s going" })).toBeNull();
  });
});

describe("Manage event — sections", () => {
  it("+ Link opens its panel; a ticketing site is refused by its input before anything is sent", async () => {
    renderManage();
    fireEvent.click(screen.getByRole("button", { name: "+ Link" }));
    const panel = within(document.querySelector("[data-section-fields='links']") as HTMLElement);
    fireEvent.change(panel.getByLabelText("Label"), { target: { value: "Tickets" } });
    fireEvent.change(panel.getByLabelText("Web address"), { target: { value: "https://www.ticketmaster.com.au/x" } });
    // One links section at most: its button is gone, the row opens it.
    expect(screen.queryByRole("button", { name: "+ Link" })).toBeNull();
    saveDraft();
    await waitFor(() => expect(panel.getByLabelText("Web address")).toHaveAttribute("aria-invalid", "true"));
    expect(updateEventDraft).not.toHaveBeenCalled();
  });

  it("sends a lineup and a section of the organiser's own, in the order added", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderManage();
    fireEvent.click(screen.getByRole("button", { name: "+ Lineup" }));
    const lineup = within(document.querySelector("[data-section-fields='lineup']") as HTMLElement);
    fireEvent.change(lineup.getByLabelText("Name"), { target: { value: "Moody Blue" } });
    fireEvent.click(screen.getByRole("button", { name: "+ New section" }));
    const own = within(document.querySelector("[data-section-fields='custom']") as HTMLElement);
    fireEvent.change(own.getByLabelText("Title"), { target: { value: "Getting here" } });
    fireEvent.change(own.getByLabelText("Text"), { target: { value: "Tram 86 stops out front." } });
    // Each section is a row on the page, saying what's in it.
    expect(screen.getByText("Lineup · 1 name").closest("button")).toHaveAttribute("data-field-row", "Lineup");
    saveDraft();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1].sections).toEqual([
      { type: "lineup", items: [{ name: "Moody Blue", detail: "" }] },
      { type: "custom", title: "Getting here", body: "Tram 86 stops out front." },
    ]);
  });
});

describe("Manage event — a publish refused for a ticketing link", () => {
  it("puts the refusal by the link it names, in its section", async () => {
    const links = { type: "links" as const, items: [{ label: "Tickets", url: "https://tix.example.com/neon" }] };
    const withLinks = { ...EVENT, sections: [links] };
    updateEventDraft.mockResolvedValue(withLinks);
    // Publish rechecks the links the event keeps (409 with fieldErrors by path, no code).
    publishEvent.mockRejectedValue(new ApiError(409, TICKETING_LINK_REFUSED, { "sections[0].items[0].url": TICKETING_LINK_REFUSED }));
    renderManage({ sections: [links] });
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(publishEvent).toHaveBeenCalledTimes(1));
    const section = within(document.querySelector("[data-section-fields='links']") as HTMLElement);
    await waitFor(() => expect(section.getByLabelText("Web address")).toHaveAccessibleDescription(expect.stringContaining(TICKETING_LINK_REFUSED)));
    expect(section.getByLabelText("Web address")).toHaveAttribute("aria-invalid", "true");
  });
});

describe("Manage event — a live event's Save changes", () => {
  it("saves what can change live against the version on screen (a Who's going change moves it)", async () => {
    setWhosGoing.mockResolvedValue({ eventId: "evt-1", shown: false, locked: false, updatedAt: "2026-11-02T00:00:00.000Z" });
    updateLiveEvent.mockResolvedValue({ ...LIVE, description: "Five bands.", updatedAt: "2026-11-03T00:00:00.000Z" });
    const onSaved = renderManage(LIVE);
    // The name can't change live; the description can.
    expect(screen.queryByLabelText("Title")).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit for review" })).toBeNull();
    // The ticket panels' own forms (release, lock, message) sit outside the editor's: a form can't hold a form.
    expect(document.querySelector("form form")).toBeNull();
    fireEvent.click(whosGoing());
    await waitFor(() => expect(whosGoing()).toHaveAttribute("aria-checked", "false"));
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Five bands." } });
    fireEvent.change(ageSelect(), { target: { value: "all_ages" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateLiveEvent).toHaveBeenCalledTimes(1));
    expect(updateLiveEvent.mock.calls[0][0]).toBe("evt-1");
    expect(updateLiveEvent.mock.calls[0][1]).toEqual({
      expectedUpdatedAt: "2026-11-02T00:00:00.000Z",
      description: "Five bands.",
      category: "live-music",
      beforeYouGo: null,
      ageRestriction: "all_ages",
      sections: null,
      ticketNote: null,
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ description: "Five bands." })));
    expect(screen.getByText("Saved. Your event page shows the changes now.")).toBeInTheDocument();
  });

  it("says someone changed it, with Reload, for a stale version (event_changed)", async () => {
    updateLiveEvent.mockRejectedValue(new ApiError(409, "Changed", { expectedUpdatedAt: "Changed" }, { code: "event_changed" }));
    renderManage(LIVE);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByText("Someone else changed this event since you opened it.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Reload latest version" })).toBeInTheDocument();
  });

  it("puts a refused stricter age by Age, and the API's other refusals by the buttons", async () => {
    updateLiveEvent.mockRejectedValueOnce(
      new ApiError(409, AGE_RESTRICTION_TIGHTENED, { ageRestriction: AGE_RESTRICTION_TIGHTENED }, { code: "age_restriction_tightened" }),
    );
    renderManage(LIVE);
    fireEvent.change(ageSelect(), { target: { value: "18_plus" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(ageSelect()).toHaveAttribute("aria-invalid", "true"));
    expect(ageSelect()).toHaveAccessibleDescription(AGE_RESTRICTION_TIGHTENED);

    updateLiveEvent.mockRejectedValueOnce(new ApiError(409, "This event has ended, so it can't be changed.", undefined, { code: "event_ended" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByText("This event has ended, so it can't be changed.")).toBeInTheDocument());
  });

  it("isn't offered once the event has ended", () => {
    renderManage({ ...LIVE, startsAt: "2026-03-06T09:00:00.000Z", endsAt: "2026-03-06T12:30:00.000Z" });
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Age" })).toBeNull();
  });
});

describe("EventSections — on the event page", () => {
  it("shows each section in order; links go out with their host and rel=noopener noreferrer nofollow ugc", () => {
    render(
      <EventSections
        sections={[
          { type: "links", items: [{ label: "Instagram", url: "https://www.instagram.com/static" }] },
          { type: "lineup", items: [{ name: "Moody Blue", detail: "DJ set" }] },
          { type: "playlist", url: "https://open.spotify.com/playlist/1" },
          { type: "custom", title: "Getting here", body: "Tram 86." },
        ]}
      />,
    );
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Links", "Lineup", "Playlist", "Getting here"]);
    const link = screen.getByRole("link", { name: /Instagram/ });
    expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
    expect(link).toHaveTextContent("instagram.com");
    expect(screen.getByRole("link", { name: /Listen on Spotify/ })).toHaveAttribute("target", "_blank");
    expect(screen.getByText("DJ set")).toBeInTheDocument();
    expect(screen.getByText("Tram 86.")).toBeInTheDocument();
  });

  it("shows nothing without sections", () => {
    const { container } = render(<EventSections sections={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
