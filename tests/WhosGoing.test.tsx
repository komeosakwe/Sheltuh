// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventDetailsView from "@/components/EventDetailsView";
import { ApiError } from "@/lib/api/client";
import type { GoingAttendee, MyGoingStatus, Paginated, ProfileRecord } from "@/lib/api/types";
import { SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { howItWorksSteps } from "@/components/whos-going/HowItWorks";
import { getSampleGoing } from "@/lib/sample-going";
import { sampleEvents } from "@/lib/sample-events";
import type { SheltuhEvent } from "@/lib/types";
import { callsTokenFirst, fakeAuthValue, FakeAuthProvider, switchableSession } from "./test-utils/fakeAuth";

// Live mode is on for the whole file; demo is a sample event with no organiser
// (the same gate TicketSelector uses), so it must still make no API calls.
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));

const api = {
  getGoingSummary: vi.fn(),
  getMyGoingStatus: vi.fn(),
  listGoingAttendees: vi.fn(),
  setGoing: vi.fn(),
  unsetGoing: vi.fn(),
  getMyProfile: vi.fn(),
  saveMyProfile: vi.fn(),
  deleteMyProfile: vi.fn(),
  createCheckoutSession: vi.fn(),
};
vi.mock("@/lib/api/going", () => ({
  getGoingSummary: (...args: unknown[]) => api.getGoingSummary(...args),
  getMyGoingStatus: (...args: unknown[]) => api.getMyGoingStatus(...args),
  listGoingAttendees: (...args: unknown[]) => api.listGoingAttendees(...args),
  setGoing: (...args: unknown[]) => api.setGoing(...args),
  unsetGoing: (...args: unknown[]) => api.unsetGoing(...args),
}));
vi.mock("@/lib/api/profiles", () => ({
  getMyProfile: (...args: unknown[]) => api.getMyProfile(...args),
  saveMyProfile: (...args: unknown[]) => api.saveMyProfile(...args),
  deleteMyProfile: (...args: unknown[]) => api.deleteMyProfile(...args),
}));
vi.mock("@/lib/api/orders", () => ({
  createCheckoutSession: (...args: unknown[]) => api.createCheckoutSession(...args),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  // The sample events are dated Sept–Nov 2026, and an ended demo event's Who's Going is closed (V4) and
  // has no buy bar (A7): read them before they end, whatever the real clock says. Only Date is faked.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
  for (const fn of Object.values(api)) fn.mockReset();
});

function sample(slug: string): SheltuhEvent {
  const event = sampleEvents.find((e) => e.slug === slug);
  if (!event) throw new Error(`Fixture event not found: ${slug}`);
  return event;
}
const DEMO_EVENT = sample("neon-static");
const LIVE_EVENT: SheltuhEvent = { ...DEMO_EVENT, id: "evt-live-1", organiserId: "org-1" };

const PROFILE: ProfileRecord = {
  displayName: "Mia T.",
  suspended: false,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
};

function people(n: number, prefix = "Person"): GoingAttendee[] {
  return Array.from({ length: n }, (_, i) => ({
    attendeeId: `${prefix}-${i}`,
    displayName: `${prefix} ${String.fromCharCode(65 + (i % 26))}.`,
    isYou: false,
  }));
}

/** The public summary as the API sends it: under three, the count is withheld (sent as 0). */
function summary(count: number) {
  const countHidden = count < 3;
  return { count: countHidden ? 0 : count, closed: false, countHidden };
}

function status(overrides: Partial<MyGoingStatus> = {}): MyGoingStatus {
  return { going: false, eligible: false, hasProfile: false, ...overrides };
}

/** Sets up the live API for a signed-in member. */
function member({
  count = 5,
  attendees = people(5),
  nextCursor,
  me = status(),
  profile = null,
}: {
  count?: number;
  attendees?: GoingAttendee[];
  nextCursor?: string;
  me?: MyGoingStatus;
  profile?: ProfileRecord | null;
} = {}) {
  api.getGoingSummary.mockResolvedValue(summary(count));
  api.getMyGoingStatus.mockResolvedValue(me);
  api.listGoingAttendees.mockResolvedValue({ items: attendees, nextCursor } satisfies Paginated<GoingAttendee>);
  if (profile) api.getMyProfile.mockResolvedValue(profile);
  else api.getMyProfile.mockRejectedValue(new ApiError(404, "You haven't set up a profile yet."));
}

function renderEvent(event: SheltuhEvent, auth: AuthContextValue = fakeAuthValue({ email: "mia@example.com" })) {
  return render(
    <FakeAuthProvider value={auth}>
      <EventDetailsView event={event} demo={!event.organiserId} />
    </FakeAuthProvider>,
  );
}

const signedOut = () => fakeAuthValue({ status: "signed-out", email: undefined, accessToken: undefined });

async function panel() {
  const region = await screen.findByRole("region", { name: "Who's going" });
  await waitFor(() => expect(region.closest("#whos-going")).not.toHaveAttribute("aria-busy"));
  return region;
}

function liveRegion(region: HTMLElement) {
  return within(region).getByRole("status");
}

/**
 * The Who's going? card under Save and Share (owner's mockup, 8 Nov 2026; it replaced the "14 going"
 * link there): "14 people are going", or in the demo "20 people are going (sample)".
 */
/** The Who's going row (a region named by its visible first line: the count, "Who’s going?" or "You’re going"). */
function summaryCard() {
  return document.querySelector<HTMLElement>("[data-whos-going-card]");
}

/**
 * Opens the full list ("See who's going"): the panel is collapsed to a preview
 * by default (docs/design/mobile-redesign.md §6.4.2).
 */
function openList(region: HTMLElement) {
  const toggle = within(region).getByRole("button", { name: "See who’s going" });
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
}

function names(region: HTMLElement) {
  const list = within(region).queryByRole("list", { name: "People going" });
  return list ? within(list).getAllByRole("listitem").map((li) => li.textContent) : [];
}

// Refinement (22 Oct 2026): the step-by-step left the home's band and lives here, where you act on it.
describe("Who's Going — how it works, in the panel", () => {
  it("is a closed native disclosure at the panel's foot, with the accurate steps in the order access opens up", async () => {
    renderEvent(DEMO_EVENT, signedOut());
    const region = await panel();
    const details = region.querySelector("details[data-how-it-works]");
    if (!(details instanceof HTMLDetailsElement)) throw new Error("no How it works disclosure");
    expect(details.open).toBe(false);
    const summary = details.querySelector("summary");
    expect(summary).toHaveTextContent("How Who’s Going works");
    // A 44px target with the page's focus ring (no outline override).
    expect(summary).toHaveClass("min-h-11");
    expect(summary?.className).not.toMatch(/outline-none/);
    const steps = within(details as HTMLElement).getAllByRole("listitem", { hidden: true }).map((li) => li.textContent);
    expect(steps).toEqual(howItWorksSteps());
    // The facts: the count from three, names and faces with a free verified profile (no ticket),
    // adding yourself without one, so the list isn't of ticket holders, messaging once on the list.
    expect(steps[0]).toMatch(/three people/);
    expect(steps[1]).toMatch(/free profile and a verified email/);
    expect(steps[2]).toBe("You can add yourself without a ticket, but you’ll need one to get in.");
    expect(howItWorksSteps(true)[2]).toMatch(/^Add yourself with a ticket/);
    expect(steps[3]).toMatch(/message others going/);
  });

  it("isn't shown for an external event (no Who's Going there)", async () => {
    const external = sampleEvents.find((e) => e.ticketingMode === "external");
    if (!external) throw new Error("no external sample");
    const { container } = renderEvent(external, signedOut());
    await act(async () => {});
    expect(container.querySelector("[data-how-it-works]")).toBeNull();
  });
});

describe("Who's Going — demo", () => {
  it("shows the fixed sample names and count, with opting in disabled, and never calls the API", async () => {
    renderEvent(DEMO_EVENT, signedOut());
    const sampleData = getSampleGoing(DEMO_EVENT.id);
    const region = await panel();
    openList(region);

    expect(within(region).getByText(String(sampleData.count)).closest("p")).toHaveTextContent(
      `${sampleData.count} going`,
    );
    expect(names(region)).toHaveLength(6);
    expect(names(region)[0]).toContain(sampleData.attendees[0].displayName);
    const add = within(region).getByRole("button", { name: "I’m going" });
    expect(add).toBeDisabled();
    // The shared button and its disabled style (brand-direction-one.md §6.1), not a one-off.
    expect(add).toHaveClass("btn");
    // Secondary M, 48px (Round 2), as the live buttons.
    expect(add.className).not.toMatch(/btn-(sm|lg)/);
    expect(within(region).getByRole("note")).toHaveTextContent("Sample names.");
    const card = summaryCard();
    if (!card) throw new Error("no Who's going? card");
    // The row is just the faces and the count (owner, 24 Dec 2026).
    expect(within(card).queryByRole("link")).toBeNull();
    // A demo count is labelled as a sample (docs/design/mobile-redesign.md, Refinement 22 Oct 2026).
    expect(card).toHaveTextContent(`${sampleData.count} going (sample)`);
    // The first five sample names' faces (the owner's event mock), and no "+N".
    expect(card.querySelectorAll("[data-going-face]")).toHaveLength(5);
    expect(card.querySelector("[data-going-rest]")).toBeNull();

    // "Show more" works locally.
    fireEvent.click(within(region).getByRole("button", { name: "Show more" }));
    const shown = Math.min(18, sampleData.count);
    expect(names(region)).toHaveLength(shown);
    expect(liveRegion(region)).toHaveTextContent(`${shown - 6} more names shown.`);
    expect(document.activeElement).toHaveTextContent(sampleData.attendees[6].displayName);

    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  // V4 (visual QA, 22 Oct 2026): the demo kept showing an ended event's sample list. The live API
  // closes a list once the event has ended (endsAt, or startsAt with no end); the demo now does too.
  it("closes once the event has ended, as live does: no panel, no card, still no API call", () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    renderEvent(DEMO_EVENT, signedOut());
    expect(screen.queryByRole("region", { name: "Who's going" })).toBeNull();
    expect(summaryCard()).toBeNull();
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });

  it("an event with no end time closes once it has started", () => {
    const start = Date.parse(DEMO_EVENT.startsAt);
    vi.setSystemTime(new Date(start - 60_000));
    renderEvent({ ...DEMO_EVENT, endsAt: undefined }, signedOut());
    expect(screen.getByRole("region", { name: "Who's going" })).toBeInTheDocument();
    cleanup();
    vi.setSystemTime(new Date(start + 60_000));
    renderEvent({ ...DEMO_EVENT, endsAt: undefined }, signedOut());
    expect(screen.queryByRole("region", { name: "Who's going" })).toBeNull();
  });
});

describe("Who's Going — loading and errors", () => {
  it("shows a busy loading state while auth resolves, without calling the API or showing a number", () => {
    renderEvent(LIVE_EVENT, fakeAuthValue({ status: "loading", email: undefined }));
    const wrapper = document.getElementById("whos-going");
    expect(wrapper).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Loading who’s going…")).toBeInTheDocument();
    expect(summaryCard()).toBeNull();
    expect(api.getGoingSummary).not.toHaveBeenCalled();
  });

  it("shows and announces a load error, and Try again reloads", async () => {
    api.getGoingSummary.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderEvent(LIVE_EVENT, signedOut());
    const region = await panel();
    await within(region).findByText("Couldn't load who's going.", { selector: "div" });
    expect(liveRegion(region)).toHaveTextContent("Couldn't load who's going.");
    expect(summaryCard()).toBeNull();

    api.getGoingSummary.mockResolvedValueOnce(summary(4));
    // The standard Secondary M (48px), not a small button stretched to 44.
    const retry = within(region).getByRole("button", { name: "Try again" });
    expect(retry).toHaveClass("btn", "btn-outline");
    expect(retry.className).not.toMatch(/btn-sm|min-h-11/);
    fireEvent.click(retry);
    await waitFor(() => expect(within(region).getByText("4").closest("p")).toHaveTextContent("4 going"));
    expect(api.getGoingSummary).toHaveBeenCalledTimes(2);
    expect(liveRegion(region)).toBeEmptyDOMElement();
  });

  it("isn't shown at all once closed (ended or switched off)", async () => {
    api.getGoingSummary.mockResolvedValue({ count: 0, closed: true, countHidden: false });
    renderEvent(LIVE_EVENT, signedOut());
    await waitFor(() => expect(api.getGoingSummary).toHaveBeenCalled());
    await waitFor(() => expect(document.getElementById("whos-going")).toBeNull());
    expect(summaryCard()).toBeNull();
    // Tickets are unaffected.
    expect(screen.getByRole("heading", { name: "Choose your tickets" })).toBeInTheDocument();
  });
});

describe("Who's Going — signed out", () => {
  it("shows the count only (no names are requested), and I'm going goes to sign in and back to this section", async () => {
    api.getGoingSummary.mockResolvedValue(summary(14));
    renderEvent(LIVE_EVENT, signedOut());
    const region = await panel();

    expect(within(region).getByText("14").closest("p")).toHaveTextContent("14 going");
    // The names list (the panel also holds "How Who's Going works", an ordered list of steps).
    expect(within(region).queryByRole("list", { name: "People going" })).toBeNull();
    const signIn = `/login?next=${encodeURIComponent(`/events/${LIVE_EVENT.slug}#whos-going`)}`;
    const going = within(region).getByRole("link", { name: "I’m going" });
    expect(going).toHaveAttribute("href", signIn);
    expect(going).toHaveAccessibleDescription("Sign in to add yourself and see who’s going.");
    // And beside the ticket panel (from lg), the same way.
    expect(within(summaryCard() as HTMLElement).getByRole("link", { name: "I’m going" })).toHaveAttribute("href", signIn);
    // Signed out the API sends no names: the count, no faces and no "+N".
    expect(summaryCard()).toHaveTextContent("14 going");
    expect(summaryCard()?.querySelector("[data-going-faces]")).toBeNull();
    expect(summaryCard()?.querySelector("[data-going-rest]")).toBeNull();
    expect(api.getGoingSummary).toHaveBeenCalledWith(LIVE_EVENT.id);
    expect(api.listGoingAttendees).not.toHaveBeenCalled();
    expect(api.getMyGoingStatus).not.toHaveBeenCalled();
  });

  it("shows no number anywhere when the API withholds it (under three), and invites people to be first", async () => {
    api.getGoingSummary.mockResolvedValue(summary(2));
    renderEvent(LIVE_EVENT, signedOut());
    const region = await panel();
    expect(region).not.toHaveTextContent(/\d/);
    // The row by the facts is still there (owner, 21 Dec 2026): never empty, never a number.
    expect(summaryCard()).not.toHaveTextContent(/\d/);
    expect(summaryCard()?.querySelector("[data-going-empty]")).toHaveTextContent(/^Who’s going\?$/);
    expect(within(region).queryByText("Be one of the first to add yourself.")).toBeNull();
    expect(within(region).getByRole("link", { name: "I’m going" })).toBeInTheDocument();
  });

  it("while a ticket is needed: offers the names, not I'm going", async () => {
    api.getGoingSummary.mockResolvedValue({ ...summary(14), needsTicket: true });
    renderEvent(LIVE_EVENT, signedOut());
    const region = await panel();
    expect(within(region).getByRole("link", { name: "Sign in to see who’s going" })).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(`/events/${LIVE_EVENT.slug}#whos-going`)}`,
    );
    expect(screen.queryByRole("link", { name: "I’m going" })).toBeNull();
    expect(region).not.toHaveTextContent("without a ticket");
    expect(region).toHaveTextContent("Add yourself with a ticket, if you want.");
  });

  it("with a shown count, doesn't say be one of the first", async () => {
    api.getGoingSummary.mockResolvedValue(summary(3));
    renderEvent(LIVE_EVENT, signedOut());
    const region = await panel();
    expect(within(region).getByText("3").closest("p")).toHaveTextContent("3 going");
    expect(within(region).queryByText("Be one of the first to add yourself.")).toBeNull();
  });
});

describe("Who's Going — signed in", () => {
  it("without a ticket while one is needed: shows names and points to the tickets, booked with their email", async () => {
    member({ count: 5, attendees: people(5), me: status({ needs: "ticket" }) });
    api.getGoingSummary.mockResolvedValue({ ...summary(5), needsTicket: true });
    renderEvent(LIVE_EVENT);
    const region = await panel();
    openList(region);

    expect(names(region)).toHaveLength(5);
    expect(within(region).getByRole("link", { name: "Get a ticket" })).toHaveAttribute("href", "#tickets");
    expect(region).toHaveTextContent("Tickets count when they’re booked with mia@example.com.");
    expect(within(region).queryByRole("button", { name: "I’m going" })).toBeNull();
    const report = within(region).getByRole("link", { name: "Report a name (by email)" });
    expect(report.getAttribute("href")).toMatch(/^mailto:support@sheltuh\.com\.au\?subject=/);
    expect(api.getMyGoingStatus).toHaveBeenCalledWith(LIVE_EVENT.id, expect.any(Function));
  });

  it("shows names but no number when fewer than three are going, and says so when nobody is", async () => {
    member({ count: 2, attendees: people(2) });
    renderEvent(LIVE_EVENT);
    let region = await panel();
    openList(region);
    expect(names(region)).toHaveLength(2);
    expect(within(region).queryByText("2")).toBeNull();
    // The row by the facts is still there (owner, 21 Dec 2026): never empty, never a number.
    expect(summaryCard()).not.toHaveTextContent(/\d/);
    expect(summaryCard()?.querySelector("[data-going-empty]")).toHaveTextContent(/^Who’s going\?/);
    cleanup();

    member({ count: 0, attendees: [] });
    renderEvent(LIVE_EVENT);
    region = await panel();
    expect(within(region).getByText("No one yet.")).toBeInTheDocument();
    // The names list (the panel also holds "How Who's Going works", an ordered list of steps).
    expect(within(region).queryByRole("list", { name: "People going" })).toBeNull();
  });

  it("explains that names need a verified email when the API refuses them (403) and there is a profile", async () => {
    member({ count: 4, profile: PROFILE });
    api.listGoingAttendees.mockReset().mockRejectedValue(new ApiError(403, "Verify your email address first."));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    // The names list (the panel also holds "How Who's Going works", an ordered list of steps).
    expect(within(region).queryByRole("list", { name: "People going" })).toBeNull();
    expect(region).toHaveTextContent("Verify your email to add yourself and see who’s going.");
    expect(within(region).getByText("4").closest("p")).toHaveTextContent("4 going");
  });

  it("adding yourself for the first time shows the names, refused until then, with yours first", async () => {
    member({ count: 5, me: status({ eligible: true }) });
    api.listGoingAttendees.mockReset().mockRejectedValueOnce(new ApiError(403, "Create a profile to see who's going."));
    api.listGoingAttendees.mockResolvedValue({
      items: [{ attendeeId: "me", displayName: "Mia T.", isYou: true }, ...people(5)],
    });
    api.saveMyProfile.mockResolvedValue(PROFILE);
    api.setGoing.mockResolvedValue(status({ going: true, eligible: true, hasProfile: true }));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    expect(within(region).queryByRole("button", { name: "See who’s going" })).toBeNull();
    fireEvent.click(within(region).getByRole("button", { name: "I’m going" }));
    fireEvent.change(within(region).getByLabelText("Display name"), { target: { value: "Mia T." } });
    fireEvent.click(within(region).getByRole("checkbox"));
    fireEvent.click(within(region).getByRole("button", { name: "Show me as going" }));
    const you = (await within(region).findByText("Shown as Mia T.")).closest("li");
    expect(you?.parentElement?.firstElementChild).toBe(you);
    expect(within(region).getByText(people(1)[0].displayName)).toBeInTheDocument();
    expect(document.activeElement).toHaveTextContent("You");
    expect(within(region).getByRole("button", { name: "Stop showing me" })).toBeInTheDocument();
  });

  it("if the names then can't be had, they're still going, and focus is on the way off", async () => {
    member({ count: 5, me: status({ eligible: true }) });
    api.listGoingAttendees.mockReset().mockRejectedValue(new ApiError(403, "Create a profile to see who's going."));
    api.saveMyProfile.mockResolvedValue(PROFILE);
    api.setGoing.mockResolvedValue(status({ going: true, eligible: true, hasProfile: true }));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    fireEvent.click(within(region).getByRole("button", { name: "I’m going" }));
    fireEvent.change(within(region).getByLabelText("Display name"), { target: { value: "Mia T." } });
    fireEvent.click(within(region).getByRole("checkbox"));
    fireEvent.click(within(region).getByRole("button", { name: "Show me as going" }));
    const off = await within(region).findByRole("button", { name: "Stop showing me" });
    await waitFor(() => expect(off).toHaveFocus());
    expect(within(region).queryByRole("alert")).toBeNull();
  });

  describe("a first-time opt-in, with the names refused until there's a profile", () => {
    const VERIFY = "Verify your email";

    async function submitForm() {
      member({ count: 5, me: status({ eligible: true }) });
      api.listGoingAttendees.mockReset().mockRejectedValue(new ApiError(403, "Create a profile to see who's going."));
      api.saveMyProfile.mockResolvedValue(PROFILE);
      renderEvent(LIVE_EVENT);
      const region = await panel();
      fireEvent.click(within(region).getByRole("button", { name: "I’m going" }));
      fireEvent.change(within(region).getByLabelText("Display name"), { target: { value: "Mia T." } });
      fireEvent.click(within(region).getByRole("checkbox"));
      fireEvent.click(within(region).getByRole("button", { name: "Show me as going" }));
      return region;
    }

    it("while it's sent: Adding you…, never to verify an email that is", async () => {
      api.setGoing.mockReturnValue(new Promise(() => {}));
      const region = await submitForm();
      // The form (its button says the same) gives way to the one-tap button once the profile is saved.
      await waitFor(() => expect(within(region).queryByRole("form")).toBeNull());
      expect(within(region).getByRole("button", { name: "Adding you…" })).toBeInTheDocument();
      expect(region).not.toHaveTextContent(VERIFY);
    });

    it.each([
      ["rate-limited", new ApiError(429, "Too many requests. Try again later."), "Too many requests. Try again later."],
      ["a server error", new ApiError(500, "boom"), "Couldn't update that. Try again."],
      ["offline", new TypeError("Failed to fetch"), "Couldn't update that. Try again."],
    ])("if it fails (%s): says so, with one tap left to try again", async (_why, error, message) => {
      api.setGoing.mockRejectedValueOnce(error);
      const region = await submitForm();
      expect(await within(region).findByRole("alert")).toHaveTextContent(message);
      expect(region).not.toHaveTextContent(VERIFY);
      const again = within(region).getByRole("button", { name: "I’m going" });
      await waitFor(() => expect(again).toHaveFocus());
      api.setGoing.mockResolvedValue(status({ going: true, eligible: true, hasProfile: true }));
      fireEvent.click(again);
      expect(await within(region).findByRole("button", { name: "Stop showing me" })).toBeInTheDocument();
      expect(api.saveMyProfile).toHaveBeenCalledTimes(1);
    });

    it("if the names can't be had after it, taking themselves off brings the button back", async () => {
      api.setGoing.mockResolvedValue(status({ going: true, eligible: true, hasProfile: true }));
      api.unsetGoing.mockResolvedValue(status({ eligible: true, hasProfile: true }));
      const region = await submitForm();
      fireEvent.click(await within(region).findByRole("button", { name: "Stop showing me" }));
      expect(await within(region).findByRole("button", { name: "I’m going" })).toBeInTheDocument();
      expect(region).not.toHaveTextContent(VERIFY);
    });
  });

  it("taking themselves off after the event ended or was unpublished: neutral words, not a suspension's", async () => {
    member({ count: 5, profile: PROFILE, me: status({ going: true, eligible: true, hasProfile: true }) });
    api.unsetGoing.mockResolvedValue(status({ hasProfile: true }));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    fireEvent.click(within(region).getByRole("button", { name: "Stop showing me" }));
    expect(await within(region).findByText("You can’t add yourself right now.")).toBeInTheDocument();
    expect(region).not.toHaveTextContent("Your profile can’t be shown");
  });

  it("someone else signed in, in another tab: nobody is added with their token", async () => {
    const session = switchableSession({ userId: "mia", email: "mia@example.com" });
    member({ count: 5, profile: PROFILE, me: status({ eligible: true, hasProfile: true }) });
    const sent = vi.fn();
    api.setGoing.mockImplementation(async (...args: unknown[]) => {
      const answer = await callsTokenFirst(status({ going: true, eligible: true, hasProfile: true }))(...args);
      sent();
      return answer;
    });
    renderEvent(LIVE_EVENT, fakeAuthValue({ userId: "mia", email: "mia@example.com", ...session.auth }));
    const region = await panel();
    session.become({ userId: "sam", email: "sam@example.com" });
    fireEvent.click(within(region).getByRole("button", { name: "I’m going" }));
    expect(await within(region).findByRole("alert")).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
    expect(within(region).queryByRole("button", { name: "Stop showing me" })).toBeNull();
  });

  it("an unverified email without a profile: says that, not to get a ticket", async () => {
    member({ count: 4, me: status({ needs: "verified-email" }) });
    api.listGoingAttendees.mockReset().mockRejectedValue(new ApiError(403, "Verify your email address first."));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    expect(region).toHaveTextContent("Verify your email to add yourself and see who’s going.");
    expect(within(region).queryByRole("link", { name: "Get a ticket" })).toBeNull();
    expect(within(region).queryByRole("button", { name: "I’m going" })).toBeNull();
  });

  it("not eligible, with nothing to put right (suspended, with no profile): says so", async () => {
    member({ count: 4, me: status() });
    renderEvent(LIVE_EVENT);
    const region = await panel();
    expect(region).toHaveTextContent("Your profile can’t be shown on events right now.");
    expect(within(region).queryByRole("link", { name: "Get a ticket" })).toBeNull();
    expect(within(region).queryByRole("button", { name: "I’m going" })).toBeNull();
  });

  it("without a profile or a ticket while one is needed (403 on names): points to setting up a profile", async () => {
    member({ count: 4, me: status({ needs: "ticket" }) });
    api.listGoingAttendees.mockReset().mockRejectedValue(new ApiError(403, "Create a profile to see who's going."));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    // The names list (the panel also holds "How Who's Going works", an ordered list of steps).
    expect(within(region).queryByRole("list", { name: "People going" })).toBeNull();
    expect(within(region).getByText("4").closest("p")).toHaveTextContent("4 going");
    expect(region).toHaveTextContent("Names are for members with a profile.");
    expect(within(region).getByRole("link", { name: "Set up your profile" })).toHaveAttribute("href", "/profile");
    expect(within(region).getByRole("link", { name: "Get a ticket" })).toBeInTheDocument();
    expect(region).not.toHaveTextContent("Verify your email");
  });

  it("rate-limited names (429): a calm try-later message, not the error state", async () => {
    member({ count: 4, profile: PROFILE, me: status({ eligible: true, hasProfile: true }) });
    api.listGoingAttendees.mockReset().mockRejectedValueOnce(new ApiError(429, "Too many requests."));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    expect(region).toHaveTextContent("Too many requests. Try again in a few minutes.");
    expect(region).not.toHaveTextContent("Couldn't load who's going.");
    expect(within(region).queryByRole("alert")).toBeNull();
    // Opting in still works meanwhile.
    expect(within(region).getByRole("button", { name: "I’m going" })).toBeInTheDocument();

    api.listGoingAttendees.mockResolvedValue({ items: people(4) });
    expect(within(region).getByRole("button", { name: "Try again" }).className).not.toMatch(/btn-sm|min-h-11/);
    fireEvent.click(within(region).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(region).getByRole("button", { name: "See who’s going" })).toBeInTheDocument());
    openList(region);
    expect(names(region)).toHaveLength(4);
    expect(region).not.toHaveTextContent("Lots of people are looking");
  });

  describe("eligible, first time (the opt-in form)", () => {
    beforeEach(() => member({ count: 3, attendees: people(3), me: status({ eligible: true }) }));

    async function openForm() {
      renderEvent(LIVE_EVENT);
      const region = await panel();
      const add = within(region).getByRole("button", { name: "I’m going" });
      // The rules' Secondary M (48px, the button label at every width; Round 2: no 12px label from lg).
      expect(add).toHaveClass("btn", "btn-outline");
      expect(add.className).not.toMatch(/btn-(sm|lg)|text-xs/);
      fireEvent.click(add);
      const form = within(region).getByRole("form", { name: "Add yourself to who’s going" });
      // The form takes the button's place: it isn't left above it with nothing to do (Kome, 24 Dec 2026).
      expect(within(region).queryByRole("button", { name: "I’m going" })).toBeNull();
      return { region, form };
    }

    it("opens a labelled form, focuses the name, and keeps every control keyboard-reachable", async () => {
      const { form } = await openForm();
      const nameInput = within(form).getByLabelText("Display name");
      expect(nameInput).toHaveFocus();
      // No maxlength: it counts UTF-16 units, not the code points the API counts.
      expect(nameInput).not.toHaveAttribute("maxlength");
      expect(nameInput.getAttribute("aria-describedby")).toContain("wg-name-count");
      const adult = within(form).getByRole("checkbox", { name: "I’m 18 or older" });
      const submit = within(form).getByRole("button", { name: "Show me as going" });
      expect(submit).toHaveAttribute("type", "submit");
      expect(submit).toHaveAttribute("aria-describedby", "wg-consent");
      expect(document.getElementById("wg-consent")).toHaveTextContent("We never show your email or ticket details.");
      expect(within(form).getByRole("link", { name: "How we handle your information" })).toHaveAttribute(
        "href",
        "/privacy#whos-going",
      );
      for (const control of [nameInput, adult, submit, within(form).getByRole("button", { name: "Cancel" })]) {
        expect(control).toBeEnabled();
        expect(control).not.toHaveAttribute("tabindex", "-1");
      }

      fireEvent.change(nameInput, { target: { value: "Mia" } });
      expect(within(form).getByText("3/40")).toBeInTheDocument();
    });

    it("starts from the name on their ticket, and then leaves the phone's keyboard closed", async () => {
      member({ count: 3, attendees: people(3), me: status({ eligible: true, ticketName: "Mia Tran" }) });
      const { form } = await openForm();
      expect(within(form).getByLabelText("Display name")).toHaveValue("Mia Tran");
      expect(within(form).getByText("Add yourself to who’s going")).toHaveFocus();
      // Never ticked for anyone.
      expect(within(form).getByRole("checkbox", { name: "I’m 18 or older" })).not.toBeChecked();
    });

    it("leaves the name empty when the ticket's is too long to be a display name", async () => {
      member({ count: 3, attendees: people(3), me: status({ eligible: true, ticketName: "a".repeat(41) }) });
      const { form } = await openForm();
      expect(within(form).getByLabelText("Display name")).toHaveValue("");
      expect(within(form).getByLabelText("Display name")).toHaveFocus();
    });

    it("says honestly what's shown: removal here or everywhere, one-tap reuse, the same name on every event", async () => {
      const { form } = await openForm();
      const consent = document.getElementById("wg-consent");
      expect(consent).toHaveTextContent("You can remove yourself from this event at any time on this page");
      expect(consent).toHaveTextContent("delete your profile from your account to leave every event");
      expect(consent).toHaveTextContent("saved so you can add yourself to other events in one tap");
      expect(consent).toHaveTextContent(
        "it’s the same on every event you join, so signed-in members can see which events you’ve joined",
      );
      // Adding yourself also means people going can message you, request first.
      expect(consent).toHaveTextContent(
        "Others who’ve added themselves to this event can send you a message request: one message, and nothing more unless you reply. You can decline, block or report anyone.",
      );
      expect(within(form).getByRole("link", { name: "How we handle your information" })).toHaveAttribute(
        "href",
        "/privacy#whos-going",
      );
    });

    it("counts the name in code points, not UTF-16 units (an emoji is one of the 40)", async () => {
      api.saveMyProfile.mockReturnValue(new Promise(() => {}));
      const { form } = await openForm();
      const nameInput = within(form).getByLabelText("Display name");
      fireEvent.click(within(form).getByRole("checkbox", { name: "I’m 18 or older" }));

      fireEvent.change(nameInput, { target: { value: `Mia${"🎉".repeat(38)}` } }); // 41 code points, 79 UTF-16 units
      expect(within(form).getByText("41/40")).toHaveClass("text-danger");
      fireEvent.submit(form);
      expect(nameInput).toHaveAccessibleDescription(expect.stringContaining("Keep it to 40 characters or fewer."));
      expect(api.saveMyProfile).not.toHaveBeenCalled();

      fireEvent.change(nameInput, { target: { value: `Mia${"🎉".repeat(37)}` } }); // 40 code points, 77 UTF-16 units
      expect(within(form).getByText("40/40")).toHaveClass("text-muted");
      fireEvent.submit(form);
      expect(api.saveMyProfile).toHaveBeenCalledWith(
        { displayName: `Mia${"🎉".repeat(37)}`, adultConfirmed: true },
        expect.any(Function),
      );
    });

    it("keeps focus on the submit button through a failed save (busy, not disabled)", async () => {
      let reject: (err: unknown) => void = () => {};
      api.saveMyProfile.mockReturnValue(new Promise((_, rj) => (reject = rj)));
      const { form } = await openForm();
      fireEvent.change(within(form).getByLabelText("Display name"), { target: { value: "Mia T." } });
      fireEvent.click(within(form).getByRole("checkbox", { name: "I’m 18 or older" }));
      const submit = within(form).getByRole("button", { name: "Show me as going" });
      submit.focus();
      fireEvent.submit(form);

      const busy = within(form).getByRole("button", { name: "Adding you…" });
      expect(busy).not.toBeDisabled();
      expect(busy).toHaveAttribute("aria-disabled", "true");
      expect(within(form).getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-disabled", "true");
      fireEvent.submit(form); // a second submit while busy is ignored
      expect(api.saveMyProfile).toHaveBeenCalledTimes(1);

      await act(async () => reject(new ApiError(500, "boom")));
      expect(within(form).getByRole("alert")).toHaveTextContent("Couldn't update that. Try again.");
      expect(within(form).getByRole("button", { name: "Show me as going" })).toHaveFocus();
    });

    it("catches the cheap server rules before saving: a letter or number, no invisible characters", async () => {
      const { form } = await openForm();
      const nameInput = within(form).getByLabelText("Display name");
      fireEvent.click(within(form).getByRole("checkbox", { name: "I’m 18 or older" }));
      fireEvent.change(nameInput, { target: { value: "🎉🎉" } });
      fireEvent.submit(form);
      expect(nameInput).toHaveAccessibleDescription(
        expect.stringContaining("Display names need at least one letter or number."),
      );
      fireEvent.change(nameInput, { target: { value: "Mia\u200BT." } });
      fireEvent.submit(form);
      expect(nameInput).toHaveAccessibleDescription(
        expect.stringContaining("Display names can't contain invisible or control characters."),
      );
      expect(api.saveMyProfile).not.toHaveBeenCalled();
    });

    it("names are shown only with a profile (403): says adding yourself shows them", async () => {
      api.listGoingAttendees.mockReset().mockRejectedValue(new ApiError(403, "Create a profile to see who's going."));
      renderEvent(LIVE_EVENT);
      const region = await panel();
      // The names list (the panel also holds "How Who's Going works", an ordered list of steps).
    expect(within(region).queryByRole("list", { name: "People going" })).toBeNull();
      expect(region).toHaveTextContent("Add yourself to see who else is going.");
      expect(within(region).getByRole("button", { name: "I’m going" })).toBeInTheDocument();
      expect(region).not.toHaveTextContent("Verify your email");
    });

    it("announces field errors, focuses the first invalid control and doesn't save", async () => {
      const { form } = await openForm();
      fireEvent.change(within(form).getByLabelText("Display name"), { target: { value: "   " } });
      fireEvent.submit(form);

      const nameInput = within(form).getByLabelText("Display name");
      expect(within(form).getByText("Enter a display name.")).toHaveAttribute("id", "wg-name-error");
      expect(nameInput).toHaveAttribute("aria-invalid", "true");
      expect(nameInput.getAttribute("aria-describedby")).toContain("wg-name-error");
      expect(nameInput).toHaveFocus();
      const adult = within(form).getByRole("checkbox", { name: "I’m 18 or older" });
      expect(adult).toHaveAttribute("aria-invalid", "true");
      expect(adult).toHaveAccessibleDescription("Confirm you're 18 or older to be shown.");

      // Name fixed, box still unticked: focus moves to the checkbox.
      fireEvent.change(nameInput, { target: { value: "Mia T." } });
      fireEvent.submit(form);
      expect(adult).toHaveFocus();
      expect(api.saveMyProfile).not.toHaveBeenCalled();
    });

    it("shows the API's display-name error on the field", async () => {
      api.saveMyProfile.mockRejectedValue(
        new ApiError(400, "Invalid input.", { displayName: "That name is reserved. Choose another." }),
      );
      const { form } = await openForm();
      fireEvent.change(within(form).getByLabelText("Display name"), { target: { value: "Admin" } });
      fireEvent.click(within(form).getByRole("checkbox", { name: "I’m 18 or older" }));
      fireEvent.submit(form);

      const nameInput = within(form).getByLabelText("Display name");
      await waitFor(() => expect(nameInput).toHaveAccessibleDescription(expect.stringContaining("reserved")));
      expect(nameInput).toHaveFocus();
      expect(api.setGoing).not.toHaveBeenCalled();
    });

    it("creates the profile, opts in, shows and focuses the You row, and announces it", async () => {
      api.saveMyProfile.mockResolvedValue({ ...PROFILE, displayName: "Mia T." });
      api.setGoing.mockResolvedValue(status({ going: true, eligible: true, hasProfile: true }));
      const { region, form } = await openForm();
      fireEvent.change(within(form).getByLabelText("Display name"), { target: { value: "  Mia T.  " } });
      fireEvent.click(within(form).getByRole("checkbox", { name: "I’m 18 or older" }));
      fireEvent.submit(form);

      await waitFor(() => expect(liveRegion(region)).toHaveTextContent("You're now shown as going as Mia T."));
      expect(api.saveMyProfile).toHaveBeenCalledWith({ displayName: "Mia T.", adultConfirmed: true }, expect.any(Function));
      expect(api.setGoing).toHaveBeenCalledWith(LIVE_EVENT.id, expect.any(Function));
      const you = names(region)[0];
      expect(you).toContain("You");
      expect(you).toContain("Shown as Mia T.");
      expect(document.activeElement).toHaveTextContent("Shown as Mia T.");
      expect(within(region).getByText("4").closest("p")).toHaveTextContent("4 going");
      expect(within(region).queryByRole("form")).toBeNull();
      expect(within(region).getByRole("button", { name: "Stop showing me" })).toBeInTheDocument();
    });

    it("Cancel closes the form and returns focus to I'm going", async () => {
      const { region, form } = await openForm();
      fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
      expect(within(region).queryByRole("form")).toBeNull();
      expect(within(region).getByRole("button", { name: "I’m going" })).toHaveFocus();
    });

    it("marks the panel expanded while the form is open, outside the sticky ticket column", async () => {
      const { region } = await openForm();
      expect(region.closest("#whos-going")).toHaveAttribute("data-wg-expanded");
      // Who's Going sits in the page's main column (owner, 30 Oct 2026), so the open form never
      // pushes the sticky tickets aside off screen.
      expect(region.closest("aside")).toBeNull();
    });
  });

  it("eligible with a profile: one tap opts in, busy while it's sent", async () => {
    member({ count: 3, attendees: people(3), me: status({ eligible: true, hasProfile: true }), profile: PROFILE });
    let resolve: (value: MyGoingStatus) => void = () => {};
    api.setGoing.mockReturnValue(new Promise<MyGoingStatus>((r) => (resolve = r)));
    renderEvent(LIVE_EVENT);
    const region = await panel();

    expect(region).toHaveTextContent("Show up as Mia T. Edit name");
    // Being on the list isn't a way in: said once, in "How Who's Going works" (owner, 27 Dec 2026).
    const ticketLine = within(region).getByText("You can add yourself without a ticket, but you’ll need one to get in.");
    expect(ticketLine.closest("details")).toHaveAttribute("data-how-it-works");
    expect(region).not.toHaveTextContent("Mia T..");
    expect(within(region).getByRole("link", { name: "Edit name" })).toHaveAttribute("href", "/profile");
    const button = within(region).getByRole("button", { name: "I’m going" });
    button.focus();
    fireEvent.click(button);
    const busy = within(region).getByRole("button", { name: "Adding you…" });
    expect(busy).not.toBeDisabled(); // `disabled` would drop focus to the page
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(busy).toHaveFocus();
    fireEvent.click(busy); // ignored while busy
    expect(api.setGoing).toHaveBeenCalledTimes(1);

    await act(async () => resolve(status({ going: true, eligible: true, hasProfile: true })));
    // No doubled full stop after a name that ends in one.
    expect(liveRegion(region)).toHaveTextContent(/^You're now shown as going as Mia T\.$/);
    expect(names(region)[0]).toContain("You");
    expect(api.saveMyProfile).not.toHaveBeenCalled();
  });

  it("going: You row first; Stop showing me opts out, announces it and moves focus to the next action", async () => {
    const you: GoingAttendee = { attendeeId: "me", displayName: "Mia T.", isYou: true };
    member({
      count: 4,
      attendees: [you, ...people(3)],
      me: status({ going: true, eligible: true, hasProfile: true }),
      profile: PROFILE,
    });
    api.unsetGoing.mockResolvedValue(status({ going: false, eligible: true, hasProfile: true }));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    openList(region);

    const rows = names(region);
    expect(rows).toHaveLength(4); // You + three others, no duplicate of the viewer
    expect(rows[0]).toContain("You");
    expect(rows.slice(1).join()).not.toContain("Mia T.");

    fireEvent.click(within(region).getByRole("button", { name: "Stop showing me" }));
    await waitFor(() => expect(liveRegion(region)).toHaveTextContent("You're no longer shown as going."));
    expect(api.unsetGoing).toHaveBeenCalledWith(LIVE_EVENT.id, expect.any(Function));
    expect(names(region)).toHaveLength(3);
    expect(within(region).getByText("3").closest("p")).toHaveTextContent("3 going");
    await waitFor(() => expect(within(region).getByRole("button", { name: "I’m going" })).toHaveFocus());
  });

  describe("messaging people on the list", () => {
    const you: GoingAttendee = { attendeeId: "me", displayName: "Mia T.", isYou: true };

    it("going: each other person has a Message button (not the You row), which opens a request form", async () => {
      member({
        count: 4,
        attendees: [you, ...people(3)],
        me: status({ going: true, eligible: true, hasProfile: true }),
        profile: PROFILE,
      });
      renderEvent(LIVE_EVENT);
      const region = await panel();
      openList(region);
      const buttons = within(region).getAllByRole("button", { name: /^Message / });
      expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
        "Message Person A.",
        "Message Person B.",
        "Message Person C.",
      ]);
      expect(names(region)[0]).not.toContain("Message");
      fireEvent.click(buttons[1]);
      expect(within(region).getByRole("form", { name: "Message Person B." })).toBeInTheDocument();
      expect(region.closest("#whos-going")).toHaveAttribute("data-wg-expanded");
      expect(within(region).getByRole("link", { name: "Your messages" })).toHaveAttribute("href", "/messages");
    });

    it("not going yourself: no Message buttons (you have to be on the list to message it)", async () => {
      member({ count: 3, attendees: people(3), me: status({ eligible: true, hasProfile: true }), profile: PROFILE });
      renderEvent(LIVE_EVENT);
      const region = await panel();
      openList(region);
      expect(names(region)).toHaveLength(3);
      expect(within(region).queryAllByRole("button", { name: /^Message / })).toHaveLength(0);
    });

    it("suspended: no Message buttons", async () => {
      member({
        count: 4,
        attendees: [you, ...people(3)],
        me: status({ going: true, eligible: true, hasProfile: true }),
        profile: { ...PROFILE, suspended: true },
      });
      renderEvent(LIVE_EVENT);
      const region = await panel();
      expect(within(region).queryAllByRole("button", { name: /^Message / })).toHaveLength(0);
    });

    it("demo: no Message buttons on the sample names", async () => {
      renderEvent(DEMO_EVENT, signedOut());
      const region = await panel();
      expect(within(region).queryAllByRole("button", { name: /^Message / })).toHaveLength(0);
    });
  });

  it("shows a mutation error, re-enables the button and keeps focus on it", async () => {
    member({ count: 3, attendees: people(3), me: status({ eligible: true, hasProfile: true }), profile: PROFILE });
    api.setGoing.mockRejectedValue(new ApiError(500, "Internal error"));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    fireEvent.click(within(region).getByRole("button", { name: "I’m going" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent("Couldn't update that. Try again.");
    const button = within(region).getByRole("button", { name: "I’m going" });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-disabled");
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("when the profile has gone (409), moves focus to I'm going rather than losing it", async () => {
    member({ count: 3, attendees: people(3), me: status({ eligible: true, hasProfile: true }), profile: PROFILE });
    api.setGoing.mockRejectedValue(new ApiError(409, "Set up your Who's Going profile first."));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    fireEvent.click(within(region).getByRole("button", { name: "I’m going" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent("Set up your Who's Going profile first.");
    await waitFor(() => expect(within(region).getByRole("button", { name: "I’m going" })).toHaveFocus());
  });

  it("keeps focus on Stop showing me when opting out fails", async () => {
    const you: GoingAttendee = { attendeeId: "me", displayName: "Mia T.", isYou: true };
    member({
      count: 4,
      attendees: [you, ...people(3)],
      me: status({ going: true, eligible: true, hasProfile: true }),
      profile: PROFILE,
    });
    api.unsetGoing.mockRejectedValue(new ApiError(500, "Internal error"));
    renderEvent(LIVE_EVENT);
    const region = await panel();
    fireEvent.click(within(region).getByRole("button", { name: "Stop showing me" }));
    expect(await within(region).findByRole("alert")).toHaveTextContent("Couldn't update that. Try again.");
    // Focus moves in a passive effect after the render that shows the alert, so wait for it
    // (asserting straight away raced that effect and failed intermittently in CI).
    await waitFor(() => expect(within(region).getByRole("button", { name: "Stop showing me" })).toHaveFocus());
    expect(within(region).getByText("4").closest("p")).toHaveTextContent("4 going");
  });

  it("offers Sign in, back to this panel, when the session has expired", async () => {
    member({ count: 3, attendees: people(3), me: status({ eligible: true, hasProfile: true }), profile: PROFILE });
    api.setGoing.mockRejectedValue(new SessionExpiredError());
    renderEvent(LIVE_EVENT);
    const region = await panel();
    fireEvent.click(within(region).getByRole("button", { name: "I’m going" }));
    const alert = await within(region).findByRole("alert");
    expect(alert).toHaveTextContent("Your session has expired. Sign in again to continue.");
    expect(within(alert).getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(`/events/${LIVE_EVENT.slug}#whos-going`)}`,
    );
  });

  it("a suspended member who was going sees the notice, not You or Stop showing me", async () => {
    member({
      count: 3,
      attendees: people(3), // the API leaves suspended members out of the list
      me: status({ going: true, eligible: true, hasProfile: true }),
      profile: { ...PROFILE, suspended: true },
    });
    renderEvent(LIVE_EVENT);
    const region = await panel();
    expect(region).toHaveTextContent("Your display name is hidden from Who’s Going.");
    expect(names(region).join()).not.toContain("You");
    expect(within(region).queryByRole("button", { name: "Stop showing me" })).toBeNull();
    expect(within(region).getByText("3").closest("p")).toHaveTextContent("3 going");
  });

  it("clips initials to their square", async () => {
    member({ count: 3, attendees: [{ attendeeId: "w", displayName: "Wwwwwww Wwwwww", isYou: false }] });
    renderEvent(LIVE_EVENT);
    const region = await panel();
    const avatar = within(region).getByText("WW");
    expect(avatar).toHaveAttribute("aria-hidden", "true");
    expect(avatar).toHaveClass("size-8", "overflow-hidden");
  });

  it("Show more reveals loaded names first, then fetches the next page; a failure is shown", async () => {
    member({ count: 30, attendees: people(8), nextCursor: "c2" });
    renderEvent(LIVE_EVENT);
    const region = await panel();
    openList(region);
    expect(names(region)).toHaveLength(6);

    api.listGoingAttendees.mockResolvedValueOnce({ items: people(12, "More") });
    fireEvent.click(within(region).getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(names(region)).toHaveLength(18));
    expect(api.listGoingAttendees).toHaveBeenLastCalledWith(LIVE_EVENT.id, expect.any(Function), "c2");
    expect(liveRegion(region)).toHaveTextContent("12 more names shown.");
    expect(document.activeElement).toHaveTextContent("Person G.");

    // 2 loaded but unshown remain, and there's no further cursor: reveal them, end of list.
    fireEvent.click(within(region).getByRole("button", { name: "Show more" }));
    expect(names(region)).toHaveLength(20);
    expect(liveRegion(region)).toHaveTextContent("2 more names shown. That's everyone.");
    expect(within(region).queryByRole("button", { name: "Show more" })).toBeNull();
    expect(api.listGoingAttendees).toHaveBeenCalledTimes(2);
  });

  it("says to try later when Show more is rate-limited (429)", async () => {
    member({ count: 30, attendees: people(6), nextCursor: "c2" });
    renderEvent(LIVE_EVENT);
    const region = await panel();
    openList(region);
    api.listGoingAttendees.mockRejectedValueOnce(new ApiError(429, "Too many requests."));
    fireEvent.click(within(region).getByRole("button", { name: "Show more" }));
    expect(
      await within(region).findByText("Too many requests. Try again in a few minutes."),
    ).toBeInTheDocument();
    expect(names(region)).toHaveLength(6);
  });

  it("keeps Show more and says so when the next page fails", async () => {
    member({ count: 30, attendees: people(6), nextCursor: "c2" });
    renderEvent(LIVE_EVENT);
    const region = await panel();
    openList(region);
    api.listGoingAttendees.mockRejectedValueOnce(new ApiError(500, "nope"));
    fireEvent.click(within(region).getByRole("button", { name: "Show more" }));
    expect(await within(region).findByText("Couldn’t load more names.")).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Show more" })).toBeEnabled();
    expect(names(region)).toHaveLength(6);
  });
});
