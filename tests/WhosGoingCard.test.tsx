// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventDetailsView from "@/components/EventDetailsView";
import { ApiError } from "@/lib/api/client";
import type { GoingAttendee, MyGoingStatus, ProfileRecord } from "@/lib/api/types";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { getSampleGoing } from "@/lib/sample-going";
import { sampleEvents } from "@/lib/sample-events";
import type { SheltuhEvent } from "@/lib/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * The event page's Who's going row (the owner's event mock): the count, up to five faces, "{N}
 * going", and I'm going for a ticket holder, all from WhosGoingProvider's one load (nothing invented).
 */

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));

const api = {
  getGoingSummary: vi.fn(),
  getMyGoingStatus: vi.fn(),
  listGoingAttendees: vi.fn(),
  setGoing: vi.fn(),
  getMyProfile: vi.fn(),
};
vi.mock("@/lib/api/going", () => ({
  getGoingSummary: (...args: unknown[]) => api.getGoingSummary(...args),
  getMyGoingStatus: (...args: unknown[]) => api.getMyGoingStatus(...args),
  listGoingAttendees: (...args: unknown[]) => api.listGoingAttendees(...args),
  setGoing: (...args: unknown[]) => api.setGoing(...args),
  unsetGoing: vi.fn(),
}));
vi.mock("@/lib/api/profiles", () => ({
  getMyProfile: (...args: unknown[]) => api.getMyProfile(...args),
  saveMyProfile: vi.fn(),
  deleteMyProfile: vi.fn(),
  // No photos load in jsdom: every face falls back to initials.
  fetchAvatar: () => Promise.reject(new Error("no photos in tests")),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
  for (const fn of Object.values(api)) fn.mockReset();
});

const DEMO_EVENT = sampleEvents.find((e) => e.slug === "neon-static") as SheltuhEvent;
const LIVE_EVENT: SheltuhEvent = { ...DEMO_EVENT, id: "evt-live-1", organiserId: "org-1" };

const PROFILE: ProfileRecord = {
  displayName: "Mia T.",
  suspended: false,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
};

function people(n: number): GoingAttendee[] {
  return Array.from({ length: n }, (_, i) => ({
    attendeeId: `p-${i}`,
    displayName: `Person ${String.fromCharCode(65 + i)}.`,
    isYou: false,
  }));
}

function member({
  count,
  attendees,
  me = { going: false, eligible: false, hasProfile: true },
  profile = PROFILE,
}: {
  count: number;
  attendees: GoingAttendee[];
  me?: MyGoingStatus;
  profile?: ProfileRecord | null;
}) {
  api.getGoingSummary.mockResolvedValue({ count: count < 3 ? 0 : count, countHidden: count < 3, closed: false });
  api.getMyGoingStatus.mockResolvedValue(me);
  api.listGoingAttendees.mockResolvedValue({ items: attendees });
  if (profile) api.getMyProfile.mockResolvedValue(profile);
  else api.getMyProfile.mockRejectedValue(new ApiError(404, "No profile."));
}

function renderEvent(event: SheltuhEvent, auth: AuthContextValue = fakeAuthValue({ email: "mia@example.com" })) {
  return render(
    <FakeAuthProvider value={auth}>
      <EventDetailsView event={event} demo={!event.organiserId} />
    </FakeAuthProvider>,
  );
}

const signedOut = () => fakeAuthValue({ status: "signed-out", email: undefined, accessToken: undefined });

/** The row: a region named by its own first line (the count, "Who’s going?" or "You’re going"). */
async function card() {
  return waitFor(() => {
    const region = document.querySelector<HTMLElement>("[data-whos-going-card]");
    if (!region) throw new Error("no Who's going row yet");
    return region;
  });
}
const noCard = () => expect(document.querySelector("[data-whos-going-card]")).toBeNull();

describe("Who's going? card", () => {
  it("is a labelled section after Save and Share (on the photo) and the organiser (before the tickets): a plain row with no link", async () => {
    member({ count: 42, attendees: people(5) });
    renderEvent(LIVE_EVENT);
    const region = await card();
    // A region named "Who’s going:" (sr-only) and its visible first line (aria-labelledby: what it is, never said
    // twice; no extra heading); the row
    // itself leads with the count (the owner's event mock).
    expect(screen.getByRole("region", { name: "Who’s going: 42 going" })).toBe(region);
    expect(region).not.toHaveAttribute("aria-label");
    expect(within(region).queryByRole("heading")).toBeNull();
    expect(region).toHaveTextContent("42 going");
    // Live: no "(sample)".
    expect(region).not.toHaveTextContent("sample");
    // Just the faces and the words: no link of its own (owner, 24 Dec 2026).
    expect(within(region).queryByRole("link")).toBeNull();
    // A plain row, no panel (owner, 24 Dec 2026), and no photo.
    expect(region.className).not.toMatch(/\bbg-|\bborder/);
    expect(region.querySelector("img")).toBeNull();

    // Reading order: Save and Share on the photo (owner, 27 Nov 2026: Option A), Hosted by as the title's byline (owner,
    // 27 Nov 2026), then this row, then the tickets. From lg the panel is drawn after this row (CSS order), as in the mock.
    const organiser = document.querySelector("[data-organiser-avatar]");
    const actions = document.querySelector("[data-event-actions]");
    const tickets = screen.getByRole("heading", { name: "Choose your tickets" });
    if (!actions || !organiser) throw new Error("no actions row or organiser");
    expect(actions.compareDocumentPosition(organiser) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(organiser.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region.compareDocumentPosition(tickets) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector("[data-ticket-panel]")).toHaveClass("lg:order-last");
  });

  it("shows up to five faces from the names already sent, and no +N", async () => {
    member({ count: 42, attendees: people(7) });
    renderEvent(LIVE_EVENT);
    const region = await card();
    await waitFor(() => expect(region.querySelectorAll("[data-going-face]")).toHaveLength(5));
    expect(region.querySelector("[data-going-rest]")).toBeNull();
  });

  it("puts the viewer first when they're going, and counts them among the faces", async () => {
    member({ count: 5, attendees: people(4), me: { going: true, eligible: true, hasProfile: true } });
    renderEvent(LIVE_EVENT);
    const region = await card();
    await waitFor(() => expect(region.querySelector("[data-going-faces]")).not.toBeNull());
    const faces = region.querySelector("[data-going-faces]");
    // "You" (initials, orange) plus the four others: five in all.
    expect(faces?.children).toHaveLength(5);
    expect(faces?.children[0]).toHaveTextContent("MT");
    // Already going: nothing to press.
    expect(within(region).queryByRole("link", { name: "I’m going" })).toBeNull();
  });

  it("says I'm going to a member who can add themselves and hasn't, even under three going", async () => {
    member({ count: 2, attendees: people(1), me: { going: false, eligible: true, hasProfile: true } });
    renderEvent(LIVE_EVENT);
    const region = await card();
    const going = await within(region).findByRole("link", { name: "I’m going" });
    // The one action, so it's the rules' Secondary button M.
    expect(going).toHaveClass("btn", "btn-outline");
    // To the panel, where the existing opt-in is.
    expect(going).toHaveAttribute("href", "#whos-going");
    // No number under three: the question instead.
    expect(region.querySelector("[data-going-count]")).toBeNull();
    expect(region.querySelector("[data-going-empty]")).toHaveTextContent(/^Who’s going\?/);
  });

  it("I'm going is one tap with a profile: it presses the panel's own button, where the list then shows", async () => {
    member({ count: 9, attendees: people(3), me: { going: false, eligible: true, hasProfile: true } });
    renderEvent(LIVE_EVENT);
    const region = await card();
    const going = await within(region).findByRole("link", { name: "I’m going" });
    // Who sees them, before the press.
    const who = "Signed-in members will see your display name. Others going can send you a message request.";
    expect(going).toHaveAccessibleDescription(who);
    api.setGoing.mockResolvedValue({ going: true, eligible: true, hasProfile: true });
    const optIn = await screen.findByRole("button", { name: "I’m going" });
    fireEvent.click(going);
    expect(optIn).toHaveFocus();
    expect(api.setGoing).toHaveBeenCalledTimes(1);
    expect(await within(region).findByText("10 going")).toBeInTheDocument();
    expect(region).not.toHaveTextContent(who);
    expect(within(region).queryByRole("link", { name: "I’m going" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop showing me" })).toBeInTheDocument();
  });

  it("without a profile it opens the form, and adds nobody", async () => {
    member({ count: 9, attendees: people(3), me: { going: false, eligible: true, hasProfile: false }, profile: null });
    renderEvent(LIVE_EVENT);
    const region = await card();
    const going = await within(region).findByRole("link", { name: "I’m going" });
    // Nobody's listed by this press, and the form says who'd see them.
    expect(region).not.toHaveTextContent("Signed-in members will see");
    fireEvent.click(going);
    const form = screen.getByRole("form", { name: "Add yourself to who’s going" });
    expect(within(form).getByRole("checkbox")).not.toBeChecked();
    expect(api.setGoing).not.toHaveBeenCalled();
  });

  it("isn't I'm going for someone who isn't eligible, or for a suspended member", async () => {
    member({ count: 9, attendees: people(3), me: { going: false, eligible: false, hasProfile: true } });
    renderEvent(LIVE_EVENT);
    let region = await card();
    await waitFor(() => expect(region.querySelectorAll("[data-going-face]")).toHaveLength(3));
    expect(within(region).queryByRole("link", { name: "I’m going" })).toBeNull();
    cleanup();

    member({ count: 9, attendees: people(3), me: { going: false, eligible: true, hasProfile: true }, profile: { ...PROFILE, suspended: true } });
    renderEvent(LIVE_EVENT);
    region = await card();
    expect(within(region).queryByRole("link", { name: "I’m going" })).toBeNull();
  });

  it("links a face to the member's profile only when they made it visible", async () => {
    const attendees: GoingAttendee[] = [
      { attendeeId: "a", displayName: "Ana K.", isYou: false, profileId: "prof-ana", hasAvatar: false },
      { attendeeId: "b", displayName: "Ben L.", isYou: false },
      { attendeeId: "c", displayName: "Cy M.", isYou: false },
    ];
    member({ count: 3, attendees });
    renderEvent(LIVE_EVENT);
    const region = await card();
    const profile = await within(region).findByRole("link", { name: "Ana K.’s profile" });
    expect(profile).toHaveAttribute("href", "/members/prof-ana");
    // The others are decorative.
    expect(within(region).getAllByRole("link")).toHaveLength(1);
  });

  it("signed out: the count only, no faces and no +N (the API sends no names)", async () => {
    api.getGoingSummary.mockResolvedValue({ count: 14, countHidden: false, closed: false });
    renderEvent(LIVE_EVENT, signedOut());
    const region = await card();
    expect(region).toHaveTextContent("14 going");
    expect(region.querySelector("[data-going-faces]")).toBeNull();
    expect(region.querySelector("[data-going-rest]")).toBeNull();
    // Its one link: to sign in, and back.
    expect(within(region).getAllByRole("link")).toEqual([within(region).getByRole("link", { name: "I’m going" })]);
  });

  it("faces are rounded squares (the app's Avatar stack), ringed in the page’s colour and 4px over each other (two-letter initials stay whole)", async () => {
    member({ count: 42, attendees: people(5) });
    renderEvent(LIVE_EVENT);
    const region = await card();
    await waitFor(() => expect(region.querySelectorAll("[data-going-face]")).toHaveLength(5));
    const faces = Array.from(region.querySelectorAll<HTMLElement>("[data-going-face]"));
    for (const [i, face] of faces.entries()) {
      expect(face).toHaveClass("rounded-dot", "ring-2", "ring-background");
      expect(face).not.toHaveClass("rounded-full");
      if (i > 0) expect(face).toHaveClass("-ml-1");
      // The initials inside are the same square, never a circle.
      expect(face.querySelector(".rounded-full")).toBeNull();
      expect(face.querySelector(".rounded-dot")).not.toBeNull();
    }
    // Five faces: no filler.
    expect(region.querySelector("[data-going-filler]")).toBeNull();
  });

  it("nobody going (signed out): never '0 going', but three brand squares, and 'Who’s going?'", async () => {
    api.getGoingSummary.mockResolvedValue({ count: 0, countHidden: true, closed: false });
    renderEvent(LIVE_EVENT, signedOut());
    const region = await card();
    expect(region.querySelector("[data-going-count]")).toBeNull();
    expect(region.querySelector("[data-going-empty]")).toHaveTextContent(/^Who’s going\?$/);
    expect(region).not.toHaveTextContent(/\d+ going/);
    const tiles = Array.from(region.querySelectorAll("[data-going-filler='brand']"));
    expect(tiles).toHaveLength(3);
    for (const [i, tile] of tiles.entries()) {
      expect(tile).toHaveClass("size-8", "rounded-dot", "ring-background");
      expect(tile).toHaveAttribute("aria-hidden", "true");
      if (i > 0) expect(tile).toHaveClass("-ml-1");
    }
    expect(within(region).getAllByRole("link")).toEqual([within(region).getByRole("link", { name: "I’m going" })]);
    // Named by that line alone (it says what it is), once.
    expect(screen.getByRole("region", { name: "Who’s going?" })).toBe(region);
  });

  it.each([1, 2])("%i going (signed in, no number): their faces, filled out to three squares, and who they are for screen readers", async (n) => {
    member({ count: n, attendees: people(n) });
    renderEvent(LIVE_EVENT);
    const region = await card();
    await waitFor(() => expect(region.querySelectorAll("[data-going-face]")).toHaveLength(n));
    expect(region.querySelectorAll("[data-going-filler]")).toHaveLength(3 - n);
    // The first filler square follows on from the faces (4px over the last).
    expect(region.querySelector("[data-going-filler]")).toHaveClass("-ml-1");
    expect(region.querySelector("[data-going-count]")).toBeNull();
    const empty = region.querySelector("[data-going-empty]");
    expect(empty).toHaveTextContent(n === 1 ? "Who’s going? Going: Person A." : "Who’s going? Going: Person A. and Person B.");
    expect(empty?.querySelector(".sr-only")).not.toBeNull();
    expect(region).not.toHaveTextContent(/\d+ going/);
  });

  it("the viewer going, with no number to show: their own square first, then the filler, and 'You’re going'", async () => {
    member({ count: 1, attendees: [], me: { going: true, eligible: true, hasProfile: true } });
    renderEvent(LIVE_EVENT);
    const region = await card();
    await waitFor(() => expect(region.querySelector("[data-going-empty]")).toHaveTextContent(/^You’re going/));
    const stack = region.querySelector("[data-going-stack]") as HTMLElement;
    expect(stack.querySelector("[data-going-faces]")).toHaveTextContent("MT");
    expect(stack.querySelectorAll("[data-going-filler]")).toHaveLength(2);
    expect(region).not.toHaveTextContent(/\d+ going/);
    expect(screen.getByRole("region", { name: "Who’s going: You’re going" })).toBe(region);
    // Only their own square, so nothing more to say for screen readers.
    expect(region.querySelector("[data-going-empty] .sr-only")).toBeNull();
    // Their orange square is followed by the black, then the cream square: no second orange beside it.
    const tiles = Array.from(stack.querySelectorAll("[data-going-filler='brand']"));
    expect(tiles[0]).toHaveClass("bg-foreground");
    expect(tiles[1]).toHaveClass("bg-brand-cream");
    for (const tile of tiles) expect(tile).not.toHaveClass("bg-signal");
  });

  it("the viewer going with others, and no number: 'You’re going', then the others for screen readers ('Also going')", async () => {
    member({ count: 2, attendees: people(1), me: { going: true, eligible: true, hasProfile: true } });
    renderEvent(LIVE_EVENT);
    const region = await card();
    const empty = await waitFor(() => {
      const line = region.querySelector("[data-going-empty]");
      if (!line?.querySelector(".sr-only")) throw new Error("no summary yet");
      return line;
    });
    expect(empty).toHaveTextContent("You’re going Also going: Person A.");
    expect(empty).not.toHaveTextContent(/Going: you/);
    // Person A's square is last before the filler: the brand squares start as usual (cream first).
    expect(region.querySelector("[data-going-filler='brand']")).toHaveClass("bg-brand-cream");
  });

  it("the viewer going, with a count: 'N going' and, for screen readers, 'including you'", async () => {
    member({ count: 5, attendees: people(4), me: { going: true, eligible: true, hasProfile: true } });
    renderEvent(LIVE_EVENT);
    const region = await card();
    await waitFor(() => expect(region.querySelector("[data-going-count]")).toHaveTextContent("5 going, including you"));
    expect(region.querySelector("[data-going-count] .sr-only")).toHaveTextContent(", including you");
    // The region's name: what it is, then the visible count (not "including you", which is said after it).
    expect(screen.getByRole("region", { name: "Who’s going: 5 going" })).toBe(region);
  });

  it("is hidden while loading, on a load error and once closed (as the panel keeps its own states)", async () => {
    renderEvent(LIVE_EVENT, fakeAuthValue({ status: "loading", email: undefined }));
    noCard();
    cleanup();

    api.getGoingSummary.mockReset();
    api.getGoingSummary.mockRejectedValue(new ApiError(500, "boom"));
    renderEvent(LIVE_EVENT, signedOut());
    await screen.findByText("Couldn't load who's going.", { selector: "div" });
    noCard();
    cleanup();

    api.getGoingSummary.mockReset();
    api.getGoingSummary.mockResolvedValue({ count: 0, countHidden: false, closed: true });
    renderEvent(LIVE_EVENT, signedOut());
    await waitFor(() => expect(document.getElementById("whos-going")).toBeNull());
    noCard();
  });

  it("demo: the sample count, labelled, with the sample names' faces and no API call", async () => {
    renderEvent(DEMO_EVENT, signedOut());
    const sample = getSampleGoing(DEMO_EVENT.id);
    const region = await card();
    expect(region).toHaveTextContent(`${sample.count} going (sample)`);
    expect(region.querySelectorAll("[data-going-face]")).toHaveLength(5);
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  it("isn't on an external event (no Who's Going there)", async () => {
    const external = sampleEvents.find((e) => e.ticketingMode === "external");
    if (!external) throw new Error("no external sample");
    renderEvent(external, signedOut());
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument());
    noCard();
  });
});
