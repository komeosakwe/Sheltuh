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
import { LISTING_READY } from "./test-utils/listingReady";

// The Manage event page's new fields (FINAL frame 807:11475): Age, Show who's going, the sections ("+ Link", "+ Lineup",
// "+ Playlist", "+ New section"), and a live event's Save changes (PATCH /events/{id}/live).

vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const updateEventDraft = vi.fn();
const updateLiveEvent = vi.fn();
const setWhosGoing = vi.fn();
const publishEvent = vi.fn();
const releaseTickets = vi.fn();
const getMyEvent = vi.fn();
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
    releaseTickets: (...args: unknown[]) => releaseTickets(...args),
    getMyEvent: (...args: unknown[]) => getMyEvent(...args),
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
  vi.useRealTimers();
  unstubMatchMedia();
});
beforeEach(() => {
  // A fixed "now" before the fixtures' event (6 March 2027): a live event stays editable whatever today's date.
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-11-02T12:00:00.000Z") });
  stubMatchMedia();
  for (const fn of [updateEventDraft, updateLiveEvent, setWhosGoing, publishEvent, releaseTickets, getMyEvent]) fn.mockReset();
});

const EVENT: EventRecord = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "neon-static",
  title: "Neon Static",
  // What an organiser's publish needs (lib/listing-requirements.ts), About (the description) included.
  ...LISTING_READY,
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

const ageSelect = () => screen.getByRole("combobox", { name: "Age limit" }) as HTMLSelectElement;
const whosGoing = () => screen.getByRole("switch", { name: "Show who’s going" });
const saveDraft = () => fireEvent.submit(document.querySelector("form") as HTMLFormElement);

describe("Manage event — Age limit", () => {
  it("offers Not set, All ages, 15+, 16+ and 18+, and a draft's save sends the choice", async () => {
    updateEventDraft.mockResolvedValue({ ...EVENT, ageRestriction: "18_plus" });
    renderManage({ ageRestriction: undefined });
    expect([...ageSelect().options].map((o) => o.text)).toEqual(["Not set", "All ages", "15+", "16+", "18+"]);
    expect(ageSelect()).toHaveValue("");
    // A draft needs one to publish, and the hint says so.
    expect(ageSelect()).toHaveAccessibleDescription("Needed to publish. Choose All ages if anyone can come.");
    fireEvent.change(ageSelect(), { target: { value: "18_plus" } });
    saveDraft();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({ ageRestriction: "18_plus", sections: null });
  });

  it("can only be relaxed once tickets have sold", () => {
    renderManage({ ageRestriction: "16_plus", ticketsSold: { ga: 3 } });
    const options = Object.fromEntries([...ageSelect().options].map((o) => [o.text, o.disabled]));
    expect(options).toEqual({ "Not set": false, "All ages": false, "15+": false, "16+": false, "18+": true });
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

  it("goes back when the change fails, with the API's words for a 429", async () => {
    setWhosGoing.mockRejectedValueOnce(new Error("Network down"));
    renderManage({ whosGoingShown: true });
    fireEvent.click(whosGoing());
    expect(whosGoing()).toHaveAttribute("aria-checked", "false");
    await waitFor(() => expect(whosGoing()).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByText("Couldn’t change it. Try again.")).toBeInTheDocument();
    expect(whosGoing()).not.toBeDisabled();

    setWhosGoing.mockRejectedValueOnce(new ApiError(429, "Too many changes. Try again in a minute."));
    fireEvent.click(whosGoing());
    await waitFor(() => expect(screen.getByText("Too many changes. Try again in a minute.")).toBeInTheDocument());
    expect(whosGoing()).toHaveAttribute("aria-checked", "true");
    expect(whosGoing()).not.toBeDisabled();
  });

  it("can't be changed while the page is saving", async () => {
    let finish: (record: EventRecord) => void = () => {};
    updateLiveEvent.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderManage(LIVE);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(whosGoing()).toBeDisabled());
    fireEvent.click(whosGoing());
    expect(setWhosGoing).not.toHaveBeenCalled();
    finish({ ...LIVE, updatedAt: "2026-11-03T00:00:00.000Z" });
    await waitFor(() => expect(whosGoing()).not.toBeDisabled());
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

describe("Manage event — focus around sections", () => {
  it("Back to event goes back to the section's row; Remove goes to the next row, else the + button back for it", async () => {
    renderManage();
    fireEvent.click(screen.getByRole("button", { name: "+ Lineup" }));
    fireEvent.click(screen.getByRole("button", { name: "+ Playlist" }));
    const lineupRow = () => document.querySelector<HTMLElement>("[data-field-row='Lineup']");
    const playlistRow = () => document.querySelector<HTMLElement>("[data-field-row='Playlist']");
    // The Playlist panel is open; Back to event closes it, back to its row (its "+ Playlist" is gone).
    fireEvent.click(within(document.querySelector("[data-section-fields='playlist']")?.closest("dialog") as HTMLElement).getByRole("button", { name: "Back to event" }));
    await waitFor(() => expect(playlistRow()).toHaveFocus());
    // Remove the lineup: on to the next section's row.
    fireEvent.click(lineupRow() as HTMLElement);
    fireEvent.click(within(document.querySelector("[data-section-fields='lineup']") as HTMLElement).getByRole("button", { name: "Remove this section" }));
    await waitFor(() => expect(playlistRow()).toHaveFocus());
    expect(lineupRow()).toBeNull();
    // Remove the last one: to its "+ Playlist", back on the page.
    fireEvent.click(playlistRow() as HTMLElement);
    fireEvent.click(within(document.querySelector("[data-section-fields='playlist']") as HTMLElement).getByRole("button", { name: "Remove this section" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "+ Playlist" })).toHaveFocus());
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
  it("after publishing here, the first save is made against the published version", async () => {
    updateEventDraft.mockResolvedValue({ ...EVENT, updatedAt: "2026-10-21T00:00:00.000Z" });
    publishEvent.mockResolvedValue({ ...LIVE, slug: "neon-static", updatedAt: "2026-10-22T00:00:00.000Z" });
    updateLiveEvent.mockResolvedValue({ ...LIVE, updatedAt: "2026-10-23T00:00:00.000Z" });
    renderManage();
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(publishEvent).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateLiveEvent).toHaveBeenCalledTimes(1));
    expect(updateLiveEvent.mock.calls[0][1].expectedUpdatedAt).toBe("2026-10-22T00:00:00.000Z");
  });

  it("just published: says what can still change here (its Save changes is there), and what to contact Sheltüh for", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    publishEvent.mockResolvedValue(LIVE);
    renderManage();
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish now" }));
    const outcome = await screen.findByRole("group", { name: "Published" });
    expect(outcome).toHaveTextContent(
      "You can still edit the description and a few other details here. To change its name, photo, date, venue, prices or refunds, contact Sheltüh.",
    );
    expect(outcome).not.toHaveTextContent("can’t be edited");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
  });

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
      // As on screen (a live event's summary and access details can change too).
      summary: LISTING_READY.summary,
      accessDetails: LISTING_READY.accessDetails,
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

  it("a second save is made against the first one's version", async () => {
    updateLiveEvent.mockResolvedValueOnce({ ...LIVE, updatedAt: "2026-11-03T00:00:00.000Z" });
    updateLiveEvent.mockResolvedValueOnce({ ...LIVE, updatedAt: "2026-11-04T00:00:00.000Z" });
    renderManage(LIVE);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByText("Saved. Your event page shows the changes now.")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateLiveEvent).toHaveBeenCalledTimes(2));
    expect(updateLiveEvent.mock.calls[0][1].expectedUpdatedAt).toBe("2026-11-01T00:00:00.000Z");
    expect(updateLiveEvent.mock.calls[1][1].expectedUpdatedAt).toBe("2026-11-03T00:00:00.000Z");
  });

  it("a Who's going answer that lands after a save never takes the version back", async () => {
    let whosGoingDone: (setting: unknown) => void = () => {};
    setWhosGoing.mockReturnValue(new Promise((resolve) => (whosGoingDone = resolve)));
    updateLiveEvent.mockResolvedValueOnce({ ...LIVE, updatedAt: "2026-11-05T00:00:00.000Z" });
    updateLiveEvent.mockResolvedValueOnce({ ...LIVE, updatedAt: "2026-11-06T00:00:00.000Z" });
    renderManage(LIVE);
    fireEvent.click(whosGoing());
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByText("Saved. Your event page shows the changes now.")).toBeInTheDocument());
    // Who's going's answer is older than the save's.
    whosGoingDone({ eventId: "evt-1", shown: false, locked: false, updatedAt: "2026-11-04T00:00:00.000Z" });
    await waitFor(() => expect(whosGoing()).toHaveAttribute("aria-checked", "false"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateLiveEvent).toHaveBeenCalledTimes(2));
    expect(updateLiveEvent.mock.calls[1][1].expectedUpdatedAt).toBe("2026-11-05T00:00:00.000Z");
  });

  it("after releasing tickets, the event is read again and the save is made against it", async () => {
    releaseTickets.mockResolvedValue({ quantityAvailable: 20, quantitySold: 0 });
    getMyEvent.mockResolvedValue({ ...LIVE, ticketTypes: [{ ...LIVE.ticketTypes[0], quantityAvailable: 20 }], updatedAt: "2026-11-07T00:00:00.000Z" });
    updateLiveEvent.mockResolvedValue({ ...LIVE, updatedAt: "2026-11-08T00:00:00.000Z" });
    renderManage(LIVE);
    const total = document.getElementById("release-ga") as HTMLInputElement;
    fireEvent.change(total, { target: { value: "20" } });
    fireEvent.submit(total.closest("form") as HTMLFormElement);
    await waitFor(() => expect(getMyEvent).toHaveBeenCalledWith("evt-1", expect.any(Function)));
    await waitFor(() => expect(screen.getByText("Released. Now 20 on sale.")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateLiveEvent).toHaveBeenCalledTimes(1));
    expect(updateLiveEvent.mock.calls[0][1].expectedUpdatedAt).toBe("2026-11-07T00:00:00.000Z");
  });

  it("a live save refused with 429 says why and keeps what was typed", async () => {
    updateLiveEvent.mockRejectedValue(new ApiError(429, "Too many saves. Try again in a minute."));
    renderManage(LIVE);
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Five bands." } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByText("Too many saves. Try again in a minute.")).toBeInTheDocument());
    expect(screen.getByLabelText("Description")).toHaveValue("Five bands.");
  });

  it("a line on the ticket that's too long opens the Tickets panel at it (ours, and the API's 400)", async () => {
    renderManage(LIVE);
    const note = document.getElementById("ticketNote") as HTMLInputElement;
    fireEvent.change(note, { target: { value: "x".repeat(700) } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(note).toHaveFocus());
    expect(document.getElementById("panel-live-tickets")).toHaveAttribute("open");
    expect(updateLiveEvent).not.toHaveBeenCalled();

    fireEvent.change(note, { target: { value: "Phones stay in the pouch." } });
    fireEvent.click(within(document.getElementById("panel-live-tickets") as HTMLElement).getByRole("button", { name: "Back to event" }));
    (document.activeElement as HTMLElement | null)?.blur();
    updateLiveEvent.mockRejectedValue(new ApiError(400, "Please fix the highlighted fields.", { ticketNote: "Keep it shorter." }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(note).toHaveAccessibleDescription(expect.stringContaining("Keep it shorter.")));
    await waitFor(() => expect(note).toHaveFocus());
    expect(document.getElementById("panel-live-tickets")).toHaveAttribute("open");
  });

  it("isn't offered once the event has ended", () => {
    renderManage({ ...LIVE, startsAt: "2026-03-06T09:00:00.000Z", endsAt: "2026-03-06T12:30:00.000Z" });
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Age limit" })).toBeNull();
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
